// One hotel's figures for one business date, from any source: a day close today, past figures from
// the old system with brick 1b. Every period figure is a sum over a list of these, then one division
// (spec: "KPI definitions"): never an average of daily ratios. Decimal throughout, rounded once.
import {
  type DayCloseFigures,
  DEPARTMENTS,
  type Decimal,
  dec,
  type ReservationSource,
  SOURCE_LABELS,
  toAmount,
} from '@vento/shared'

export type DayChannel = {
  source: string
  channelName: string | null
  nights: number
  roomRevenue: string
}

export type Day = {
  propertyId: string
  date: string
  available: number
  occupied: number
  // Room-night charges by service date, net.
  roomRevenue: string
  // Net revenue by department ('rooms', 'food', …), corrections apart.
  departments: Record<string, string>
  corrections: string
  // Every department plus corrections.
  revenue: string
  // Null when a version 1 close not yet brought to 2 didn't keep them ("Not recorded").
  channels: DayChannel[] | null
  // Past figures from the old system (brick 1b): no channels at all, departments rooms, food (food
  // and drink together) and other_operated only.
  past?: boolean
}

const known = new Set<string>(DEPARTMENTS)

// A version 1 close not yet brought to 2 has no room revenue of its own: its room-night revenue
// lines (by business date) stand in, as the Manager's flash read them before.
export function roomRevenueOf(f: DayCloseFigures): string {
  if (f.schemaVersion === 2) return f.rooms.roomRevenue
  return toAmount(
    f.revenue
      .filter((line) => line.department === 'rooms' && line.source === 'room_night')
      .reduce((sum, line) => sum.plus(line.net), dec('0')),
  )
}

export function dayOfClose(propertyId: string, date: string, f: DayCloseFigures): Day {
  const departments: Record<string, Decimal> = {}
  for (const line of f.revenue) {
    const key = known.has(line.department) ? line.department : 'other_operated'
    departments[key] = (departments[key] ?? dec('0')).plus(line.net)
  }
  return {
    propertyId,
    date,
    available: f.rooms.available,
    occupied: f.rooms.occupied,
    roomRevenue: roomRevenueOf(f),
    departments: Object.fromEntries(
      Object.entries(departments).map(([key, value]) => [key, toAmount(value)]),
    ),
    corrections: f.corrections,
    revenue: f.revenueNet,
    channels: f.schemaVersion === 2 ? f.channels : null,
  }
}

// A day of past figures: a close without channels or on the books. Food and drink come as one
// figure, so they sit under 'food'; laundry and the rest under 'other_operated'.
export type PastDayRow = {
  propertyId: string
  date: string
  roomsAvailable: number
  roomsOccupied: number
  roomRevenue: string
  foodDrinkRevenue: string
  otherRevenue: string
}

export function dayOfPast(r: PastDayRow): Day {
  return {
    propertyId: r.propertyId,
    date: r.date,
    available: r.roomsAvailable,
    occupied: r.roomsOccupied,
    roomRevenue: r.roomRevenue,
    departments: { rooms: r.roomRevenue, food: r.foodDrinkRevenue, other_operated: r.otherRevenue },
    corrections: '0.00',
    revenue: toAmount(dec(r.roomRevenue).plus(r.foodDrinkRevenue).plus(r.otherRevenue)),
    channels: [],
    past: true,
  }
}

export type Sum = {
  days: number
  // Of which past figures (they add nothing to channels).
  pastDays: number
  available: number
  occupied: number
  roomRevenue: Decimal
  revenue: Decimal
  corrections: Decimal
  departments: Map<string, Decimal>
  // Keyed "source|channelName"; days without channels add theirs under "unknown|".
  channels: Map<string, { nights: number; roomRevenue: Decimal }>
}

export function sumDays(days: readonly Day[]): Sum {
  const sum: Sum = {
    days: days.length,
    pastDays: 0,
    available: 0,
    occupied: 0,
    roomRevenue: dec('0'),
    revenue: dec('0'),
    corrections: dec('0'),
    departments: new Map(),
    channels: new Map(),
  }
  const addChannel = (key: string, nights: number, revenue: string) => {
    const slot = sum.channels.get(key) ?? { nights: 0, roomRevenue: dec('0') }
    slot.nights += nights
    slot.roomRevenue = slot.roomRevenue.plus(revenue)
    sum.channels.set(key, slot)
  }
  for (const day of days) {
    if (day.past) sum.pastDays += 1
    sum.available += day.available
    sum.occupied += day.occupied
    sum.roomRevenue = sum.roomRevenue.plus(day.roomRevenue)
    sum.revenue = sum.revenue.plus(day.revenue)
    sum.corrections = sum.corrections.plus(day.corrections)
    for (const [key, value] of Object.entries(day.departments)) {
      sum.departments.set(key, (sum.departments.get(key) ?? dec('0')).plus(value))
    }
    if (day.past) continue
    if (day.channels) {
      for (const c of day.channels) {
        addChannel(`${c.source}|${c.channelName ?? ''}`, c.nights, c.roomRevenue)
      }
    } else {
      addChannel('unknown|', day.occupied, day.roomRevenue)
    }
  }
  return sum
}

export type Kpis = {
  occupancy: string | null
  adr: string | null
  revpar: string | null
  trevpar: string | null
  revenue: string
}

// Null where there is nothing to divide by ("—"). ADR without a room sold is null too.
export function kpisOf(s: Sum): Kpis {
  const per = (value: Decimal, by: number) => (by ? toAmount(value.div(by)) : null)
  return {
    occupancy: s.available ? dec(String(s.occupied)).div(s.available).times(100).toFixed(1) : null,
    adr: per(s.roomRevenue, s.occupied),
    revpar: per(s.roomRevenue, s.available),
    trevpar: per(s.revenue, s.available),
    revenue: toAmount(s.revenue),
  }
}

// "Booking.com", "Walk-in", "Not recorded".
export function channelLabel(key: string): string {
  const [source, name] = key.split('|') as [string, string | undefined]
  if (name) return name
  if (source === 'unknown') return 'Not recorded'
  return SOURCE_LABELS[source as ReservationSource] ?? 'Other'
}
