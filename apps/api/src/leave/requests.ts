// Leave requests (spec: "User flow", "Permissions"): entered for an employee by their head of
// department or HR (`leave.enter`; staff never enter their own, plan ⚑ 11), approved or declined by
// HR or the GM (`leave.approve`), never by whoever entered it and never on their own leave; the
// owner's own entry is self-approved (decision 0041). Approving takes the person off the rosters on
// those days. Every write locks the request (or the employee, to enter) and is audited.
import {
  type ApproveLeaveInput,
  addDays,
  approveLeaveSchema,
  type DecideLeaveInput,
  decideLeaveSchema,
  type EnterLeaveInput,
  enterLeaveSchema,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  type LeaveList,
  type LeaveListInput,
  type LeaveRequest,
  type LeaveStaff,
  leaveDays,
  leaveListInputSchema,
  leaveSpanWords,
  leaveStaffInputSchema,
  monthLabel,
  weekStartOf,
} from '@vento/shared'
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import type { z } from 'zod'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { employeeHotels, employees } from '../db/schema/employees.ts'
import { leaveRequests } from '../db/schema/leave.ts'
import { payrollRunLines, payrollRuns } from '../db/schema/payroll.ts'
import { rosterShifts, rosters } from '../db/schema/rosters.ts'
import { findEmployee } from '../employees/context.ts'
import { type BookingHotel, holdBookingHotel, loadBookingHotel } from '../reservations/context.ts'
import { holdRosterWeek, ownEmployeeId } from '../rosters/context.ts'
import type { Access } from '../tenancy/access.ts'
import { balancesOf } from './balances.ts'
import {
  canApprove,
  canEnter,
  type Db,
  employeeAt,
  leaveDepartments,
  type Reader,
  requireApprove,
  requireDepartment,
  requireEnter,
  requireRead,
  type Tx,
} from './context.ts'
import {
  alreadyPaid,
  casualLeave,
  leaveChanged,
  leaveNotFound,
  notEmployed,
  notEnoughLeft,
  notPending,
  overlaps,
  ownEntry,
  ownLeave,
} from './errors.ts'

type RequestRow = typeof leaveRequests.$inferSelect
type Person = { fullName: string; staffNumber: string; jobTitle: string }

function rowView(access: Access, own: string | null, r: RequestRow, person: Person): LeaveRequest {
  const approver = canApprove(access) && r.employeeId !== own
  const mayApprove =
    approver && (r.enteredByMemberId !== access.memberId || ownerSelfApproves(access))
  return {
    id: r.id,
    version: r.version,
    employeeId: r.employeeId,
    ...person,
    type: r.type,
    firstDay: r.firstDay,
    lastDay: r.lastDay,
    days: r.days,
    note: r.note,
    status: r.status,
    enteredByName: r.enteredByName,
    enteredAt: r.createdAt.toISOString(),
    decidedByName: r.decidedByName,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionReason: r.decisionReason,
    selfApproved: r.selfApproved,
    canApprove: r.status === 'pending' && mayApprove,
    canCancel:
      (r.status === 'pending' && (approver || r.enteredByMemberId === access.memberId)) ||
      (r.status === 'approved' && approver),
  }
}

