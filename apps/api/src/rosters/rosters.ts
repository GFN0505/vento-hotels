// A department's week of shifts at a hotel (spec rule "Roster"): drafted by HR, the GM or a head of
// department (`roster.manage`), then published for staff. A save replaces the week's shifts in one
// transaction, the roster row locked and its version checked, so two people editing at once never
// mix their weeks; a save after publishing stays published and is audited cell by cell
// (`roster.changed_after_publish`). Copy last week fills an empty week from the one before.
import {
  addDays,
  dayLabel,
  type LedgerDepartment,
  type PublishRosterInput,
  publishRosterSchema,
  type RosterCell,
  type RosterInput,
  type RosterView,
  rosterDepartmentLabel,
  rosterInputSchema,
  type SaveRosterInput,
  saveRosterSchema,
  weekDates,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { members, users } from '../db/schema/auth.ts'
import { rosterShifts, rosters } from '../db/schema/rosters.ts'
import { approvedLeave } from '../leave/days.ts'
import { type BookingHotel, holdBookingHotel } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  type Db,
  departmentStaff,
  holdRosterWeek,
  hotelFor,
  type Reader,
  requireRead,
  requireRoster,
  type Scope,
  settingsOf,
  type Tx,
} from './context.ts'
import {
  nothingToCopy,
  onLeave,
  rosterChanged,
  rosterEmployee,
  rosterNotEmpty,
  rosterNotFound,
} from './errors.ts'

type RosterRow = typeof rosters.$inferSelect

const canEdit = (access: Access) => can(access, 'roster.manage') && !access.deviceId

// Approved leave in the week (brick 16), by `${employeeId}|${date}`.
const leaveOn = (db: Reader, organizationId: string, weekStart: string, ids: string[]) =>
  approvedLeave(db, organizationId, weekStart, addDays(weekStart, 6), { employeeIds: ids })

async function rosterRow(
  db: Pick<Reader, 'select'>,
  scope: Scope,
  department: LedgerDepartment,
  weekStart: string,
): Promise<RosterRow | undefined> {
  const [row] = await db
    .select()
    .from(rosters)
    .where(
      and(
        eq(rosters.organizationId, scope.organizationId),
        eq(rosters.propertyId, scope.propertyId),
        eq(rosters.department, department),
        eq(rosters.weekStart, weekStart),
      ),
    )
  return row
}

async function cellsOf(db: Pick<Reader, 'select'>, organizationId: string, rosterId: string) {
  const rows = await db
    .select({
      employeeId: rosterShifts.employeeId,
      date: rosterShifts.date,
      shift: rosterShifts.shift,
    })
    .from(rosterShifts)
    .where(
      and(eq(rosterShifts.organizationId, organizationId), eq(rosterShifts.rosterId, rosterId)),
    )
    .orderBy(asc(rosterShifts.date))
  return rows as RosterCell[]
}

async function view(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  department: LedgerDepartment,
  weekStart: string,
): Promise<RosterView> {
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  // One after another: `db` may be a transaction's single connection.
  const row = await rosterRow(db, scope, department, weekStart)
  const settings = await settingsOf(db, scope)
  const last = await rosterRow(db, scope, department, addDays(weekStart, -7))
  const cells = row ? await cellsOf(db, scope.organizationId, row.id) : []
  const staff = await departmentStaff(
    db,
    scope,
    department,
    cells.map((c) => c.employeeId),
  )
  const lastCells = last ? await cellsOf(db, scope.organizationId, last.id) : []
  const leave = await leaveOn(
    db,
    scope.organizationId,
    weekStart,
    staff.map((s) => s.id),
  )
  let publishedByName: string | null = null
  if (row?.publishedByMemberId) {
    const [who] = await db
      .select({ name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.id, row.publishedByMemberId))
    publishedByName = who?.name ?? null
  }
  return {
    propertyId: hotel.id,
    department,
    weekStart,
    dates: weekDates(weekStart),
    roster: row
      ? {
          id: row.id,
          status: row.status,
          version: row.version,
          publishedAt: row.publishedAt?.toISOString() ?? null,
          publishedByName,
          changesAfterPublish: row.changesAfterPublish,
        }
      : null,
    shifts: settings.shifts,
    employees: staff,
    cells,
    leave: [...leave].map(([key, day]) => {
      const [employeeId = '', date = ''] = key.split('|')
      return { employeeId, date, type: day.type }
    }),
    lastWeekHasShifts: lastCells.length > 0,
    canEdit: canEdit(access),
  }
}

