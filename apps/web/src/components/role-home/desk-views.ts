// The front desk and those who run a hotel (design: GMHome). The front desk leads with the arrivals
// still to come; the GM and the owner at one hotel with the day's three figures (arrivals,
// departures, in house), then what needs them now and at most four supporting tiles. The owner,
// viewer and group admin on All hotels get what needs them across the group.
import type { HomeWork } from '@vento/shared'
import { clock, plural } from '../home/figures-model'
import {
  approvalsNeed,
  behindNeeds,
  type Hero,
  type Need,
  type RoleTile,
  type RoleView,
  setupNeeds,
  shortDate,
  view,
} from './model-kit'
import { onDutyTile } from './people-views'
import { billsTile, pastClosingNeed } from './pos-views'

type Desk = NonNullable<HomeWork['desk']>
type Watch = NonNullable<HomeWork['hotel']>

const ARRIVALS = { to: '/front-desk', search: { tab: 'arrivals' } }
const DEPARTURES = { to: '/front-desk', search: { tab: 'departures' } }

function readyTile(desk: Desk): RoleTile {
  const toCome = desk.arrivals.toCome
  const short = desk.roomsReady < toCome
  return {
    key: 'ready',
    icon: 'ready',
    label: 'Rooms ready for arrivals',
    value: `${desk.roomsReady} of ${toCome}`,
    context:
      toCome === 0
        ? 'Every arrival is in'
        : short
          ? `${toCome - desk.roomsReady} still to get ready`
          : 'Every arrival has a ready room',
    tone: short ? 'amber' : 'emerald',
    ...ARRIVALS,
  }
}

function balanceTile(desk: Desk): RoleTile {
  const n = desk.departuresWithBalance
  return {
    key: 'balance',
    icon: 'balance',
    label: 'Departures with a balance',
    value: String(n),
    context: n === 0 ? 'Every departure settled so far' : `of ${desk.departures.due} still due out`,
    tone: n > 0 ? 'amber' : 'emerald',
    ...DEPARTURES,
  }
}

function roomsLeftTile(desk: Desk): RoleTile {
  return {
    key: 'roomsLeft',
    icon: 'roomsLeft',
    label: 'Rooms left tonight',
    value: String(desk.tonight.left),
    context: `of ${plural(desk.tonight.sellable, 'room')} to sell`,
    tone: desk.tonight.left === 0 ? 'amber' : 'blue',
    to: '/tape-chart',
  }
}

function shiftTile(shift: NonNullable<HomeWork['cashier']>['shift']): RoleTile {
  return {
    key: 'shift',
    icon: 'shift',
    label: 'Your shift',
    value: shift.state === 'open' ? 'Open' : shift.state === 'elsewhere' ? 'Elsewhere' : 'Not open',
    context:
      shift.state === 'open'
        ? `Shift ${shift.number} · ${shift.drawerName}`
        : shift.state === 'elsewhere'
          ? `Shift ${shift.number} is open at ${shift.hotelName}`
          : 'Open it before you take a payment',
    tone: shift.state === 'open' ? 'emerald' : 'amber',
    to: '/cash',
  }
}

function deskNeeds(desk: Desk): Need[] {
  const needs: Need[] = []
  if (desk.unassigned > 0) {
    needs.push({
      key: 'unassigned',
      tone: 'amber',
      title: `${plural(desk.unassigned, 'arrival')} without a room`,
      detail: 'Assign rooms before the guests arrive.',
      ...ARRIVALS,
    })
  }
  if (desk.notCovered > 0) {
    needs.push({
      key: 'not-covered',
      tone: 'amber',
      title: `${plural(desk.notCovered, 'arrival')} not paid for yet`,
      detail: 'Deposit or payment not received. Take it at check-in.',
      ...ARRIVALS,
    })
  }
  if (desk.idToCapture > 0) {
    needs.push({
      key: 'id',
      tone: 'amber',
      title: `${plural(desk.idToCapture, 'ID photo')} still to capture`,
      detail: 'Checked in today without the lead guest’s ID.',
      ...ARRIVALS,
    })
  }
  if (desk.departuresWithBalance > 0) {
    needs.push({
      key: 'balance',
      tone: 'amber',
      title: `${plural(desk.departuresWithBalance, 'departure')} with a balance`,
      detail: 'Settle the folio before the guest leaves.',
      ...DEPARTURES,
    })
  }
  if (desk.pastCheckOut > 0) {
    needs.push({
      key: 'past',
      tone: 'blue',
      title: `${plural(desk.pastCheckOut, 'guest')} past check-out time`,
      detail: 'Check them out or charge a late check-out.',
      ...DEPARTURES,
    })
  }
  return needs
}

