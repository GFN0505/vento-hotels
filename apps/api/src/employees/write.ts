// Adding and changing employees (spec: "User flow" 2 and 3, "Main path"): add (idempotent on the
// form's key), edit personal details and hotels, mark as left, archive and link a member, each in
// one transaction with its audit event and the employee row locked first. Pay, bank and year to date
// are in pay.ts. Audit events never carry a full account number, tax ID or pension number: only the
// last 4 digits (maskTail). Those numbers are sealed before they are written (sealed.ts).
import {
  type CreateEmployeeInput,
  createEmployeeSchema,
  type EmployeeDetail,
  type Engagement,
  type LedgerDepartment,
  linkMemberSchema,
  markLeftSchema,
  maskEmail,
  maskPhone,
  payAmountSchema,
  type UpdateEmployeeInput,
  updateEmployeeSchema,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { members, users } from '../db/schema/auth.ts'
import { employeeHotels, employeePay, employees, payComponents } from '../db/schema/employees.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  checkPlacement,
  type Db,
  type EmployeeRow,
  findEmployee,
  lockEmployee,
  requireManage,
  type Tx,
} from './context.ts'
import {
  badInput,
  componentNotFound,
  employeeNotFound,
  leftBeforeStart,
  memberLinked,
  memberNotFound,
  noPermission,
  notActive,
  notLeft,
  PAY_ONLY,
  staffNumberTaken,
} from './errors.ts'
import { maskedCipher, maskedPlain, open, seal, sealAccount, sealStatutory } from './sealed.ts'
import { ensurePayrollSetup } from './setup.ts'
import { detailOf } from './view.ts'

export type NewEmployee = {
  staffNumber: string
  fullName: string
  phone: string
  email: string | null
  entityId: string
  hotelIds: string[]
  department: LedgerDepartment
  jobTitle: string
  startDate: string
  engagement: Engagement
  dailyRate: string | null
  stateOfResidence: string | null
  taxId: string | null
  pfa: string | null
  pensionNumber: string | null
  nhfNumber: string | null
  bankName: string | null
  accountNumber: string | null
  accountName: string | null
  memberId: string | null
  components: { componentId: string; amount: string }[]
  idempotencyKey: string | null
  importJobId: string | null
}

export const bankOf = (row: { bankName: string | null; accountLast4: string | null }) =>
  row.bankName && row.accountLast4 ? { bankName: row.bankName, last4: row.accountLast4 } : null

// The amounts typed per component: '' is not paid; anything else above ₦0.00 (else the field's
// error, by its component).
export function parseAmounts(
  lines: readonly { componentId: string; amount: string }[],
): { componentId: string; amount: string }[] {
  const out: { componentId: string; amount: string }[] = []
  for (const line of lines) {
    if (line.amount.trim() === '') continue
    const parsed = payAmountSchema.safeParse(line.amount)
    if (!parsed.success) {
      throw badInput(
        `component:${line.componentId}`,
        parsed.error.issues[0]?.message ?? 'Enter an amount',
      )
    }
    out.push({ componentId: line.componentId, amount: parsed.data })
  }
  return out
}

export function parseDailyRate(engagement: Engagement, text: string | undefined): string | null {
  if (engagement !== 'casual') return null
  const parsed = payAmountSchema.safeParse(text ?? '')
  if (!parsed.success) {
    throw badInput('dailyRate', parsed.error.issues[0]?.message ?? 'Enter the daily rate')
  }
  return parsed.data
}

export async function requireComponents(tx: Tx, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return
  const found = await tx
    .select({ id: payComponents.id })
    .from(payComponents)
    .where(
      and(eq(payComponents.organizationId, organizationId), inArray(payComponents.id, [...ids])),
    )
  if (found.length !== new Set(ids).size) throw componentNotFound()
}

export async function memberName(tx: Pick<Tx, 'select'>, organizationId: string, memberId: string) {
  const [found] = await tx
    .select({ name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
  if (!found) throw memberNotFound()
  return found.name
}

async function requireMemberFree(
  tx: Tx,
  organizationId: string,
  memberId: string,
  employeeId: string | null,
): Promise<string> {
  const name = await memberName(tx, organizationId, memberId)
  const [other] = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.organizationId, organizationId), eq(employees.memberId, memberId)))
  if (other && other.id !== employeeId) throw memberLinked(name)
  return name
}

