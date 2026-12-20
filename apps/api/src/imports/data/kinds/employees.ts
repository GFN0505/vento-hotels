// Employees (spec: stage-5-employees "Import"): a company's staff at go-live, each row one employee
// with their pay (Basic, Housing, Transport a month, or a daily rate for casuals), bank, pension and
// tax details, and this year's pay and tax so far. The company is the import hotel's unless the row
// names another of the group; its hotels must be that company's and within the importer's access
// (empty is the import's hotel), checked again when the row is written. A staff number already in
// the group is "already in Vento", naming the employee only when they work at one of the importer's
// hotels. Written through the same insert as Add employee (employees/write.ts): the first load is no
// bank change, and its numbers are sealed there.
// Undo (undo-records.ts) removes an employee nobody has changed since, with their pay and year to
// date; one changed or linked since is kept.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  ENGAGEMENTS,
  type Engagement,
  formatMoney,
  LEDGER_DEPARTMENT_LABELS,
  LEDGER_DEPARTMENTS,
  type LedgerDepartment,
  maskTail,
  NIGERIAN_STATES,
  staffNumberSchema,
  updateEmployeeSchema,
  ytdAmountSchema,
} from '@vento/shared'
import { and, eq, gt, isNull, type SQL, sql } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import {
  employeeHotels,
  employeePay,
  employees,
  employeeYtd,
  payComponents,
} from '../../../db/schema/employees.ts'
import { leaveBroughtIn } from '../../../db/schema/leave.ts'
import { entities, properties } from '../../../db/schema/tenancy.ts'
import { checkPlacement } from '../../../employees/context.ts'
import { writeYtd } from '../../../employees/pay.ts'
import { insertEmployee } from '../../../employees/write.ts'
import type { Access } from '../../../tenancy/access.ts'
import { dateCell, headerOf, moneyCell, type Problem, wholeNumber } from '../cells.ts'
import { checked, type Kind, plural, type Tx } from './types.ts'

type Ytd = { gross: string; paye: string; pension: string; months: number; taxYear: number }
// Brick 16: days of leave already taken this year, the opening balances.
type LeaveTaken = { annual: number; sick: number; year: number }

export type EmployeeImportRow = {
  staffNumber: string
  fullName: string
  phone: string
  email: string | null
  entityId: string
  hotelIds: string[]
  hotelNames: string[]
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
  components: { componentId: string; name: string; amount: string }[]
  ytd: Ytd | null
  leaveTaken?: LeaveTaken | null
}

const h = (key: string) => headerOf('employees', key)

// Whether an employee works at one of the member's hotels: only then does a taken staff number say
// whose it is. Written with table names: Drizzle leaves columns in a single-table select unqualified,
// which inside the subquery would read employee_hotels.id.
function seenBy(access: Access): SQL<boolean> {
  if (access.allProperties) return sql<boolean>`true`
  if (access.propertyIds.length === 0) return sql<boolean>`false`
  const ids = sql.join(
    access.propertyIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return sql<boolean>`exists (select 1 from employee_hotels eh
    where eh.employee_id = employees.id and eh.property_id in (${ids}))`
}

function takenMessage(staffNumber: string, existing: { fullName: string; seen: boolean }): string {
  return existing.seen
    ? `Already in Vento: ${staffNumber} ${existing.fullName}`
    : `Staff number ${staffNumber} is taken.`
}
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '')
const field = updateEmployeeSchema.shape

const DEPARTMENT_WORDS = new Map<string, LedgerDepartment>([
  ...LEDGER_DEPARTMENTS.map((d) => [squash(d), d] as const),
  ...LEDGER_DEPARTMENTS.map((d) => [squash(LEDGER_DEPARTMENT_LABELS[d]), d] as const),
  ['admin', 'admin'],
  ['frontoffice', 'rooms'],
  ['housekeeping', 'rooms'],
  ['kitchen', 'food'],
  ['bar', 'beverage'],
  ['engineering', 'maintenance'],
  ['security', 'admin'],
  ['finance', 'admin'],
  ['sales', 'sales_marketing'],
])
const STATE_WORDS = new Map(NIGERIAN_STATES.map((s) => [squash(s), s] as const))
const PAY_COLUMNS = [
  ['basic', 'Basic'],
  ['housing', 'Housing'],
  ['transport', 'Transport'],
] as const