export async function getRoster(db: Reader, access: Access, raw: RosterInput): Promise<RosterView> {
  requireRead(access)
  const input = rosterInputSchema.parse(raw)
  const hotel = await hotelFor(db, access, input.propertyId)
  return view(db, access, hotel, input.department, input.weekStart)
}

const cellKey = (c: Pick<RosterCell, 'employeeId' | 'date'>) => `${c.employeeId}:${c.date}`

// The week's shifts replaced by `cells`, the roster created if the week had none. Returns the
// changes (for the audit) and the roster.
async function writeWeek(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  input: { department: LedgerDepartment; weekStart: string; version: number | null },
  cells: RosterCell[],
  action: 'saved' | 'copied',
): Promise<void> {
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  await holdRosterWeek(tx, scope.organizationId, input.weekStart)
  const [existing] = await tx
    .select()
    .from(rosters)
    .where(
      and(
        eq(rosters.organizationId, scope.organizationId),
        eq(rosters.propertyId, scope.propertyId),
        eq(rosters.department, input.department),
        eq(rosters.weekStart, input.weekStart),
      ),
    )
    .for('update')
  if ((existing?.version ?? null) !== input.version) throw rosterChanged()
  const before = existing ? await cellsOf(tx, scope.organizationId, existing.id) : []
  const dates = new Set(weekDates(input.weekStart))
  const staff = await departmentStaff(
    tx,
    scope,
    input.department,
    before.map((c) => c.employeeId),
  )
  const allowed = new Set(staff.map((s) => s.id))
  const names = new Map(staff.map((s) => [s.id, s.fullName]))
  const leave = await leaveOn(tx, scope.organizationId, input.weekStart, [...allowed])
  const unique = new Map<string, RosterCell>()
  for (const cell of cells) {
    if (!dates.has(cell.date) || !allowed.has(cell.employeeId)) throw rosterEmployee()
    if (leave.has(`${cell.employeeId}|${cell.date}`)) {
      throw onLeave(names.get(cell.employeeId) ?? 'This person', dayLabel(cell.date))
    }
    unique.set(cellKey(cell), cell)
  }
  const after = [...unique.values()]
  let roster = existing
  if (!roster) {
    try {
      ;[roster] = await tx
        .insert(rosters)
        .values({
          ...scope,
          department: input.department,
          weekStart: input.weekStart,
          createdByMemberId: access.memberId,
        })
        .returning()
    } catch (error) {
      // Someone else made this week's roster a moment ago.
      if (isUniqueViolation(error)) throw rosterChanged()
      throw error
    }
    if (!roster) throw rosterNotFound()
  }
  const published = roster.status === 'published'
  const was = new Map(before.map((c) => [cellKey(c), c.shift]))
  const now = new Map(after.map((c) => [cellKey(c), c.shift]))
  const changes = [...new Set([...was.keys(), ...now.keys()])]
    .filter((key) => was.get(key) !== now.get(key))
    .map((key) => {
      const [employeeId = '', date = ''] = key.split(':')
      return {
        employeeId,
        name: names.get(employeeId) ?? '',
        date,
        before: was.get(key) ?? 'off',
        after: now.get(key) ?? 'off',
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
  if (existing && changes.length === 0) return
  await tx
    .delete(rosterShifts)
    .where(
      and(
        eq(rosterShifts.organizationId, scope.organizationId),
        eq(rosterShifts.rosterId, roster.id),
      ),
    )
  if (after.length) {
    await tx.insert(rosterShifts).values(
      after.map((c) => ({
        organizationId: scope.organizationId,
        rosterId: roster.id,
        employeeId: c.employeeId,
        date: c.date,
        shift: c.shift,
      })),
    )
  }
  await tx
    .update(rosters)
    .set({
      version: roster.version + (existing ? 1 : 0),
      changesAfterPublish: roster.changesAfterPublish + (published ? 1 : 0),
      updatedAt: new Date(),
    })
    .where(eq(rosters.id, roster.id))
  await recordAudit(tx, access, {
    action: published ? 'roster.changed_after_publish' : `roster.${action}`,
    entityType: 'roster',
    entityId: roster.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: { shifts: before.length },
    after: {
      department: input.department,
      departmentName: rosterDepartmentLabel(input.department),
      weekStart: input.weekStart,
      status: roster.status,
      shifts: after.length,
      // After publishing, what changed and for whom; before it, just how many.
      ...(published ? { changes } : { changed: changes.length }),
    },
  })
}

export async function saveRoster(
  db: Db,
  access: Access,
  raw: SaveRosterInput,
): Promise<RosterView> {
  requireRoster(access)
  const input = saveRosterSchema.parse(raw)
  await db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, input.propertyId)
    await writeWeek(tx, access, hotel, input, input.cells, 'saved')
  })
  const hotel = await hotelFor(db, access, input.propertyId)
  return view(db, access, hotel, input.department, input.weekStart)
}

