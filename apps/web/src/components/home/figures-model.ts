// Home's real figures as tiles (spec: docs/specs/stage-1-home-figures.md), kept pure so the words
// are unit-tested: front desk's day, the GM's hotel today, and the owner's group figures and
// exceptions strip. Each
// tile opens the screen its figure comes from.
import {
  compactNaira,
  Decimal,
  dec,
  formatMoney,
  formatRateDate,
  type HomeDesk,
  type HomeExceptionType,
  type HomeGroup,
  type HomeHotel,
} from '@vento/shared'

export type TileIcon =
  | 'arrivals'
  | 'departures'
  | 'inHouse'
  | 'roomsLeft'
  | 'occupancy'
  | 'shift'
  | 'audit'
  | 'approvals'
  | 'exceptions'
  | 'adr'
  | 'revpar'
  | 'revenue'
  | 'arrivalRooms'
  | 'dirty'
  | 'inspections'
  | 'outOfOrder'
  | 'discrepancies'
  | 'urgent'
  | 'workOrders'
  | 'done'
  | 'diesel'

export type Tile = {
  key: TileIcon
  label: string
  value: string
  context: string
  tone: 'violet' | 'emerald' | 'blue' | 'amber' | 'slate'
  to:
    | '/front-desk'
    | '/tape-chart'
    | '/cash'
    | '/night-audit'
    | '/approvals'
    | '/leakage'
    | '/reports'
    | '/housekeeping'
    | '/inspections'
    | '/maintenance'
    | '/maintenance/power'
  search?:
    | { tab: 'arrivals' | 'departures' | 'in_house' }
    | { date: string }
    | { show: 'arrival' | 'dirty' | 'out_of_order' }
    | undefined
  // Done so far out of the total: a thin progress line under the figure.
  progress?: { done: number; of: number; label: string } | undefined
  // A second line under the context; amber when it is over a target.
  note?: { text: string; over: boolean } | undefined
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const shortDate = (date: string) => formatRateDate(date, false)

export const clock = (at: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at))

// "Business date 25 Nov 2026 · as of 17:50": every figure's basis, honest about a saved copy.
export function basisOf(summary: Pick<HomeDesk, 'hotel' | 'asOf'>): string {
  const { hotel } = summary
  return `Business date ${formatRateDate(hotel.businessDate, true)} · as of ${clock(summary.asOf, hotel.timeZone)}`
}

type Day = Pick<HomeDesk, 'arrivals' | 'departures' | 'inHouse' | 'tonight'>

function arrivals(day: Day): Tile {
  const { total, checkedIn, toCome } = day.arrivals
  return {
    key: 'arrivals',
    label: 'Arrivals',
    value: String(total),
    context: total === 0 ? 'None today' : `${checkedIn} checked in · ${toCome} to come`,
    tone: 'violet',
    to: '/front-desk',
    search: { tab: 'arrivals' },
    progress: total > 0 ? { done: checkedIn, of: total, label: 'Checked in' } : undefined,
  }
}

function departures(day: Day): Tile {
  const { total, checkedOut, due } = day.departures
  return {
    key: 'departures',
    label: 'Departures',
    value: String(total),
    context: total === 0 ? 'None today' : `${checkedOut} checked out · ${due} due`,
    tone: 'blue',
    to: '/front-desk',
    search: { tab: 'departures' },
    progress: total > 0 ? { done: checkedOut, of: total, label: 'Checked out' } : undefined,
  }
}

export function deskTiles(desk: HomeDesk): Tile[] {
  const tiles: Tile[] = [
    arrivals(desk),
    departures(desk),
    {
      key: 'inHouse',
      label: 'In house',
      value: plural(desk.inHouse.rooms, 'room'),
      context: plural(desk.inHouse.guests, 'guest'),
      tone: 'emerald',
      to: '/front-desk',
      search: { tab: 'in_house' },
    },
    {
      key: 'roomsLeft',
      label: 'Rooms left tonight',
      value: String(desk.tonight.left),
      context: `of ${plural(desk.tonight.sellable, 'room')} to sell`,
      tone: 'slate',
      to: '/tape-chart',
    },
  ]
  if (desk.shift) tiles.push(shiftTile(desk.shift))
  return tiles
}