function translate(error: unknown, staffNumber: string, member: string | null): never {
  if (isUniqueViolation(error)) {
    const constraint = violatedConstraint(error)
    if (constraint === 'employees_staff_number_unique') throw staffNumberTaken(staffNumber)
    if (constraint === 'employees_member_unique') throw memberLinked(member ?? 'That member')
  }
  throw error
}

// Writes a new employee with their hotels and pay (from the start date) and its audit event. The
// import's first load and the Add employee form both come here; neither is a bank change.
export async function insertEmployee(tx: Tx, access: Access, e: NewEmployee): Promise<EmployeeRow> {
  await requireComponents(
    tx,
    access.organizationId,
    e.components.map((c) => c.componentId),
  )
  const member = e.memberId
    ? await requireMemberFree(tx, access.organizationId, e.memberId, null)
    : null
  const [row] = await tx
    .insert(employees)
    .values({
      organizationId: access.organizationId,
      entityId: e.entityId,
      staffNumber: e.staffNumber,
      fullName: e.fullName,
      phone: e.phone,
      email: e.email,
      department: e.department,
      jobTitle: e.jobTitle,
      startDate: e.startDate,
      engagement: e.engagement,
      dailyRate: e.dailyRate,
      // Casuals' engagement terms: no pension or NHF unless HR turns them on (brick 15).
      pensionAndNhf: e.engagement !== 'casual',
      stateOfResidence: e.stateOfResidence,
      ...sealStatutory(e),
      pfa: e.pfa,
      bankName: e.bankName,
      ...sealAccount(e.accountNumber),
      accountName: e.accountName,
      memberId: e.memberId,
      idempotencyKey: e.idempotencyKey,
      importJobId: e.importJobId,
    })
    .returning()
  if (!row) throw employeeNotFound()
  await tx.insert(employeeHotels).values(
    e.hotelIds.map((propertyId) => ({
      organizationId: access.organizationId,
      employeeId: row.id,
      propertyId,
    })),
  )
  if (e.components.length) {
    await tx.insert(employeePay).values(
      e.components.map((c) => ({
        organizationId: access.organizationId,
        employeeId: row.id,
        componentId: c.componentId,
        amount: c.amount,
        effectiveFrom: e.startDate,
        setByName: access.userName,
        importJobId: e.importJobId,
      })),
    )
  }
  await recordAudit(tx, access, {
    action: 'employee.created',
    entityType: 'employee',
    entityId: row.id,
    after: {
      staffNumber: row.staffNumber,
      fullName: row.fullName,
      entityId: row.entityId,
      hotelIds: e.hotelIds,
      department: row.department,
      jobTitle: row.jobTitle,
      startDate: row.startDate,
      engagement: row.engagement,
      bank: bankOf(row),
      taxId: maskedPlain(e.taxId),
      pensionNumber: maskedPlain(e.pensionNumber),
      components: e.components.length,
      memberName: member,
      importJobId: e.importJobId,
    },
  })
  return row
}