// Bookings to act on, discrepancies and urgent work orders the hotel holds open.
export function watchNeeds(watch: Watch | null, hotelId: string): Need[] {
  if (!watch) return []
  const needs: Need[] = []
  const overbooked = watch.overbooked ?? []
  const [first] = overbooked
  if (first) {
    const numbers = overbooked.map((o) => o.number)
    needs.push({
      key: 'overbooked',
      tone: 'amber',
      title:
        overbooked.length === 1
          ? 'A channel sold a room you no longer have'
          : `Channels sold ${overbooked.length} rooms you no longer have`,
      detail: `${numbers.slice(0, 4).join(', ')}${numbers.length > 4 ? ` and ${numbers.length - 4} more` : ''} · move the guest to another room type, or walk them.`,
      to: '/reservations',
      search: { q: first.number, hotel: hotelId },
    })
  }
  for (const booking of (watch.blacklistedBookings ?? []).slice(0, 3)) {
    needs.push({
      key: `blacklisted-${booking.reservationId}`,
      tone: 'amber',
      title: 'Blacklisted guest booked',
      detail: `${booking.guestName} · arrives ${shortDate(booking.arrival)} · ${booking.reason}`,
      to: '/reservations',
      search: { q: booking.number, hotel: hotelId },
    })
  }
  const discrepancies = watch.discrepanciesOpen ?? 0
  if (discrepancies > 0) {
    needs.push({
      key: 'discrepancies',
      tone: 'amber',
      title: `${plural(discrepancies, 'room discrepancy', 'room discrepancies')} open`,
      detail: 'Night audit waits until each is resolved.',
      to: '/leakage',
    })
  }
  const urgent = watch.urgentWorkOrders ?? 0
  if (urgent > 0) {
    needs.push({
      key: 'urgent',
      tone: 'amber',
      title: plural(urgent, 'urgent work order'),
      detail: 'Not resolved yet, on the maintenance board.',
      to: '/maintenance',
    })
  }
  return needs
}

function deskHero(desk: Desk): Hero {
  const { arrivals, departures } = desk
  return {
    key: 'arrivals',
    icon: 'arrivals',
    label: 'Arrivals to come',
    value: String(arrivals.toCome),
    context: `${arrivals.checkedIn} of ${arrivals.total} checked in · ${plural(departures.due, 'departure')} due`,
    tone: 'violet',
    progress: {
      done: arrivals.checkedIn,
      of: arrivals.total,
      label: `${arrivals.checkedIn} of ${arrivals.total} arrivals checked in`,
    },
    ...ARRIVALS,
  }
}

export function deskView(work: HomeWork, now: Date): RoleView {
  const desk = work.desk
  const hotelId = work.hotels[0]?.id ?? ''
  const needs = [
    ...(desk ? deskNeeds(desk) : []),
    ...watchNeeds(work.hotel, hotelId),
    ...approvalsNeed(work.approvals),
    ...behindNeeds(work, now),
  ]
  if (!desk) return view({ needs })
  const shift = work.cashier?.shift
  return view({
    hero: deskHero(desk),
    needs,
    tiles: [
      readyTile(desk),
      balanceTile(desk),
      roomsLeftTile(desk),
      ...(shift ? [shiftTile(shift)] : []),
    ],
  })
}

// The GM's hero (design: GMHome's first row): arrivals and departures as progress, then in house.
function dayHero(desk: Desk): Hero {
  const { arrivals, departures, inHouse } = desk
  return {
    key: 'day',
    icon: 'arrivals',
    label: 'Today',
    value: '',
    context: '',
    tone: 'violet',
    ...ARRIVALS,
    parts: [
      {
        key: 'arrivals',
        label: 'Arrivals',
        value: String(arrivals.total),
        context: `${arrivals.checkedIn} checked in · ${arrivals.toCome} to come`,
        progress: {
          done: arrivals.checkedIn,
          of: arrivals.total,
          label: `${arrivals.checkedIn} of ${arrivals.total} arrivals checked in`,
        },
        ...ARRIVALS,
      },
      {
        key: 'departures',
        label: 'Departures',
        value: String(departures.total),
        context: `${departures.checkedOut} checked out · ${departures.due} due`,
        progress: {
          done: departures.checkedOut,
          of: departures.total,
          label: `${departures.checkedOut} of ${departures.total} departures checked out`,
        },
        ...DEPARTURES,
      },
      {
        key: 'inHouse',
        label: 'In house',
        value: String(inHouse.rooms),
        context: `${inHouse.rooms === 1 ? 'room' : 'rooms'} · ${plural(inHouse.guests, 'guest')}`,
        to: '/front-desk',
        search: { tab: 'in_house' },
      },
    ],
  }
}

