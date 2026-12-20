// People, revenue and setup: is every shift staffed and payroll on time; the bookings picture
// today; the group admin's setup health.
import type { HomeWork } from '@vento/shared'
import { plural } from '../home/figures-model'
import {
  approvalsNeed,
  type Hero,
  monthName,
  type Need,
  type RoleTile,
  type RoleView,
  view,
} from './model-kit'

type Attendance = NonNullable<NonNullable<HomeWork['people']>['attendance']>

export function onDutyTile(attendance: Attendance): Hero {
  const missing = attendance.late + attendance.absent
  return {
    key: 'on-duty',
    icon: 'staff',
    label: 'Staff on duty',
    value: `${attendance.onDuty} of ${attendance.rostered}`,
    context:
      attendance.rostered === 0
        ? 'No one rostered today'
        : `${attendance.late} late · ${attendance.absent} absent · ${attendance.onLeave} on leave`,
    tone: missing > 0 ? 'amber' : 'emerald',
    to: '/attendance',
    progress:
      attendance.rostered > 0
        ? {
            done: Math.min(attendance.onDuty, attendance.rostered),
            of: attendance.rostered,
            label: 'On duty',
          }
        : undefined,
  }
}

const PAYROLL_STATUS = {
  draft: 'Being prepared',
  reviewed: 'Reviewed, to approve',
  approved: 'Approved, to pay',
  paid: 'Paid',
} as const

export function peopleView(work: HomeWork): RoleView {
  const people = work.people
  if (!people) return view({ needs: approvalsNeed(work.approvals) })
  const tiles: RoleTile[] = []
  const needs: Need[] = []
  const hero: Hero = people.attendance
    ? onDutyTile(people.attendance)
    : {
        key: 'staff',
        icon: 'staff',
        label: 'Staff',
        value: String(people.staff),
        context: 'Active employees',
        tone: 'violet',
        to: '/employees',
      }
  for (const run of people.payroll ?? []) {
    const done = run.status === 'paid'
    tiles.push({
      key: `payroll-${run.entityName}`,
      icon: 'payroll',
      label: `Payroll · ${monthName(run.month)}`,
      value: done ? 'Paid' : plural(run.daysLeft, 'day'),
      context: `${run.status ? PAYROLL_STATUS[run.status] : 'Not started'}${
        (people.payroll?.length ?? 0) > 1 ? ` · ${run.entityName}` : ''
      }`,
      tone: !done && run.daysLeft <= 5 && run.status !== 'approved' ? 'amber' : 'slate',
      to: '/employees/payroll',
    })
    if (!done && run.daysLeft <= 5 && run.status !== 'approved') {
      needs.push({
        key: `payroll-${run.entityName}`,
        tone: 'amber',
        title: `${monthName(run.month)} payroll ${run.status ? 'isn’t approved' : 'isn’t started'}`,
        detail: `${plural(run.daysLeft, 'day')} to the end of the month${
          (people.payroll?.length ?? 0) > 1 ? ` · ${run.entityName}` : ''
        }.`,
        to: '/employees/payroll',
      })
    }
  }
  if (people.leaveWaiting !== null) {
    tiles.push({
      key: 'leave',
      icon: 'leave',
      label: 'Leave waiting',
      value: String(people.leaveWaiting),
      context: people.leaveWaiting === 0 ? 'No request waiting' : 'Waiting for a decision',
      tone: people.leaveWaiting > 0 ? 'amber' : 'slate',
      to: '/leave',
    })
  }
  if (people.attendance) {
    tiles.push({
      key: 'staff',
      icon: 'staff',
      label: 'Staff',
      value: String(people.staff),
      context: `${people.attendance.onLeave} on leave today`,
      tone: 'slate',
      to: '/employees',
    })
  }
  if ((people.missingDetails ?? 0) > 0) {
    needs.push({
      key: 'missing',
      tone: 'amber',
      title: `${plural(people.missingDetails ?? 0, 'person', 'people')} missing bank or pension details`,
      detail: 'Add them before payroll, or their pay can’t go on the bank schedule.',
      to: '/employees',
    })
  }
  if (people.attendance && people.attendance.absent > 0) {
    needs.push({
      key: 'absent',
      tone: 'blue',
      title: `${plural(people.attendance.absent, 'person', 'people')} absent today`,
      detail: 'Rostered and not clocked in.',
      to: '/attendance',
    })
  }
  needs.push(...approvalsNeed(work.approvals))
  return view({ hero, tiles, needs })
}

// --- Revenue and sales -----------------------------------------------------------------------------