// `overlapping` (Ask Vento's staff tool): only leave that touches those days, filtered in the query.
export async function listLeave(
  db: Reader,
  access: Access,
  raw: LeaveListInput,
  overlapping?: { from: string; to: string },
): Promise<LeaveList> {
  requireRead(access)
  const input = leaveListInputSchema.parse(raw)
  const hotel = await loadBookingHotel(db, access, input.propertyId)
  const departments = leaveDepartments(access)
  const atHotel = and(
    eq(leaveRequests.organizationId, access.organizationId),
    sql`exists (select 1 from ${employeeHotels} eh where eh.employee_id = ${leaveRequests.employeeId}
      and eh.property_id = ${hotel.id})`,
    // A head of department sees their own departments' leave only.
    departments
      ? inArray(
          leaveRequests.employeeId,
          db
            .select({ id: employees.id })
            .from(employees)
            .where(and(eq(employees.organizationId, access.organizationId), inDepartments(access))),
        )
      : undefined,
  )
  const where = and(
    atHotel,
    input.show ? eq(leaveRequests.status, input.show) : undefined,
    overlapping ? lte(leaveRequests.firstDay, overlapping.to) : undefined,
    overlapping ? gte(leaveRequests.lastDay, overlapping.from) : undefined,
  )
  const [total] = await db.select({ n: count() }).from(leaveRequests).where(where)
  const [pending] = await db
    .select({ n: count() })
    .from(leaveRequests)
    .where(and(atHotel, eq(leaveRequests.status, 'pending')))
  const rows = await db
    .select({
      request: leaveRequests,
      fullName: employees.fullName,
      staffNumber: employees.staffNumber,
      jobTitle: employees.jobTitle,
    })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .where(where)
    // Waiting first, then the latest leave first.
    .orderBy(
      sql`${leaveRequests.status} = 'pending' desc`,
      desc(leaveRequests.firstDay),
      asc(employees.fullName),
    )
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  const own = await ownEmployeeId(db, access)
  return {
    items: rows.map((r) => rowView(access, own, r.request, r)),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
    pending: pending?.n ?? 0,
    canEnter: canEnter(access),
    canApprove: canApprove(access),
  }
}

// Active salaried staff at the hotel, by name: who leave is entered for.
export async function leaveStaff(
  db: Reader,
  access: Access,
  raw: z.input<typeof leaveStaffInputSchema>,
): Promise<LeaveStaff> {
  requireEnter(access)
  const input = leaveStaffInputSchema.parse(raw)
  const hotel = await loadBookingHotel(db, access, input.propertyId)
  const items = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      staffNumber: employees.staffNumber,
      jobTitle: employees.jobTitle,
    })
    .from(employees)
    .innerJoin(
      employeeHotels,
      and(eq(employeeHotels.employeeId, employees.id), eq(employeeHotels.propertyId, hotel.id)),
    )
    .where(
      and(
        eq(employees.organizationId, access.organizationId),
        eq(employees.status, 'active'),
        eq(employees.engagement, 'salaried'),
        isNull(employees.archivedAt),
        inDepartments(access),
      ),
    )
    .orderBy(asc(employees.fullName))
  return { items }
}

function inDepartments(access: Access) {
  const departments = leaveDepartments(access)
  if (!departments) return undefined
  return departments.length ? inArray(employees.department, [...departments]) : sql`false`
}

async function overlapping(
  tx: Tx,
  organizationId: string,
  employeeId: string,
  r: Pick<RequestRow, 'id' | 'firstDay' | 'lastDay'>,
) {
  const [found] = await tx
    .select({ firstDay: leaveRequests.firstDay, lastDay: leaveRequests.lastDay })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.organizationId, organizationId),
        eq(leaveRequests.employeeId, employeeId),
        inArray(leaveRequests.status, ['pending', 'approved']),
        lte(leaveRequests.firstDay, r.lastDay),
        gte(leaveRequests.lastDay, r.firstDay),
        sql`${leaveRequests.id} <> ${r.id}`,
      ),
    )
    .limit(1)
  return found
}

// Enough days of the type left this year, the request itself left out of what is waiting.
async function requireBalance(
  tx: Tx,
  access: Access,
  person: { id: string; entityId: string; fullName: string },
  r: Pick<RequestRow, 'id' | 'type' | 'firstDay' | 'days'>,
) {
  if (r.type === 'unpaid') return
  const year = Number(r.firstDay.slice(0, 4))
  const found = await balancesOf(tx, access.organizationId, [person], year, r.id)
  const balance = found.get(person.id)?.balances.find((b) => b.type === r.type)
  const left = Math.max(0, balance?.left ?? 0)
  if (r.days > left) {
    throw notEnoughLeft(person.fullName, left, LEAVE_TYPE_LABELS[r.type].toLowerCase(), r.days)
  }
}

