// Pay, bank and year to date (spec: "Pay components", "Year to date", "Leakage exceptions"): only
// with `employee.manage` and `employee.pay_view`, on an active employee, the row locked first. A pay
// change writes a dated row per component whose amount differs from what is in force on that date
// (kept, never edited); the audit names the components and date, not the amounts. A bank change
// needs a reason and is always the company exception `employee_bank_changed` (no hotel; the owner's
// report's company section): only the bank and last 4 digits, before and after.
import {
  type ChangeBankInput,
  type ChangePayInput,
  calendarDateIn,
  changeBankSchema,
  changePaySchema,
  DEFAULT_TIME_ZONE,
  EMPLOYEE_REASON_MIN,
  type EmployeeDetail,
  type SetShareTermsInput,
  type SetYtdInput,
  setShareTermsSchema,
  setYtdSchema,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { employeePay, employees, employeeYtd, payComponents } from '../db/schema/employees.ts'
import { entities } from '../db/schema/tenancy.ts'
import type { Access } from '../tenancy/access.ts'
import { type Db, type EmployeeRow, lockEmployee, requirePay, type Tx } from './context.ts'
import {
  backdatedReason,
  bankUnchanged,
  employeeChanged,
  employeeNotFound,
  notActive,
  payBeforeStart,
} from './errors.ts'
import { open, sealAccount } from './sealed.ts'
import { detailOf, payInForce } from './view.ts'
import { bankOf, parseAmounts, parseDailyRate, requireComponents } from './write.ts'

export async function writeBankChange(
  tx: Tx,
  access: Access,
  before: EmployeeRow,
  input: { bankName: string; accountNumber: string; accountName: string; reason: string },
  options: { at?: Date } = {},
): Promise<EmployeeRow> {
  if (
    before.bankName?.toLowerCase() === input.bankName.toLowerCase() &&
    open(before.accountNumberCipher) === input.accountNumber &&
    before.accountName === input.accountName
  ) {
    throw bankUnchanged()
  }
  const [saved] = await tx
    .update(employees)
    .set({
      bankName: input.bankName,
      ...sealAccount(input.accountNumber),
      accountName: input.accountName,
      version: before.version + 1,
      updatedAt: options.at ?? new Date(),
    })
    .where(eq(employees.id, before.id))
    .returning()
  if (!saved) throw employeeNotFound()
  const [company] = await tx
    .select({ name: entities.name })
    .from(entities)
    .where(eq(entities.id, before.entityId))
  const after = bankOf(saved)
  await recordAudit(tx, access, {
    action: 'employee.bank_changed',
    entityType: 'employee',
    entityId: before.id,
    reason: input.reason,
    before: { bank: bankOf(before) },
    after: {
      exception: 'employee_bank_changed',
      // The company section of the owner's report reads `entityId` (plan ⚑ 3).
      entityId: before.entityId,
      companyName: company?.name ?? null,
      employeeName: before.fullName,
      staffNumber: before.staffNumber,
      bankName: after?.bankName ?? null,
      last4: after?.last4 ?? null,
      bank: after,
    },
    ...(options.at ? { at: options.at } : {}),
  })
  return saved
}

export async function changeBank(
  db: Db,
  access: Access,
  raw: ChangeBankInput,
): Promise<EmployeeDetail> {
  requirePay(access)
  const input = changeBankSchema.parse(raw)
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    if (before.status !== 'active') throw notActive(before.fullName)
    return writeBankChange(tx, access, before, input)
  })
  return detailOf(db, access, row)
}