export function bookingsView(work: HomeWork): RoleView {
  const bookings = work.bookings
  if (!bookings) return view({})
  const left = bookings.roomsLeft.reduce((sum, type) => sum + type.left, 0)
  const sellable = bookings.roomsLeft.reduce((sum, type) => sum + type.sellable, 0)
  const tiles: RoleTile[] = [
    {
      key: 'arrivals',
      icon: 'arrivals',
      label: 'Arrivals today',
      value: String(bookings.arrivalsToday),
      context: 'Due in on the business date',
      tone: 'slate',
      to: '/front-desk',
      search: { tab: 'arrivals' },
    },
    {
      key: 'in-house',
      icon: 'inHouse',
      label: 'In house tonight',
      value: plural(bookings.inHouseTonight, 'room'),
      context: 'Checked in and staying',
      tone: 'slate',
      to: '/front-desk',
      search: { tab: 'in_house' },
    },
  ]
  if (bookings.roomsLeft.length > 0) {
    tiles.push({
      key: 'left',
      icon: 'roomsLeft',
      label: 'Rooms left tonight',
      value: String(left),
      context: `of ${plural(sellable, 'room')} to sell`,
      tone: 'slate',
      to: '/rates/calendar',
    })
  }
  const needs: Need[] = []
  if ((bookings.pushesFailed ?? 0) > 0) {
    needs.push({
      key: 'pushes',
      tone: 'amber',
      title: `${plural(bookings.pushesFailed ?? 0, 'rate push', 'rate pushes')} failed`,
      detail: 'The channels may be selling old prices. Send them again.',
      to: '/rates/channels',
    })
  }
  if ((bookings.otaWaiting ?? 0) > 0) {
    needs.push({
      key: 'ota',
      tone: 'amber',
      title: `${plural(bookings.otaWaiting ?? 0, 'OTA booking')} waiting`,
      detail: 'Not taken in yet. Open them and fix what stopped them.',
      to: '/rates/channels',
    })
  }
  return view({
    hero: {
      key: 'made',
      icon: 'bookings',
      label: 'Bookings made today',
      value: String(bookings.madeToday),
      context: `${plural(bookings.cancelledToday, 'cancellation')} today`,
      tone: 'violet',
      to: '/reservations',
    },
    tiles,
    needs,
    list: bookings.roomsLeft.length
      ? {
          heading: 'Rooms left tonight by type',
          rows: bookings.roomsLeft.map((type) => ({
            key: type.name,
            label: type.name,
            value: `${type.left} left`,
            detail: `of ${plural(type.sellable, 'room')}`,
            tone: type.left === 0 ? 'amber' : undefined,
            to: '/rates/calendar',
          })),
        }
      : null,
  })
}

// --- Group admin -----------------------------------------------------------------------------------

export function setupView(work: HomeWork): RoleView {
  const setup = work.setup
  if (!setup) return view({})
  const needs: Need[] = []
  if (setup.invitesPending > 0) {
    needs.push({
      key: 'invites',
      tone: 'blue',
      title: `${plural(setup.invitesPending, 'invite')} not accepted`,
      detail: 'Resend the link, or remove the invite.',
      to: '/settings/members',
    })
  }
  if (setup.devicesQuiet > 0) {
    needs.push({
      key: 'devices',
      tone: 'amber',
      title: `${plural(setup.devicesQuiet, 'device')} not seen for a day`,
      detail: 'Check it is on and connected, or remove it.',
      to: '/settings/devices',
    })
  }
  return view({
    tiles: [
      {
        key: 'invites',
        icon: 'invites',
        label: 'Invites pending',
        value: String(setup.invitesPending),
        context: 'Not accepted yet',
        tone: 'slate',
        to: '/settings/members',
      },
      {
        key: 'devices',
        icon: 'devices',
        label: 'Devices quiet',
        value: String(setup.devicesQuiet),
        context: 'Not seen for a day',
        tone: setup.devicesQuiet > 0 ? 'amber' : 'slate',
        to: '/settings/devices',
      },
      {
        key: 'hotels',
        icon: 'hotels',
        label: 'Hotels not live',
        value: String(setup.hotelsNotLive),
        context: setup.hotelsNotLive === 0 ? 'Every hotel is live' : 'Still setting up',
        tone: 'slate',
        to: '/settings/hotels',
      },
      {
        key: 'modules',
        icon: 'modules',
        label: 'Modules off',
        value: String(setup.modulesOff),
        context: 'Switched by Vento on request',
        tone: 'slate',
        to: '/settings',
      },
    ],
    needs,
  })
}