const personOf = (e: { fullName: string; staffNumber: string; jobTitle: string }): Person => ({
  fullName: e.fullName,
  staffNumber: e.staffNumber,
  jobTitle: e.jobTitle,
})

async function viewById(db: Reader, access: Access, id: string): Promise<LeaveRequest> {
  const [row] = await db
    .select({
      request: leaveRequests,
      fullName: employees.fullName,
      staffNumber: employees.staffNumber,
      jobTitle: employees.jobTitle,
    })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.organizationId, access.organizationId)))
  if (!row) throw leaveNotFound()
  // Within the member's hotels and departments, or "not found" (an idempotency key replayed by
  // someone else never shows them another hotel's leave).
  await withinReach(db, access, row.request.employeeId)
  return rowView(access, await ownEmployeeId(db, access), row.request, row)
}

async function withinReach(db: Reader, access: Access, employeeId: string) {
  const { row } = await findEmployee(db, access, employeeId).catch(() => {
    throw leaveNotFound()
  })
  try {
    requireDepartment(access, row)
  } catch {
    throw leaveNotFound()
  }
  return row
}

async function replayOf(db: Reader, access: Access, key: string) {
  const [seen] = await db
    .select({ id: leaveRequests.id })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.organizationId, access.organizationId),
        eq(leaveRequests.idempotencyKey, key),
      ),
    )
  return seen?.id ?? null
}

export async function enterLeave(
  db: Db,
  access: Access,
  raw: EnterLeaveInput,
): Promise<LeaveRequest> {
  requireEnter(access)
  const input = enterLeaveSchema.parse(raw)
  const replay = await replayOf(db, access, input.idempotencyKey)
  if (replay) return viewById(db, access, replay)
  let id: string
  try {
    id = await db.transaction(async (tx) => {
      const hotel = await holdBookingHotel(tx, access, input.propertyId)
      const person = await employeeAt(tx, access, input.employeeId, hotel.id, true)
      // A resend that waited on the employee's lock finds the first send's leave, not an overlap.
      const sent = await replayOf(tx, access, input.idempotencyKey)
      if (sent) return sent
      if (person.id === (await ownEmployeeId(tx, access))) throw ownLeave()
      if (person.engagement === 'casual') throw casualLeave(person.fullName)
      if (
        person.startDate > input.firstDay ||
        (person.leftOn !== null && person.leftOn < input.lastDay)
      ) {
        throw notEmployed(person.fullName)
      }
      const draft = {
        id: '00000000-0000-0000-0000-000000000000',
        type: input.type,
        firstDay: input.firstDay,
        lastDay: input.lastDay,
        days: leaveDays(input.firstDay, input.lastDay),
      }
      const clash = await overlapping(tx, access.organizationId, person.id, draft)
      if (clash) throw overlaps(person.fullName, leaveSpanWords(clash.firstDay, clash.lastDay))
      await requireBalance(tx, access, person, draft)
      const [made] = await tx
        .insert(leaveRequests)
        .values({
          organizationId: access.organizationId,
          employeeId: person.id,
          type: input.type,
          firstDay: input.firstDay,
          lastDay: input.lastDay,
          days: draft.days,
          note: input.note || null,
          enteredByMemberId: access.memberId,
          enteredByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw new Error('Insert returned nothing')
      await recordAudit(tx, access, {
        action: 'leave.entered',
        entityType: 'leave_request',
        entityId: made.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          employeeId: person.id,
          employeeName: person.fullName,
          type: made.type,
          typeName: LEAVE_TYPE_LABELS[made.type],
          firstDay: made.firstDay,
          lastDay: made.lastDay,
          days: made.days,
          note: made.note,
        },
      })
      return made.id
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const again = await replayOf(db, access, input.idempotencyKey)
    if (!again) throw error
    id = again
  }
  return viewById(db, access, id)
}

// The request FOR UPDATE at this version, with its employee within the member's hotels and one of
// their hotels for the audit trail.
async function lockRequest(tx: Tx, access: Access, input: ApproveLeaveInput) {
  const [row] = await tx
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.id, input.requestId),
        eq(leaveRequests.organizationId, access.organizationId),
      ),
    )
    .for('update')
  if (!row) throw leaveNotFound()
  const { row: person, hotelIds } = await findEmployee(tx, access, row.employeeId).catch(() => {
    throw leaveNotFound()
  })
  try {
    requireDepartment(access, person)
  } catch {
    throw leaveNotFound()
  }
  if (row.version !== input.version) throw leaveChanged()
  const hotelId =
    hotelIds.find((id) => access.allProperties || access.propertyIds.includes(id)) ?? ''
  const hotel = await holdBookingHotel(tx, access, hotelId)
  const own = await ownEmployeeId(tx, access)
  return { row, person, hotel, own }
}