// One of the row's text fields through the screen's own schema; '' stays empty.
function fieldOf<K extends 'taxId' | 'pfa' | 'pensionNumber' | 'nhfNumber' | 'email'>(
  key: K,
  column: string,
  value: string,
  errors: Problem[],
): string | null {
  if (!value) return null
  const parsed = field[key].safeParse(value)
  if (!parsed.success) {
    errors.push({ field: h(column), message: parsed.error.issues[0]?.message ?? 'Not valid' })
    return null
  }
  return (parsed.data as string | undefined) || null
}

async function lookups(db: Pick<Tx, 'select'>, access: Access) {
  const [companies, hotels, numbers, components] = await Promise.all([
    db
      .select({ id: entities.id, name: entities.name })
      .from(entities)
      .where(eq(entities.organizationId, access.organizationId)),
    db
      .select({ id: properties.id, name: properties.name, entityId: properties.entityId })
      .from(properties)
      .where(
        and(eq(properties.organizationId, access.organizationId), isNull(properties.archivedAt)),
      ),
    db
      .select({
        staffNumber: employees.staffNumber,
        fullName: employees.fullName,
        seen: seenBy(access),
      })
      .from(employees)
      .where(eq(employees.organizationId, access.organizationId)),
    db
      .select({ id: payComponents.id, name: payComponents.name })
      .from(payComponents)
      .where(eq(payComponents.organizationId, access.organizationId)),
  ])
  return {
    company: new Map(companies.map((c) => [c.name.toLowerCase(), c])),
    companyById: new Map(companies.map((c) => [c.id, c])),
    hotel: new Map(hotels.map((p) => [p.name.toLowerCase(), p])),
    taken: new Map(numbers.map((n) => [n.staffNumber.toUpperCase(), n])),
    component: new Map(components.map((c) => [c.name.toLowerCase(), c])),
  }
}

const worksAt = (access: Access, id: string) =>
  access.allProperties || access.propertyIds.includes(id)

function ytdOf(c: Record<string, string>, errors: Problem[]): Ytd | null {
  const given = ['ytdGross', 'ytdPaye', 'ytdPension', 'ytdMonths'].some((k) => c[k])
  if (!given) return null
  const amounts = (['ytdGross', 'ytdPaye', 'ytdPension'] as const).map((k) => {
    const parsed = ytdAmountSchema.safeParse(c[k] ?? '')
    if (!parsed.success) errors.push({ field: h(k), message: 'Enter an amount like 96,000.00' })
    return parsed.success ? parsed.data : '0.00'
  })
  const months = wholeNumber(c.ytdMonths ?? '', -1, 0, 12)
  if (!months.ok || months.value < 0) {
    errors.push({ field: h('ytdMonths'), message: 'Enter the months the figures cover, 0 to 12' })
  }
  const year = Number(calendarDateIn(DEFAULT_TIME_ZONE).slice(0, 4))
  return {
    gross: amounts[0] ?? '0.00',
    paye: amounts[1] ?? '0.00',
    pension: amounts[2] ?? '0.00',
    months: months.ok ? months.value : 0,
    taxYear: year,
  }
}

function leaveTakenOf(
  c: Record<string, string>,
  casual: boolean,
  errors: Problem[],
  year: number,
): LeaveTaken | null {
  const keys = ['annualLeaveTaken', 'sickLeaveTaken'] as const
  if (!keys.some((k) => c[k]?.trim())) return null
  if (casual) {
    errors.push({
      field: h('annualLeaveTaken'),
      message: 'Casual staff have no leave: leave it empty',
    })
    return null
  }
  const [annual, sick] = keys.map((k) => {
    const days = wholeNumber(c[k] ?? '', 0, 0, 365)
    if (!days.ok) errors.push({ field: h(k), message: 'Enter whole days, 0 to 365' })
    return days.ok ? days.value : 0
  })
  return {
    annual: annual ?? 0,
    sick: sick ?? 0,
    year,
  }
}

