// Home's real figures as tiles (spec: docs/specs/stage-1-home-figures.md), kept pure so the words
// are unit-tested: the owner's group figures and exceptions strip, and the floor Homes' tiles. The
// front desk's and the GM's figures moved to their role Homes (components/role-home). Each tile
// opens the screen its figure comes from.
import {
  formatMoney,
  formatRateDate,
  type HomeDesk,
  type HomeExceptionType,
  type HomeGroup,
} from '@vento/shared'

export type TileIcon =
  | 'arrivals'
  | 'departures'
  | 'inHouse'
  | 'roomsLeft'
  | 'shift'
  | 'audit'
  | 'approvals'
  | 'exceptions'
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

function inHouseTile(day: Day): Tile {
  return {
    key: 'inHouse',
    label: 'In house',
    value: plural(day.inHouse.rooms, 'room'),
    context: plural(day.inHouse.guests, 'guest'),
    tone: 'emerald',
    to: '/front-desk',
    search: { tab: 'in_house' },
  }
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

// "Business date 25 Nov · as of 07:42" when every hotel shares the date, else "Each hotel's
// business date".
export function groupBasisOf(group: HomeGroup): string {
  const asOf = `as of ${clock(group.asOf, 'Africa/Lagos')}`
  const dates = new Set(group.days.map((day) => day.hotel.businessDate))
  const [only] = [...dates]
  if (dates.size === 1 && only) return `Business date ${shortDate(only)} · ${asOf}`
  return `Each hotel's business date · ${asOf}`
}

// The owner's group today (Stage 5 role homes; design: ExecHome's tiles): arrivals and departures as
// progress across the hotels, in house, rooms out of order and approvals waiting. Money and room
// performance stay in Finance and Analytics.
export function groupTiles(group: HomeGroup): Tile[] {
  const sum = (pick: (day: HomeGroup['days'][number]) => number) =>
    group.days.reduce((total, day) => total + pick(day), 0)
  const day: Day = {
    arrivals: {
      total: sum((d) => d.arrivals.total),
      checkedIn: sum((d) => d.arrivals.checkedIn),
      toCome: sum((d) => d.arrivals.toCome),
    },
    departures: {
      total: sum((d) => d.departures.total),
      checkedOut: sum((d) => d.departures.checkedOut),
      due: sum((d) => d.departures.due),
    },
    inHouse: { rooms: sum((d) => d.inHouse.rooms), guests: sum((d) => d.inHouse.guests) },
    tonight: { sold: 0, sellable: 0, left: 0 },
  }
  const outOfOrder = sum((d) => d.outOfOrder)
  return [
    arrivals(day),
    departures(day),
    inHouseTile(day),
    {
      key: 'outOfOrder',
      label: 'Rooms out of order',
      value: String(outOfOrder),
      context: outOfOrder === 0 ? 'Every room can be sold' : 'Across the hotels today',
      tone: outOfOrder > 0 ? 'amber' : 'slate',
      to: '/maintenance',
    },
    {
      key: 'approvals',
      label: 'Approvals waiting',
      value: String(group.approvals),
      context: group.approvals === 0 ? 'Nothing waiting on you' : 'Waiting on you',
      tone: group.approvals === 0 ? 'emerald' : 'amber',
      to: '/approvals',
    },
  ]
}