const auditAfter = (row: RequestRow, person: { fullName: string }) => ({
  employeeId: row.employeeId,
  employeeName: person.fullName,
  type: row.type,
  typeName: LEAVE_TYPE_LABELS[row.type],
  firstDay: row.firstDay,
  lastDay: row.lastDay,
  days: row.days,
})

// Monday of every week the leave touches, in order.
function weeksOf(firstDay: string, lastDay: string): string[] {
  const weeks: string[] = []
  for (let week = weekStartOf(firstDay); week <= lastDay; week = addDays(week, 7)) weeks.push(week)
  return weeks
}

type RemovedShift = { date: string; shift: string; rosterId: string }

// The person's shifts on the leave's days come off every roster they're on, each roster moved on a
// version (and counted as a change when published). The weeks are held first, so a roster save
// that read the leave before this approval finishes before it, or reads the approved leave.
async function offRosters(tx: Tx, row: RequestRow): Promise<RemovedShift[]> {
  for (const week of weeksOf(row.firstDay, row.lastDay)) {
    await holdRosterWeek(tx, row.organizationId, week)
  }
  const gone = await tx
    .delete(rosterShifts)
    .where(
      and(
        eq(rosterShifts.organizationId, row.organizationId),
        eq(rosterShifts.employeeId, row.employeeId),
        gte(rosterShifts.date, row.firstDay),
        lte(rosterShifts.date, row.lastDay),
      ),
    )
    .returning({
      rosterId: rosterShifts.rosterId,
      date: rosterShifts.date,
      shift: rosterShifts.shift,
    })
  const ids = [...new Set(gone.map((g) => g.rosterId))]
  if (ids.length) {
    await tx
      .update(rosters)
      .set({
        version: sql`${rosters.version} + 1`,
        changesAfterPublish: sql`${rosters.changesAfterPublish} + (case when ${rosters.status} = 'published' then 1 else 0 end)`,
        updatedAt: new Date(),
      })
      .where(and(eq(rosters.organizationId, row.organizationId), inArray(rosters.id, ids)))
  }
  return gone
    .map((g) => ({ date: g.date, shift: g.shift, rosterId: g.rosterId }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function approveLeave(
  db: Db,
  access: Access,
  raw: ApproveLeaveInput,
): Promise<LeaveRequest> {
  requireApprove(access)
  const input = approveLeaveSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { row, person, hotel, own } = await lockRequest(tx, access, input)
    if (row.employeeId === own) throw ownLeave()
    if (row.status !== 'pending') throw notPending(LEAVE_STATUS_LABELS[row.status])
    const selfApproved = row.enteredByMemberId === access.memberId
    if (selfApproved && !ownerSelfApproves(access)) throw ownEntry()
    // Still employed on those days: a leaving date may have been set since it was entered.
    if (
      person.startDate > row.firstDay ||
      (person.leftOn !== null && person.leftOn < row.lastDay)
    ) {
      throw notEmployed(person.fullName)
    }
    await requireBalance(tx, access, person, row)
    await tx
      .update(leaveRequests)
      .set({
        status: 'approved',
        decidedByMemberId: access.memberId,
        decidedByName: access.userName,
        decidedAt: new Date(),
        selfApproved,
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(leaveRequests.id, row.id))
    const removed = await offRosters(tx, row)
    await recordAudit(tx, access, {
      action: 'leave.approved',
      entityType: 'leave_request',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { status: 'pending' },
      after: {
        status: 'approved',
        ...auditAfter(row, person),
        enteredByName: row.enteredByName,
        shiftsRemoved: removed.length,
        removedShifts: removed,
        ...(selfApproved ? selfApprovedMark : {}),
      },
    })
    if (selfApproved) await selfApproval(tx, access, row, person, hotel)
  })
  return viewById(db, access, input.requestId)
}

async function selfApproval(
  tx: Tx,
  access: Access,
  row: RequestRow,
  person: { fullName: string },
  hotel: BookingHotel,
) {
  await recordSelfApproval(tx, access, {
    kind: 'leave',
    kindLabel: 'Leave',
    entityType: 'leave_request',
    entityId: row.id,
    reference: `${person.fullName} · ${LEAVE_TYPE_LABELS[row.type]} · ${leaveSpanWords(row.firstDay, row.lastDay)}`,
    amount: null,
    hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate, live: hotel.live },
  })
}

export async function declineLeave(
  db: Db,
  access: Access,
  raw: DecideLeaveInput,
): Promise<LeaveRequest> {
  requireApprove(access)
  const input = decideLeaveSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { row, person, hotel, own } = await lockRequest(tx, access, input)
    if (row.employeeId === own) throw ownLeave()
    if (row.status !== 'pending') throw notPending(LEAVE_STATUS_LABELS[row.status])
    if (row.enteredByMemberId === access.memberId && !ownerSelfApproves(access)) throw ownEntry()
    await decide(tx, access, row, 'declined', input.reason)
    await recordAudit(tx, access, {
      action: 'leave.declined',
      entityType: 'leave_request',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: 'pending' },
      after: { status: 'declined', ...auditAfter(row, person) },
    })
  })
  return viewById(db, access, input.requestId)
}