export const employeesKind: Kind<EmployeeImportRow> = {
  async check({ db, access, hotel }, rows) {
    const look = await lookups(db, access)
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const staff = staffNumberSchema.safeParse(c.staffNumber ?? '')
      if (!staff.success) {
        errors.push({ field: h('staffNumber'), message: staff.error.issues[0]?.message ?? '' })
      }
      const fullName = field.fullName.safeParse(c.fullName ?? '')
      if (!fullName.success) {
        errors.push({ field: h('fullName'), message: fullName.error.issues[0]?.message ?? '' })
      }
      const phone = field.phone.safeParse(c.phone ?? '')
      if (!phone.success) {
        errors.push({ field: h('phone'), message: phone.error.issues[0]?.message ?? '' })
      }
      const email = fieldOf('email', 'email', c.email ?? '', errors)
      const company = c.company
        ? look.company.get(c.company.toLowerCase())
        : look.companyById.get(hotel.entityId)
      if (!company) {
        errors.push({ field: h('company'), message: 'Enter the name of one of your companies' })
      }
      const names = (c.hotels ?? '')
        .split(';')
        .map((n) => n.trim())
        .filter(Boolean)
      const placed = names.length
        ? names.map((n) => look.hotel.get(n.toLowerCase()))
        : [look.hotel.get(hotel.name.toLowerCase())]
      if (
        company &&
        placed.some((p) => !p || p.entityId !== company.id || !worksAt(access, p.id))
      ) {
        errors.push({ field: h('hotels'), message: `Pick hotels of ${company.name}.` })
      }
      const department = DEPARTMENT_WORDS.get(squash(c.department ?? ''))
      if (!department) {
        errors.push({ field: h('department'), message: 'Enter a department, like Rooms or Food' })
      }
      const jobTitle = field.jobTitle.safeParse(c.jobTitle ?? '')
      if (!jobTitle.success) {
        errors.push({ field: h('jobTitle'), message: jobTitle.error.issues[0]?.message ?? '' })
      }
      const startDate = dateCell(c.startDate ?? '')
      if (!startDate) {
        errors.push({ field: h('startDate'), message: 'Enter a date like 10/10/2025' })
      }
      const engagement = ENGAGEMENTS.find((e) => e === (c.engagement ?? '').trim().toLowerCase())
      if (!engagement) {
        errors.push({ field: h('engagement'), message: 'Enter Salaried or Casual' })
      }
      let dailyRate: string | null = null
      if (engagement === 'casual') {
        const rate = moneyCell(c.dailyRate ?? '')
        if (!rate.ok || !rate.value) {
          errors.push({
            field: h('dailyRate'),
            message: rate.ok ? 'Enter the daily rate' : rate.message,
          })
        } else dailyRate = rate.value
      }
      const components: EmployeeImportRow['components'] = []
      for (const [key, name] of PAY_COLUMNS) {
        if (!c[key]) continue
        if (engagement === 'casual') {
          errors.push({
            field: h(key),
            message: 'Casual staff are paid by the day: leave it empty',
          })
          continue
        }
        const amount = moneyCell(c[key] ?? '')
        const component = look.component.get(name.toLowerCase())
        if (!amount.ok) errors.push({ field: h(key), message: amount.message })
        else if (!component) {
          errors.push({
            field: h(key),
            message: `Add the pay component ${name} on Settings › Payroll`,
          })
        } else if (amount.value) {
          components.push({ componentId: component.id, name: component.name, amount: amount.value })
        }
      }
      const state = c.state ? (STATE_WORDS.get(squash(c.state)) ?? null) : null
      if (c.state && !state) errors.push({ field: h('state'), message: 'Enter a Nigerian state' })
      const taxId = fieldOf('taxId', 'taxId', c.taxId ?? '', errors)
      const pfa = fieldOf('pfa', 'pfa', c.pfa ?? '', errors)
      const pensionNumber = fieldOf('pensionNumber', 'pensionNumber', c.pensionNumber ?? '', errors)
      const nhfNumber = fieldOf('nhfNumber', 'nhfNumber', c.nhfNumber ?? '', errors)
      const accountNumber = (c.accountNumber ?? '').replace(/[\s-]/g, '')
      const anyBank = Boolean(c.bankName || accountNumber || c.accountName)
      if (anyBank && !(c.bankName && accountNumber && c.accountName)) {
        errors.push({
          field: h('bankName'),
          message: 'Give the bank, account number and name together',
        })
      }
      if (accountNumber && !/^\d{10}$/.test(accountNumber)) {
        errors.push({ field: h('accountNumber'), message: 'Account numbers are 10 digits.' })
      }
      const ytd = ytdOf(c, errors)
      const leaveTaken = leaveTakenOf(
        c,
        engagement === 'casual',
        errors,
        // The import hotel's business year: leave taken "this year" as the hotel counts it.
        Number(hotel.businessDate.slice(0, 4)),
      )
      const key = staff.success ? staff.data : ''
      const twin = key ? seen.get(key) : undefined
      if (twin)
        errors.push({ field: h('staffNumber'), message: `Same staff number as row ${twin}` })
      else if (key) seen.set(key, row.rowNumber)
      if (
        errors.length ||
        !staff.success ||
        !fullName.success ||
        !phone.success ||
        !company ||
        !department ||
        !jobTitle.success ||
        !startDate ||
        !engagement
      ) {
        return checked(row, errors, null)
      }
      const hotels = placed.filter((p): p is NonNullable<typeof p> => Boolean(p))
      const normalized: EmployeeImportRow = {
        staffNumber: staff.data,
        fullName: fullName.data,
        phone: phone.data ?? '',
        email,
        entityId: company.id,
        hotelIds: hotels.map((p) => p.id).sort(),
        hotelNames: hotels.map((p) => p.name),
        department,
        jobTitle: jobTitle.data,
        startDate,
        engagement,
        dailyRate,
        stateOfResidence: state,
        taxId,
        pfa,
        pensionNumber,
        nhfNumber,
        bankName: anyBank ? (c.bankName ?? null) : null,
        accountNumber: anyBank ? accountNumber : null,
        accountName: anyBank ? (c.accountName ?? null) : null,
        components,
        ytd,
        leaveTaken,
      }
      const existing = look.taken.get(staff.data)
      return checked(row, [], normalized, existing ? takenMessage(staff.data, existing) : undefined)
    })
  },

  async apply({ tx, access, jobId }, row) {
    const [found] = await tx
      .select({ fullName: employees.fullName, seen: seenBy(access) })
      .from(employees)
      .where(
        and(
          eq(employees.organizationId, access.organizationId),
          sql`upper(${employees.staffNumber}) = ${row.staffNumber}`,
        ),
      )
    // Added since the preview (or the same file applied again): skipped, never the batch failed.
    if (found) return { duplicate: takenMessage(row.staffNumber, found) }
    // The company or a hotel may have been archived, or the importer's hotels narrowed, since the
    // preview: its error becomes the row's conflict (apply.ts), the rest of the batch goes on.
    const placed = await checkPlacement(tx, access, row.entityId, row.hotelIds)
    const made = await insertEmployee(tx, access, {
      ...row,
      entityId: placed.entity.id,
      hotelIds: placed.hotelIds,
      memberId: null,
      components: row.components.map(({ componentId, amount }) => ({ componentId, amount })),
      idempotencyKey: null,
      importJobId: jobId,
    })
    if (row.ytd) await writeYtd(tx, access, made, { ...row.ytd, importJobId: jobId })
    if (row.leaveTaken) await bringInLeave(tx, access, made, row.leaveTaken, jobId)
    return { created: [{ kind: 'employee', id: made.id, version: made.version }] }
  },

  previewHeaders: ['Staff number', 'Name', 'Job', 'Hotels', 'Pay', 'Bank'],
  previewCells: (row) => [
    row.staffNumber,
    row.fullName,
    row.jobTitle,
    row.hotelNames.join(', '),
    row.dailyRate
      ? `${naira(row.dailyRate)} a day`
      : row.components.map((c) => `${c.name} ${naira(c.amount)}`).join(' · ') || 'None',
    row.bankName && row.accountNumber
      ? `${row.bankName} ${maskTail(row.accountNumber)}`
      : 'Missing bank details',
  ],
  summary(list) {
    return [
      { label: 'Rows', value: plural(list.length, 'employee', 'employees') },
      {
        label: 'Casual',
        value: plural(list.filter((r) => r.dailyRate).length, 'person', 'people'),
      },
      {
        label: 'Missing bank details',
        value: plural(list.filter((r) => !r.bankName).length, 'person', 'people'),
      },
      {
        label: 'With year to date',
        value: plural(list.filter((r) => r.ytd).length, 'person', 'people'),
      },
      {
        label: 'With leave taken',
        value: plural(list.filter((r) => r.leaveTaken).length, 'person', 'people'),
      },
    ]
  },
}

