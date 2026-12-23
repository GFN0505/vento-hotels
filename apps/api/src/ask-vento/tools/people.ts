// People (spec: "More lookups"): staff on the roster today and on duty now, staff on leave this
// week, and the last payroll's total cost, from the services the Attendance, Leave and Payroll pages
// use. Each part needs its own switch and read permission; none is read on a shared device's PIN
// sign-in. Staff names are fine; leave notes and correction reasons are never given.
import {
  addDays,
  dec,
  LEAVE_READERS,
  PAYROLL_READERS,
  type Permission,
  ROSTER_READERS,
  toAmount,
  weekStartOf,
} from '@vento/shared'
import type { Hotel } from '../../finance/context.ts'
import { listLeave } from '../../leave/requests.ts'
import { listRuns, runView } from '../../payroll/view.ts'
import { attendanceOf } from '../../rosters/attendance.ts'
import { naira } from '../figures.ts'
import { type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, hotelLink, idsNamed, inBatches, LIST_CAP } from './common.ts'

const NO_ACCESS = (part: string) => `You don't have access to ${part}.`

// The hotel's business week. Names, and counts by kind of leave, never side by side: the kind
// (sick, maternity) next to a name is personal.
async function onLeaveThisWeek(ctx: ToolContext, hotel: Hotel) {
  const monday = weekStartOf(hotel.businessDate)
  const sunday = addDays(monday, 6)
  const list = await listLeave(
    ctx.db,
    ctx.access,
    { propertyId: hotel.id, show: 'approved', pageSize: 100 },
    { from: monday, to: sunday },
  )
  const byType = new Map<string, number>()
  for (const l of list.items) byType.set(l.type, (byType.get(l.type) ?? 0) + 1)
  const names = [...new Set(list.items.map((l) => l.fullName))]
  return {
    week: `${monday} to ${sunday}`,
    staffOnLeave: list.total,
    names: names.slice(0, LIST_CAP),
    moreNames: Math.max(0, names.length - LIST_CAP) + (list.total - list.items.length),
    byKind: [...byType.entries()].map(([kind, count]) => ({ kind, count })),
    ...(list.total > list.items.length ? { byKindCoversFirst: list.items.length } : {}),
  }
}

async function lastPayroll(ctx: ToolContext, scope: Scope) {
  const runs = await listRuns(ctx.db, ctx.access, {
    ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    pageSize: 100,
  })
  // The latest month each company paid (or approved to pay).
  const latest = new Map<string, (typeof runs.items)[number]>()
  for (const run of runs.items) {
    if (run.status !== 'paid' && run.status !== 'approved') continue
    const seen = latest.get(run.entityId)
    if (!seen || run.month > seen.month) latest.set(run.entityId, run)
  }
  return Promise.all(
    [...latest.values()].map(async (run) => {
      const { totals } = await runView(ctx.db, ctx.access, run.id)
      return {
        company: run.companyName,
        month: run.monthLabel,
        status: run.status,
        staffPaid: totals.headcount,
        gross: naira(totals.gross),
        employerCosts: naira(totals.employerCosts),
        totalCost: naira(toAmount(dec(totals.gross).plus(totals.employerCosts))),
        netPay: naira(totals.net),
      }
    }),
  )
}

const sees = (
  ctx: ToolContext,
  readers: readonly Permission[],
  feature: 'hr_payroll' | 'rosters_attendance',
) => ctx.access.features.includes(feature) && !ctx.access.deviceId && allows(ctx.access, readers)

export async function staffToday(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  if (!ctx.access.features.includes('hr_payroll')) {
    throw new ScopeProblem("You don't have people and payroll in Vento.")
  }
  const can = {
    roster: sees(ctx, ROSTER_READERS, 'rosters_attendance'),
    leave: sees(ctx, LEAVE_READERS, 'rosters_attendance'),
    payroll: sees(ctx, PAYROLL_READERS, 'hr_payroll') && allows(ctx.access, ['employee.pay_view']),
  }
  if (!Object.values(can).some(Boolean)) throw new ScopeProblem(NO_ACCESS('people and payroll'))
  const hotels = await inBatches(scope.hotels, async (hotel) => {
    const attendance = can.roster
      ? (
          await attendanceOf(ctx.db, ctx.access, {
            propertyId: hotel.id,
            date: hotel.businessDate,
            pageSize: 1,
          })
        ).summary
      : null
    return {
      hotel: hotel.name,
      today: hotel.businessDate,
      roster: attendance
        ? {
            rostered: attendance.rostered,
            onDutyNow: attendance.onDuty,
            clockedIn: attendance.clockedIn,
            late: attendance.late,
            absent: attendance.absent,
            onLeaveToday: attendance.onLeave,
          }
        : can.leave || can.payroll
          ? NO_ACCESS('rosters')
          : null,
      leave: can.leave ? await onLeaveThisWeek(ctx, hotel) : NO_ACCESS('leave'),
    }
  })
  const rostered = hotels
    .filter((h) => typeof h.roster === 'object' && h.roster !== null && h.roster.rostered > 0)
    .map((h) => h.hotel)
  const away = hotels
    .filter((h) => typeof h.leave === 'object' && h.leave.staffOnLeave > 0)
    .map((h) => h.hotel)
  return {
    output: {
      hotels,
      lastPayroll: can.payroll ? await lastPayroll(ctx, scope) : NO_ACCESS('payroll'),
    },
    links: [
      ...(can.roster
        ? hotelLink('Open Attendance', '/attendance', scope, {}, idsNamed(scope, rostered))
        : []),
      ...(can.leave ? hotelLink('Open Leave', '/leave', scope, {}, idsNamed(scope, away)) : []),
    ],
  }
}