async function decide(
  tx: Tx,
  access: Access,
  row: RequestRow,
  status: 'declined' | 'cancelled',
  reason: string,
) {
  await tx
    .update(leaveRequests)
    .set({
      status,
      decidedByMemberId: access.memberId,
      decidedByName: access.userName,
      decidedAt: new Date(),
      decisionReason: reason,
      version: row.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(leaveRequests.id, row.id))
}

// The first month whose approved or paid run already took one of these unpaid days off pay.
async function paidMonth(tx: Tx, row: RequestRow): Promise<string | null> {
  const [found] = await tx
    .select({ month: payrollRuns.month })
    .from(payrollRunLines)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payrollRunLines.runId))
    .where(
      and(
        eq(payrollRunLines.organizationId, row.organizationId),
        eq(payrollRunLines.employeeId, row.employeeId),
        inArray(payrollRuns.status, ['approved', 'paid']),
        sql`exists (select 1 from jsonb_array_elements_text(${payrollRunLines.unpaidLeaveDates}) d
          where d::date between ${row.firstDay}::date and ${row.lastDay}::date)`,
      ),
    )
    .orderBy(asc(payrollRuns.month))
    .limit(1)
  return found?.month ?? null
}

export async function cancelLeave(
  db: Db,
  access: Access,
  raw: DecideLeaveInput,
): Promise<LeaveRequest> {
  requireRead(access)
  const input = decideLeaveSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { row, person, hotel, own } = await lockRequest(tx, access, input)
    const view = rowView(access, own, row, personOf(person))
    if (row.status !== 'pending' && row.status !== 'approved') {
      throw notPending(LEAVE_STATUS_LABELS[row.status])
    }
    if (!view.canCancel) {
      if (row.employeeId === own) throw ownLeave()
      requireApprove(access)
    }
    if (row.status === 'approved' && row.type === 'unpaid') {
      const month = await paidMonth(tx, row)
      if (month) throw alreadyPaid(monthLabel(month, false))
    }
    await decide(tx, access, row, 'cancelled', input.reason)
    await recordAudit(tx, access, {
      action: 'leave.cancelled',
      entityType: 'leave_request',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: row.status },
      after: { status: 'cancelled', ...auditAfter(row, person) },
    })
  })
  return viewById(db, access, input.requestId)
}