// The opening leave balances: days taken this year before Vento, per type (brick 16).
async function bringInLeave(
  tx: Tx,
  access: Access,
  employee: { id: string; fullName: string },
  taken: LeaveTaken,
  jobId: string,
): Promise<void> {
  const rows = (['annual', 'sick'] as const)
    .filter((type) => taken[type] > 0)
    .map((type) => ({
      organizationId: access.organizationId,
      employeeId: employee.id,
      year: taken.year,
      type,
      daysTaken: taken[type],
      importJobId: jobId,
    }))
  if (rows.length === 0) return
  await tx.insert(leaveBroughtIn).values(rows)
  await recordAudit(tx, access, {
    action: 'leave.brought_in',
    entityType: 'employee',
    entityId: employee.id,
    after: {
      employeeName: employee.fullName,
      year: taken.year,
      annual: taken.annual,
      sick: taken.sick,
      importJobId: jobId,
    },
  })
}

// --- Undo ---------------------------------------------------------------------------------------------

type UndoAt = { tx: Tx; access: Access; appliedAt: Date }

export async function assessEmployeeRow(
  c: UndoAt,
  record: { id: string; version?: number },
): Promise<{ keep: string | null }> {
  const [row] = await c.tx.select().from(employees).where(eq(employees.id, record.id)).for('update')
  if (!row) return { keep: null }
  if (row.version !== (record.version ?? 1) || row.memberId) {
    return { keep: `${row.fullName} was changed since` }
  }
  const [later] = await c.tx
    .select({ id: employeeYtd.id })
    .from(employeeYtd)
    .where(and(eq(employeeYtd.employeeId, row.id), gt(employeeYtd.updatedAt, c.appliedAt)))
    .limit(1)
  if (later) return { keep: `${row.fullName} was changed since` }
  // History that points at them keeps the row (its foreign keys would refuse the delete anyway).
  const history = await c.tx.execute<{ what: string }>(sql`
    select 'has leave' as what where exists (select 1 from leave_requests where employee_id = ${row.id})
    union all select 'is on a payroll run' where exists (
      select 1 from payroll_run_lines where employee_id = ${row.id}
      union all select 1 from payroll_run_adjustments where employee_id = ${row.id}
      union all select 1 from payroll_run_days where employee_id = ${row.id})
    union all select 'is on a roster or clocked in' where exists (
      select 1 from roster_shifts where employee_id = ${row.id}
      union all select 1 from clock_events where employee_id = ${row.id}
      union all select 1 from attendance_corrections where employee_id = ${row.id}
      union all select 1 from clock_pins where employee_id = ${row.id})
    limit 1`)
  const what = history.rows[0]?.what
  if (what) return { keep: `${row.fullName} ${what}` }
  return { keep: null }
}

// Removed for good with their hotels, pay, year to date and leave brought in; anyone with leave,
// payroll or roster history was kept by assessEmployeeRow.
export async function removeEmployeeRow(
  c: UndoAt,
  record: { id: string },
  reason: string,
): Promise<string | null> {
  const [row] = await c.tx.select().from(employees).where(eq(employees.id, record.id))
  if (!row) return null
  await c.tx.delete(employeeYtd).where(eq(employeeYtd.employeeId, row.id))
  await c.tx.delete(leaveBroughtIn).where(eq(leaveBroughtIn.employeeId, row.id))
  await c.tx.delete(employeePay).where(eq(employeePay.employeeId, row.id))
  await c.tx.delete(employeeHotels).where(eq(employeeHotels.employeeId, row.id))
  await c.tx.delete(employees).where(eq(employees.id, row.id))
  await recordAudit(c.tx, c.access, {
    action: 'employee.removed',
    entityType: 'employee',
    entityId: row.id,
    reason,
    before: { staffNumber: row.staffNumber, fullName: row.fullName, importJobId: row.importJobId },
  })
  return null
}