export async function createEmployee(
  db: Db,
  access: Access,
  raw: CreateEmployeeInput,
): Promise<EmployeeDetail> {
  requireManage(access)
  const input = createEmployeeSchema.parse(raw)
  const hasPay =
    Boolean(input.dailyRate) ||
    (input.components ?? []).some((c) => c.amount.trim() !== '') ||
    Boolean(input.bankName || input.accountNumber) ||
    Boolean(input.taxId || input.pensionNumber || input.nhfNumber || input.pfa)
  if (hasPay && !can(access, 'employee.pay_view')) throw noPermission(PAY_ONLY)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return replay
  await ensurePayrollSetup(db, access.organizationId)
  const placed = await checkPlacement(db, access, input.entityId, input.propertyIds)
  const dailyRate = parseDailyRate(input.engagement, input.dailyRate)
  const components = input.engagement === 'salaried' ? parseAmounts(input.components ?? []) : []
  try {
    const row = await db.transaction((tx) =>
      insertEmployee(tx, access, {
        staffNumber: input.staffNumber,
        fullName: input.fullName,
        phone: input.phone ?? '',
        email: input.email || null,
        entityId: placed.entity.id,
        hotelIds: placed.hotelIds,
        department: input.department,
        jobTitle: input.jobTitle,
        startDate: input.startDate,
        engagement: input.engagement,
        dailyRate,
        stateOfResidence: input.stateOfResidence || null,
        taxId: input.taxId || null,
        pfa: input.pfa || null,
        pensionNumber: input.pensionNumber || null,
        nhfNumber: input.nhfNumber || null,
        bankName: input.bankName || null,
        accountNumber: input.accountNumber || null,
        accountName: input.accountName || null,
        memberId: input.memberId ?? null,
        components,
        idempotencyKey: input.idempotencyKey,
        importJobId: null,
      }),
    )
    return detailOf(db, access, row)
  } catch (error) {
    // The same form sent twice at once: the second answers with the first's employee.
    if (isUniqueViolation(error) && violatedConstraint(error) === 'employees_idempotency_unique') {
      const first = await byKey(db, access, input.idempotencyKey)
      if (first) return first
    }
    return translate(error, input.staffNumber, null)
  }
}

// A form already sent: answered like Open employee, so a key never shows an employee at a hotel the
// member can't see.
async function byKey(db: Db, access: Access, key: string): Promise<EmployeeDetail | null> {
  const [row] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(eq(employees.organizationId, access.organizationId), eq(employees.idempotencyKey, key)),
    )
  if (!row) return null
  const found = await findEmployee(db, access, row.id)
  return detailOf(db, access, found.row)
}

const PERSONAL = [
  'fullName',
  'phone',
  'email',
  'entityId',
  'department',
  'jobTitle',
  'startDate',
  'stateOfResidence',
] as const
function personalShown(key: (typeof PERSONAL)[number], value: unknown): unknown {
  if (key === 'phone' && typeof value === 'string') return maskPhone(value)
  if (key === 'email' && typeof value === 'string') return maskEmail(value)
  return value
}
const STATUTORY = ['taxId', 'pfa', 'pensionNumber', 'nhfNumber'] as const
type Statutory = (typeof STATUTORY)[number]
const SEALED = {
  taxId: 'taxIdCipher',
  pensionNumber: 'pensionNumberCipher',
  nhfNumber: 'nhfNumberCipher',
} as const

// The whole number on file (opened) and how an audit event shows it.
function statutoryOf(
  row: EmployeeRow,
  key: Statutory,
): { plain: string | null; shown: string | null } {
  if (key === 'pfa') return { plain: row.pfa, shown: row.pfa }
  const cipher = row[SEALED[key]]
  return { plain: open(cipher), shown: maskedCipher(cipher) }
}

export async function updateEmployee(
  db: Db,
  access: Access,
  raw: UpdateEmployeeInput,
): Promise<EmployeeDetail> {
  requireManage(access)
  const input = updateEmployeeSchema.parse(raw)
  const statutory = STATUTORY.filter((key) => input[key] !== undefined)
  if (statutory.length && !can(access, 'employee.pay_view')) throw noPermission(PAY_ONLY)
  const row = await db.transaction(async (tx) => {
    const { row: before, hotelIds } = await lockEmployee(
      tx,
      access,
      input.employeeId,
      input.version,
    )
    if (before.status !== 'active') throw notActive(before.fullName)
    const placed = await checkPlacement(tx, access, input.entityId, input.propertyIds)
    // Only numbers that really changed are sealed again (a fresh cipher each time otherwise).
    const changedStatutory = statutory.filter(
      (key) => statutoryOf(before, key).plain !== (input[key] || null),
    )
    const next = {
      fullName: input.fullName,
      phone: input.phone ?? before.phone,
      email: input.email || null,
      entityId: placed.entity.id,
      department: input.department,
      jobTitle: input.jobTitle,
      startDate: input.startDate,
      stateOfResidence: input.stateOfResidence || null,
      ...Object.fromEntries(
        changedStatutory.map((key) =>
          key === 'pfa' ? ['pfa', input.pfa || null] : [SEALED[key], seal(input[key] || null)],
        ),
      ),
    }
    const [saved] = await tx
      .update(employees)
      .set({ ...next, version: before.version + 1, updatedAt: new Date() })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeNotFound()
    const hotelsChanged = placed.hotelIds.join() !== hotelIds.join()
    if (hotelsChanged) {
      await tx.delete(employeeHotels).where(eq(employeeHotels.employeeId, before.id))
      await tx.insert(employeeHotels).values(
        placed.hotelIds.map((propertyId) => ({
          organizationId: access.organizationId,
          employeeId: before.id,
          propertyId,
        })),
      )
    }
    const changedPersonal = PERSONAL.filter((key) => before[key] !== saved[key])
    const pick = (r: EmployeeRow) => ({
      // Contact details masked, never in full (D54, NDPA 2023).
      ...Object.fromEntries(changedPersonal.map((key) => [key, personalShown(key, r[key])])),
      ...Object.fromEntries(changedStatutory.map((key) => [key, statutoryOf(r, key).shown])),
    })
    await recordAudit(tx, access, {
      action: 'employee.changed',
      entityType: 'employee',
      entityId: before.id,
      before: { ...pick(before), ...(hotelsChanged ? { hotelIds } : {}) },
      after: { ...pick(saved), ...(hotelsChanged ? { hotelIds: placed.hotelIds } : {}) },
    })
    return saved
  })
  return detailOf(db, access, row)
}