function auditTile(watch: Watch, timeZone: string): RoleTile | null {
  const audit = watch.nightAudit
  if (!audit) return null
  const last = audit.lastClose
  return {
    key: 'audit',
    icon: 'audit',
    label: 'Night audit',
    value: audit.running ? 'Running' : last ? shortDate(last.businessDate) : 'Not run yet',
    context: last
      ? `Closed ${clock(last.closedAt, timeZone)} by ${last.closedByName}`
      : 'No day closed yet',
    tone: 'violet',
    to: '/night-audit',
  }
}

function exceptionsTile(watch: Watch): RoleTile | null {
  const exceptions = watch.exceptions
  if (!exceptions) return null
  return {
    key: 'exceptions',
    icon: 'exceptions',
    label: 'Exceptions yesterday',
    value: String(exceptions.count),
    context: exceptions.date ? `Business date ${shortDate(exceptions.date)}` : 'No day closed yet',
    tone: exceptions.count > 0 ? 'amber' : 'emerald',
    to: '/leakage',
    search: exceptions.date ? { date: exceptions.date } : undefined,
  }
}

export function hotelLeadView(work: HomeWork, now: Date): RoleView {
  const hotel = work.hotels[0]
  const hotelId = hotel?.id ?? ''
  const needs: Need[] = []
  const tiles: (RoleTile | null)[] = []
  if (work.hotel) {
    tiles.push(auditTile(work.hotel, hotel?.timeZone ?? 'Africa/Lagos'), exceptionsTile(work.hotel))
  }
  if (work.desk) {
    needs.push(...deskNeeds(work.desk).filter((n) => n.key === 'unassigned' || n.key === 'balance'))
  }
  if (work.pos) {
    tiles.push(billsTile(work.pos))
    if (work.pos.pastClosing > 0) needs.push(pastClosingNeed(work.pos.pastClosing))
  }
  const attendance = work.people?.attendance
  if (attendance) tiles.push(onDutyTile(attendance))
  if (work.desk) tiles.push(readyTile(work.desk))
  needs.push(
    ...watchNeeds(work.hotel, hotelId),
    ...approvalsNeed(work.approvals),
    ...setupNeeds(work),
    ...behindNeeds(work, now),
  )
  return view({
    hero: work.desk ? dayHero(work.desk) : null,
    needs,
    tiles: tiles.filter((tile): tile is RoleTile => tile !== null),
  })
}

// The owner, viewer and group admin on All hotels: approvals, hotels whose night audit didn't
// close yesterday, cashier shifts with a difference, and setup to finish. The group's figures and
// each hotel's day sit beside it (live-figures.tsx, group-days.tsx).
export function groupLeadView(work: HomeWork, now: Date): RoleView {
  const needs: Need[] = [...approvalsNeed(work.approvals)]
  for (const audit of work.finance?.audits ?? []) {
    if (audit.closed) continue
    needs.push({
      key: `audit-${audit.hotelId}`,
      tone: 'amber',
      title: `Night audit didn't run at ${audit.name}`,
      detail: audit.lastClosed
        ? `Last closed ${shortDate(audit.lastClosed)}. Run it so the business date moves on.`
        : 'No day closed yet.',
      to: '/night-audit',
      search: { hotel: audit.hotelId },
    })
  }
  const shifts = work.finance?.unbalancedShifts ?? 0
  if (shifts > 0) {
    needs.push({
      key: 'shifts',
      tone: 'amber',
      title: `${plural(shifts, 'cashier shift')} with a difference`,
      detail: 'Closed in the last 7 days with cash over or short.',
      to: '/cash/shifts',
      search: { segment: 'difference' },
    })
  }
  const audited = new Set((work.finance?.audits ?? []).map((audit) => audit.hotelId))
  needs.push(
    ...setupNeeds(work),
    // Hotels the night audit list doesn't cover (not live, or audits not readable) still say so.
    ...behindNeeds({ ...work, hotels: work.hotels.filter((hotel) => !audited.has(hotel.id)) }, now),
  )
  return view({ needs })
}