export async function changePay(
  db: Db,
  access: Access,
  raw: ChangePayInput,
): Promise<EmployeeDetail> {
  requirePay(access)
  const input = changePaySchema.parse(raw)
  // Pay already paid out is changed only on purpose: a date before today needs a reason, kept on
  // the audit event. Lagos calendar date: pay is by the calendar month, not a hotel's business date.
  const reason = input.reason?.trim() ?? ''
  const backdated = input.effectiveFrom < calendarDateIn(DEFAULT_TIME_ZONE)
  if (backdated && reason.length < EMPLOYEE_REASON_MIN) throw backdatedReason()
  const dailyRate = parseDailyRate(input.engagement, input.dailyRate)
  // A casual is paid by the day: every component stops from the date.
  const wanted = input.engagement === 'salaried' ? parseAmounts(input.components) : []
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    if (before.status !== 'active') throw notActive(before.fullName)
    if (input.effectiveFrom < before.startDate) throw payBeforeStart()
    await requireComponents(
      tx,
      access.organizationId,
      input.components.map((c) => c.componentId),
    )
    const current = await payInForce(tx, before.id, input.effectiveFrom)
    const now = new Map(current.map((c) => [c.componentId, c.amount]))
    const next = new Map(wanted.map((c) => [c.componentId, c.amount]))
    const ids = [...new Set([...now.keys(), ...next.keys()])]
    const changes = ids.filter((id) => (now.get(id) ?? null) !== (next.get(id) ?? null))
    if (changes.length) {
      await tx.insert(employeePay).values(
        changes.map((componentId) => ({
          organizationId: access.organizationId,
          employeeId: before.id,
          componentId,
          amount: next.get(componentId) ?? null,
          effectiveFrom: input.effectiveFrom,
          setByName: access.userName,
        })),
      )
    }
    const [saved] = await tx
      .update(employees)
      .set({
        engagement: input.engagement,
        dailyRate,
        version: before.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeNotFound()
    const names = changes.length
      ? await tx
          .select({ id: payComponents.id, name: payComponents.name })
          .from(payComponents)
          .where(inArray(payComponents.id, changes))
      : []
    await recordAudit(tx, access, {
      action: 'employee.pay_changed',
      entityType: 'employee',
      entityId: before.id,
      ...(reason ? { reason } : {}),
      before: { engagement: before.engagement },
      after: {
        engagement: saved.engagement,
        effectiveFrom: input.effectiveFrom,
        componentsChanged: names.map((n) => n.name).sort(),
        dailyRateChanged: before.dailyRate !== saved.dailyRate,
        backdated,
      },
    })
    return saved
  })
  return detailOf(db, access, row)
}

// Who shares the service charge and with how many points, and whether pension and NHF apply (brick
// 15). Read by the next payroll run worked out; an approved run keeps what it was worked from.
export async function setShareTerms(
  db: Db,
  access: Access,
  raw: SetShareTermsInput,
): Promise<EmployeeDetail> {
  requirePay(access)
  const input = setShareTermsSchema.parse(raw)
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    const [saved] = await tx
      .update(employees)
      .set({
        serviceChargeEligible: input.serviceChargeEligible,
        serviceChargePoints: input.serviceChargePoints,
        pensionAndNhf: input.pensionAndNhf,
        version: before.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeNotFound()
    await recordAudit(tx, access, {
      action: 'employee.share_terms_changed',
      entityType: 'employee',
      entityId: before.id,
      before: {
        serviceChargeEligible: before.serviceChargeEligible,
        serviceChargePoints: before.serviceChargePoints,
        pensionAndNhf: before.pensionAndNhf,
      },
      after: {
        serviceChargeEligible: saved.serviceChargeEligible,
        serviceChargePoints: saved.serviceChargePoints,
        pensionAndNhf: saved.pensionAndNhf,
      },
    })
    return saved
  })
  return detailOf(db, access, row)
}

export async function setYtd(db: Db, access: Access, raw: SetYtdInput): Promise<EmployeeDetail> {
  requirePay(access)
  const input = setYtdSchema.parse(raw)
  const row = await db.transaction(async (tx) => {
    const { row: before } = await lockEmployee(tx, access, input.employeeId, input.version)
    if (before.status !== 'active') throw notActive(before.fullName)
    await writeYtd(tx, access, before, { ...input, importJobId: null })
    // The figures sit beside the employee: their version moves so a second screen's save is refused.
    const [saved] = await tx
      .update(employees)
      .set({ version: before.version + 1, updatedAt: new Date() })
      .where(eq(employees.id, before.id))
      .returning()
    if (!saved) throw employeeChanged()
    return saved
  })
  return detailOf(db, access, row)
}

export async function writeYtd(
  tx: Tx,
  access: Access,
  employee: EmployeeRow,
  y: {
    taxYear: number
    gross: string
    paye: string
    pension: string
    months: number
    importJobId: string | null
  },
): Promise<void> {
  const [had] = await tx
    .select({ months: employeeYtd.months })
    .from(employeeYtd)
    .where(and(eq(employeeYtd.employeeId, employee.id), eq(employeeYtd.taxYear, y.taxYear)))
  await tx
    .insert(employeeYtd)
    .values({
      organizationId: access.organizationId,
      employeeId: employee.id,
      taxYear: y.taxYear,
      gross: y.gross,
      paye: y.paye,
      pension: y.pension,
      months: y.months,
      setByName: access.userName,
      importJobId: y.importJobId,
    })
    .onConflictDoUpdate({
      target: [employeeYtd.employeeId, employeeYtd.taxYear],
      set: {
        gross: y.gross,
        paye: y.paye,
        pension: y.pension,
        months: y.months,
        setByName: access.userName,
        updatedAt: new Date(),
      },
    })
  // Which year and how many months: the figures stay with pay readers on the profile.
  await recordAudit(tx, access, {
    action: 'employee.ytd_set',
    entityType: 'employee',
    entityId: employee.id,
    before: had ? { taxYear: y.taxYear, months: had.months } : null,
    after: { taxYear: y.taxYear, months: y.months, importJobId: y.importJobId },
  })
}