export async function copyLastWeek(db: Db, access: Access, raw: RosterInput): Promise<RosterView> {
  requireRoster(access)
  const input = rosterInputSchema.parse(raw)
  await db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, input.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const current = await rosterRow(tx, scope, input.department, input.weekStart)
    if (current && (await cellsOf(tx, scope.organizationId, current.id)).length > 0) {
      throw rosterNotEmpty()
    }
    const last = await rosterRow(tx, scope, input.department, addDays(input.weekStart, -7))
    const lastCells = last ? await cellsOf(tx, scope.organizationId, last.id) : []
    // Only people still in the department here carry over.
    const staff = new Set((await departmentStaff(tx, scope, input.department)).map((s) => s.id))
    // Nor onto a day of approved leave (brick 16).
    const leave = await leaveOn(tx, scope.organizationId, input.weekStart, [...staff])
    const cells = lastCells
      .filter((c) => staff.has(c.employeeId))
      .filter((c) => !leave.has(`${c.employeeId}|${addDays(c.date, 7)}`))
      .map((c) => ({ ...c, date: addDays(c.date, 7) }))
    if (!cells.length) throw nothingToCopy()
    await writeWeek(
      tx,
      access,
      hotel,
      { ...input, version: current?.version ?? null },
      cells,
      'copied',
    )
  })
  const hotel = await hotelFor(db, access, input.propertyId)
  return view(db, access, hotel, input.department, input.weekStart)
}

export async function publishRoster(
  db: Db,
  access: Access,
  raw: PublishRosterInput,
): Promise<RosterView> {
  requireRoster(access)
  const input = publishRosterSchema.parse(raw)
  const done = await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ propertyId: rosters.propertyId })
      .from(rosters)
      .where(and(eq(rosters.id, input.rosterId), eq(rosters.organizationId, access.organizationId)))
    if (!found) throw rosterNotFound()
    // Another hotel's roster reads as not found, like another group's.
    const hotel = await holdBookingHotel(tx, access, found.propertyId).catch(() => {
      throw rosterNotFound()
    })
    const [row] = await tx
      .select()
      .from(rosters)
      .where(and(eq(rosters.id, input.rosterId), eq(rosters.organizationId, access.organizationId)))
      .for('update')
    if (!row) throw rosterNotFound()
    if (row.version !== input.version) throw rosterChanged()
    if (row.status !== 'published') {
      const shifts = await cellsOf(tx, access.organizationId, row.id)
      await tx
        .update(rosters)
        .set({
          status: 'published',
          publishedAt: new Date(),
          publishedByMemberId: access.memberId,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(rosters.id, row.id))
      await recordAudit(tx, access, {
        action: 'roster.published',
        entityType: 'roster',
        entityId: row.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { status: 'draft' },
        after: {
          status: 'published',
          department: row.department,
          departmentName: rosterDepartmentLabel(row.department),
          weekStart: row.weekStart,
          shifts: shifts.length,
        },
      })
    }
    return { hotel, department: row.department, weekStart: row.weekStart }
  })
  return view(db, access, done.hotel, done.department, done.weekStart)
}