export async function markLeft(
  db: Db,
  access: Access,
  raw: z.input<typeof markLeftSchema>,
): Promise<EmployeeDetail> {
  requireManage(access)
  const input = markLeftSchema.parse(raw)
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    if (before.status !== 'active') throw notActive(before.fullName)
    if (input.leftOn < before.startDate) throw leftBeforeStart()
    const [saved] = await tx
      .update(employees)
      .set({
        status: 'left',
        leftOn: input.leftOn,
        leftReason: input.reason,
        version: before.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeNotFound()
    await recordAudit(tx, access, {
      action: 'employee.left',
      entityType: 'employee',
      entityId: before.id,
      reason: input.reason,
      before: { status: 'active' },
      after: { status: 'left', leftOn: input.leftOn, fullName: before.fullName },
    })
    return saved
  })
  return detailOf(db, access, row)
}

export async function archiveEmployee(
  db: Db,
  access: Access,
  input: { employeeId: string; version: number; reason: string },
): Promise<EmployeeDetail> {
  requireManage(access)
  const reason = input.reason.trim()
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    if (before.status !== 'left' || before.archivedAt) throw notLeft(before.fullName)
    const now = new Date()
    const [saved] = await tx
      .update(employees)
      .set({ archivedAt: now, archiveReason: reason, version: before.version + 1, updatedAt: now })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeNotFound()
    await recordAudit(tx, access, {
      action: 'employee.archived',
      entityType: 'employee',
      entityId: before.id,
      reason,
      before: { archived: false },
      after: { archived: true, fullName: before.fullName },
    })
    return saved
  })
  return detailOf(db, access, row)
}

export async function linkMember(
  db: Db,
  access: Access,
  raw: z.input<typeof linkMemberSchema>,
): Promise<EmployeeDetail> {
  requireManage(access)
  const input = linkMemberSchema.parse(raw)
  let name: string | null = null
  try {
    const row = await db.transaction(async (tx) => {
      const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
      if (before.status !== 'active') throw notActive(before.fullName)
      name = input.memberId
        ? await requireMemberFree(tx, access.organizationId, input.memberId, before.id)
        : null
      const previous = before.memberId
        ? await memberName(tx, access.organizationId, before.memberId).catch(() => null)
        : null
      const [saved] = await tx
        .update(employees)
        .set({ memberId: input.memberId, version: before.version + 1, updatedAt: new Date() })
        .where(eq(employees.id, before.id))
        .returning()
      if (!saved) throw employeeNotFound()
      await recordAudit(tx, access, {
        action: 'employee.member_linked',
        entityType: 'employee',
        entityId: before.id,
        before: { memberId: before.memberId, memberName: previous },
        after: { memberId: input.memberId, memberName: name },
      })
      return saved
    })
    return detailOf(db, access, row)
  } catch (error) {
    return translate(error, '', name)
  }
}