function shiftTile(shift: NonNullable<HomeDesk['shift']>): Tile {
  const base = { key: 'shift', label: 'Your shift', to: '/cash' } as const
  if (shift.state === 'open') {
    return {
      ...base,
      value: 'Open',
      context: `Shift ${shift.number} · ${shift.drawerName}`,
      tone: 'emerald',
    }
  }
  if (shift.state === 'elsewhere') {
    return {
      ...base,
      value: 'Open elsewhere',
      context: `Shift ${shift.number} at ${shift.hotelName}`,
      tone: 'amber',
    }
  }
  return { ...base, value: 'Not open', context: 'Open one to take payments', tone: 'amber' }
}

// "84.2%": one decimal, as the owner's report shows occupancy.
export function occupancyOf(sold: number, sellable: number): string {
  if (sellable <= 0) return '0%'
  return `${(Math.round((sold * 1000) / sellable) / 10).toFixed(1)}%`
}

export function hotelTiles(hotel: HomeHotel): Tile[] {
  const { sold, sellable, left } = hotel.tonight
  const tiles: Tile[] = [
    arrivals(hotel),
    departures(hotel),
    {
      key: 'occupancy',
      label: 'Occupancy tonight',
      value: occupancyOf(sold, sellable),
      context:
        sellable === 0
          ? 'No rooms to sell tonight'
          : `${sold} of ${plural(sellable, 'room')} · ${left} left`,
      tone: 'violet',
      to: '/tape-chart',
      progress:
        sellable > 0 ? { done: Math.min(sold, sellable), of: sellable, label: 'Sold' } : undefined,
    },
  ]
  if (hotel.nightAudit) tiles.push(auditTile(hotel, hotel.nightAudit))
  tiles.push({
    key: 'approvals',
    label: 'Approvals waiting',
    value: String(hotel.approvals),
    context: hotel.approvals === 0 ? 'Nothing waiting on you' : 'Waiting on you',
    tone: hotel.approvals === 0 ? 'emerald' : 'amber',
    to: '/approvals',
  })
  if (hotel.exceptions) {
    const { date, count } = hotel.exceptions
    tiles.push({
      key: 'exceptions',
      label: 'Exceptions yesterday',
      value: date ? String(count) : '0',
      context: date ? `Business date ${shortDate(date)}` : 'No day closed yet',
      tone: count > 0 ? 'amber' : 'emerald',
      to: '/leakage',
      search: date ? { date } : undefined,
    })
  }
  if (hotel.discrepanciesOpen !== null) tiles.push(discrepancyTile(hotel.discrepanciesOpen))
  if (hotel.urgentWorkOrders !== null) tiles.push(urgentTile(hotel.urgentWorkOrders, null))
  return tiles
}

// Brick 13 (spec: stage-2-housekeeping-homes.md): open sleepers and skippers, resolved on Leakage.
export function discrepancyTile(open: number, rooms?: readonly string[]): Tile {
  return {
    key: 'discrepancies',
    label: 'Discrepancies open',
    value: String(open),
    context:
      open === 0
        ? 'Every room check matches'
        : rooms?.length
          ? `${rooms.length === 1 ? 'Room' : 'Rooms'} ${rooms.join(', ')}`
          : 'Holds night audit until resolved',
    tone: open === 0 ? 'emerald' : 'amber',
    to: '/leakage',
  }
}

// Urgent work orders not resolved; with the oldest's age on maintenance's Home.
export function urgentTile(count: number, oldest: string | null): Tile {
  return {
    key: 'urgent',
    label: 'Urgent work orders',
    value: String(count),
    context:
      count === 0 ? 'None open' : oldest ? `Oldest open ${oldest}` : 'On the maintenance board',
    tone: count === 0 ? 'emerald' : 'amber',
    to: '/maintenance',
  }
}

function auditTile(hotel: HomeHotel, audit: NonNullable<HomeHotel['nightAudit']>): Tile {
  const base = { key: 'audit', label: 'Night audit', to: '/night-audit', tone: 'slate' } as const
  if (audit.running) {
    return { ...base, value: 'Running', context: `Closing ${shortDate(hotel.hotel.businessDate)}` }
  }
  if (!audit.lastClose) {
    return { ...base, value: 'Not run yet', context: 'The first audit closes the day' }
  }
  const { businessDate, closedAt, closedByName } = audit.lastClose
  return {
    ...base,
    value: shortDate(businessDate),
    context: `Closed ${clock(closedAt, hotel.hotel.timeZone)} by ${closedByName}`,
  }
}

// The strip's line under its heading: which hotels and which day.
export function stripBasisOf(group: HomeGroup): string {
  const where = group.hotels === 1 ? 'Your hotel' : `All ${group.hotels} hotels`
  if (group.closed === 0) return where
  if (group.date) return `${where} · business date ${shortDate(group.date)}`
  return `${where} · each on its last closed day`
}

// "₦86,500.00", or "−₦7,500.00" for cash short; null when the type has no naira amount.
export function totalOf(type: HomeExceptionType): string | null {
  if (type.total === null) return null
  const negative = type.total.startsWith('-')
  const amount = formatMoney({
    amount: negative ? type.total.slice(1) : type.total,
    currency: 'NGN',
  })
  return negative ? `−${amount}` : amount
}

// "₦140,132": whole naira for a tile, rounded half-up once (the full amount is on the report).
export function wholeNaira(amount: string): string {
  const whole = dec(amount).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0)
  const negative = whole.startsWith('-')
  const digits = (negative ? whole.slice(1) : whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '−' : ''}₦${digits}`
}

// "Last closed day 29 Nov · as of 21:25": the group's figures come from closed days, and tonight.
export function groupBasisOf(group: HomeGroup): string {
  const asOf = `as of ${clock(group.asOf, 'Africa/Lagos')}`
  if (group.closed === 0) return `No day closed yet · ${asOf}`
  if (group.date) return `Last closed day ${shortDate(group.date)} · ${asOf}`
  return `Each hotel's last closed day · ${asOf}`
}

// The owner's group figures (design: ExecHome): occupancy tonight, then ADR, RevPAR and revenue
// from closed days, each with its month to date. Before the first close they say so.
export function groupTiles(group: HomeGroup): Tile[] {
  const { sold, sellable } = group.tonight
  const { lastDay, month } = group
  const notYet = { value: 'Not yet', context: 'From the first night audit' }
  return [
    {
      key: 'occupancy',
      label: 'Occupancy tonight',
      value: occupancyOf(sold, sellable),
      context: `${sold} of ${plural(sellable, 'room')}${month ? ` · month ${month.occupancyPercent}%` : ''}`,
      tone: 'violet',
      to: '/tape-chart',
      progress:
        sellable > 0 ? { done: Math.min(sold, sellable), of: sellable, label: 'Sold' } : undefined,
    },
    {
      key: 'adr',
      label: 'ADR',
      ...(lastDay && month
        ? { value: wholeNaira(lastDay.adr), context: `Month ${wholeNaira(month.adr)}` }
        : notYet),
      tone: 'blue',
      to: '/reports',
    },
    {
      key: 'revpar',
      label: 'RevPAR',
      ...(lastDay && month
        ? { value: wholeNaira(lastDay.revpar), context: `Month ${wholeNaira(month.revpar)}` }
        : notYet),
      tone: 'emerald',
      to: '/reports',
    },
    {
      key: 'revenue',
      label: 'Revenue this month',
      ...(lastDay && month
        ? {
            value: compactNaira(month.revenue),
            context: `Last closed day ${compactNaira(lastDay.revenue)} · before taxes`,
          }
        : notYet),
      tone: 'amber',
      to: '/reports',
    },
  ]
}
