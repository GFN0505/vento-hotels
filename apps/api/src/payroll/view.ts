// Reading runs (spec: "User flow" 1–2, "Review"): the Payroll list (runs by month for the companies
// the member reaches whole, the hotel switch picking one company) and a run's review: totals beside
// the company's previous run, what changed since it (the ghost-worker check), one line per employee
// with each deduction and the rule behind it, one-off lines, and what the member may do next.
import {
  dec,
  formatMoney,
  formatRateDate,
  type ListPayrollRunsInput,
  listPayrollRunsSchema,
  monthLabel,
  PAYROLL_RUN_STATUS_LABELS,
  type PayrollChanges,
  type PayrollDeduction,
  type PayrollLine,
  type PayrollRunDetail,
  type PayrollRunList,
  type PayrollTotals,
  poolWords,
  prepareWords,
  prorationWords,
  toAmount,
} from '@vento/shared'
import { and, asc, count, desc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm'
import { approvals } from '../db/schema/approvals.ts'
import { employees } from '../db/schema/employees.ts'
import { ledgerJournals } from '../db/schema/ledger.ts'
import {
  payrollRunAdjustments,
  payrollRunLines,
  payrollRunPools,
  payrollRuns,
  payslipEmails,
} from '../db/schema/payroll.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Company, companyById, worksAtEvery } from '../ledger/context.ts'
import { shortAccount } from '../matching/pool.ts'
import { type Access, can } from '../tenancy/access.ts'
import { attendanceWarning } from './attendance-check.ts'
import { findRun, monthBounds, type Reader, type RunRow, requireRead } from './context.ts'
import { companyNotFound } from './errors.ts'
import { currentMonth } from './prepare.ts'
import { ruleBook, toVerifyWords } from './rules.ts'
import { usesAttendance } from './service-charge.ts'
import { slipStatus } from './slips.ts'
import { inMonth, rulesUsed } from './work.ts'

type LineRow = typeof payrollRunLines.$inferSelect

export function totalsView(run: Pick<RunRow, keyof PayrollTotals & keyof RunRow>): PayrollTotals {
  return {
    headcount: run.headcount,
    gross: run.gross,
    additions: run.additions,
    paye: run.paye,
    pension: run.pension,
    nhf: run.nhf,
    otherDeductions: run.otherDeductions,
    net: run.net,
    pensionEmployer: run.pensionEmployer,
    nsitf: run.nsitf,
    itf: run.itf,
    employerCosts: toAmount(dec(run.pensionEmployer).plus(run.nsitf).plus(run.itf)),
    serviceChargeShare: run.serviceChargeShare,
  }
}

// The companies the member reaches whole, by name.
export async function readableCompanies(db: Reader, access: Access): Promise<Company[]> {
  const rows = await db
    .select({ id: entities.id })
    .from(entities)
    .where(eq(entities.organizationId, access.organizationId))
    .orderBy(asc(entities.name))
  const out: Company[] = []
  for (const r of rows) {
    const company = await companyById(db, access.organizationId, r.id)
    if (company && worksAtEvery(access, company)) out.push(company)
  }
  return out
}

export async function listRuns(
  db: Reader,
  access: Access,
  raw: ListPayrollRunsInput,
): Promise<PayrollRunList> {
  requireRead(access)
  const input = listPayrollRunsSchema.parse(raw)
  const companies = await readableCompanies(db, access)
  let shown = companies
  if (input.propertyId) {
    const [hotel] = await db
      .select({ entityId: properties.entityId })
      .from(properties)
      .where(
        and(
          eq(properties.id, input.propertyId),
          eq(properties.organizationId, access.organizationId),
        ),
      )
    shown = companies.filter((c) => c.id === hotel?.entityId)
    if (!hotel || shown.length === 0) throw companyNotFound()
  }
  const ids = shown.map((c) => c.id)
  const where = and(
    eq(payrollRuns.organizationId, access.organizationId),
    ids.length ? inArray(payrollRuns.entityId, ids) : sql`false`,
    ne(payrollRuns.status, 'discarded'),
  )
  const [total] = await db.select({ n: count() }).from(payrollRuns).where(where)
  const rows = await db
    .select()
    .from(payrollRuns)
    .where(where)
    .orderBy(desc(payrollRuns.month), asc(payrollRuns.entityId))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  const name = new Map(companies.map((c) => [c.id, c.name]))
  const canPrepare = can(access, 'payroll.prepare')
  return {
    items: rows.map((r) => ({
      id: r.id,
      entityId: r.entityId,
      companyName: name.get(r.entityId) ?? '',
      month: r.month,
      monthLabel: monthLabel(r.month),
      status: r.status,
      statusLabel: PAYROLL_RUN_STATUS_LABELS[r.status],
      headcount: r.headcount,
      net: r.net,
      preparedByName: r.preparedByName,
      approvedByName: r.status === 'approved' || r.status === 'paid' ? r.approverName : null,
      selfApproved: r.selfApproved,
      paidOn: r.paidOn,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    next: canPrepare ? await nextOf(db, access, shown) : null,
    can: { prepare: canPrepare },
  }
}

// The month after the company's latest run, never after this month.
// The one company to prepare next: the hotel switch's, or under All hotels the only company with
// salaried staff (several such companies: pick a hotel first).
async function nextOf(
  db: Reader,
  access: Access,
  shown: Company[],
): Promise<PayrollRunList['next']> {
  if (shown.length === 1 && shown[0]) return nextFor(db, access, shown[0])
  if (shown.length === 0) return null
  const staffed = await db
    .select({ entityId: employees.entityId })
    .from(employees)
    .where(
      and(
        eq(employees.organizationId, access.organizationId),
        inArray(
          employees.entityId,
          shown.map((c) => c.id),
        ),
        eq(employees.engagement, 'salaried'),
        isNull(employees.archivedAt),
      ),
    )
    .groupBy(employees.entityId)
  const only = staffed.length === 1 ? shown.find((c) => c.id === staffed[0]?.entityId) : undefined
  return only ? nextFor(db, access, only) : null
}

async function nextFor(
  db: Reader,
  access: Access,
  company: Company,
): Promise<PayrollRunList['next']> {
  const [latest] = await db
    .select({ month: payrollRuns.month })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.organizationId, access.organizationId),
        eq(payrollRuns.entityId, company.id),
        ne(payrollRuns.status, 'discarded'),
      ),
    )
    .orderBy(desc(payrollRuns.month))
    .limit(1)
  const now = currentMonth()
  let month = now
  if (latest) {
    const [y, m] = latest.month.split('-').map(Number) as [number, number]
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  if (month > now) return null
  return { entityId: company.id, companyName: company.name, month, words: prepareWords(month) }
}

const bankWords = (l: Pick<LineRow, 'bankName' | 'accountLast4'>) =>
  l.bankName && l.accountLast4 ? shortAccount(l.bankName, l.accountLast4) : null
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

function changesOf(
  run: RunRow,
  lines: LineRow[],
  previous: { month: string; lines: LineRow[] } | null,
  left: Map<string, string | null>,
): PayrollChanges {
  const missingBank = lines
    .filter((l) => !bankWords(l))
    .map((l) => ({ employeeId: l.employeeId, name: l.fullName, words: 'Missing bank details' }))
  const { first } = monthBounds(run.month)
  const leftInMonth = lines
    .filter((l) => {
      const on = left.get(l.employeeId)
      return on !== undefined && on !== null && on >= first
    })
    .map((l) => ({
      employeeId: l.employeeId,
      name: l.fullName,
      words: `Left ${formatRateDate(left.get(l.employeeId) ?? first, true)}`,
    }))
  if (!previous) {
    return {
      since: null,
      joined: [],
      left: leftInMonth,
      payChanged: [],
      bankChanged: [],
      missingBank,
    }
  }
  const before = new Map(previous.lines.map((l) => [l.employeeId, l]))
  const now = new Set(lines.map((l) => l.employeeId))
  const joined = lines
    .filter((l) => !before.has(l.employeeId))
    .map((l) => ({
      employeeId: l.employeeId,
      name: l.fullName,
      words:
        l.days < l.daysInMonth ? `Joined · ${prorationWords(l.days, l.daysInMonth)}` : 'Joined',
    }))
  const gone = previous.lines
    .filter((l) => !now.has(l.employeeId))
    .map((l) => ({ employeeId: l.employeeId, name: l.fullName, words: 'Not on this run' }))
  const payChanged: PayrollChanges['payChanged'] = []
  const bankChanged: PayrollChanges['bankChanged'] = []
  // Pay without the month's service charge share (that moves every month by design) and before
  // unpaid leave (a month's absence, not a pay change).
  const salary = (l: LineRow) => dec(l.gross).minus(l.serviceChargeShare).plus(l.unpaidLeave)
  for (const l of lines) {
    const was = before.get(l.employeeId)
    if (!was) continue
    // Full-month gross on both sides, so a proration isn't read as a pay change. Casuals are paid
    // by the day: their daily rate is what changes.
    const casual = l.engagement === 'casual' || was.engagement === 'casual'
    if (casual && l.dailyRate !== was.dailyRate) {
      payChanged.push({
        employeeId: l.employeeId,
        name: l.fullName,
        words: `Daily rate ${naira(was.dailyRate ?? '0')} → ${naira(l.dailyRate ?? '0')}`,
      })
    } else if (
      !casual &&
      l.days === l.daysInMonth &&
      was.days === was.daysInMonth &&
      !salary(was).equals(salary(l))
    ) {
      payChanged.push({
        employeeId: l.employeeId,
        name: l.fullName,
        words: `Gross ${naira(toAmount(salary(was)))} → ${naira(toAmount(salary(l)))}`,
      })
    }
    const a = bankWords(was)
    const b = bankWords(l)
    if (a !== b) {
      bankChanged.push({
        employeeId: l.employeeId,
        name: l.fullName,
        words: `${a ?? 'No bank'} → ${b ?? 'No bank'}`,
      })
    }
  }
  return {
    since: previous.month,
    joined,
    left: [...leftInMonth, ...gone],
    payChanged,
    bankChanged,
    missingBank,
  }
}

export function lineView(
  l: LineRow,
  payslip: PayrollLine['payslip'],
  hasEmail: boolean,
): PayrollLine {
  return {
    id: l.id,
    employeeId: l.employeeId,
    fullName: l.fullName,
    staffNumber: l.staffNumber,
    jobTitle: l.jobTitle,
    department: l.department,
    proration: prorationWords(l.days, l.daysInMonth),
    engagement: l.engagement,
    daysWorked: l.daysWorked,
    daysFrom: l.daysFrom,
    serviceChargePoints: l.serviceChargePoints,
    serviceChargeShare: l.serviceChargeShare,
    serviceChargeNoPool: l.serviceChargePoints !== null && l.serviceChargePropertyId === null,
    unpaidLeave: l.unpaidLeaveDates.length
      ? { days: l.unpaidLeaveDates.length, amount: l.unpaidLeave }
      : null,
    gross: l.gross,
    additions: l.additions,
    paye: l.paye,
    pension: l.pension,
    nhf: l.nhf,
    otherDeductions: l.otherDeductions,
    net: l.net,
    employerCosts: toAmount(dec(l.pensionEmployer).plus(l.nsitf).plus(l.itf)),
    earnings: l.earnings,
    deductions: l.deductions as PayrollDeduction[],
    bank: bankWords(l),
    email: hasEmail,
    payslip,
  }
}

async function previousRun(db: Reader, run: RunRow) {
  const [prev] = await db
    .select()
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.entityId, run.entityId),
        lt(payrollRuns.month, run.month),
        inArray(payrollRuns.status, ['approved', 'paid']),
      ),
    )
    .orderBy(desc(payrollRuns.month))
    .limit(1)
  if (!prev) return null
  const lines = await db.select().from(payrollRunLines).where(eq(payrollRunLines.runId, prev.id))
  return { run: prev, lines }
}

export async function companyBanks(db: Reader, access: Access, entityId: string) {
  const rows = await db.execute<{ id: string; bank_name: string; account_number: string }>(sql`
    select a.id, a.bank_name, a.account_number from bank_accounts a
    where a.organization_id = ${access.organizationId}::uuid and a.entity_id = ${entityId}::uuid
      and a.currency = 'NGN' and a.archived_at is null
    order by a.bank_name, a.account_number`)
  return rows.rows.map((r) => ({
    id: r.id,
    label: shortAccount(r.bank_name, r.account_number.slice(-4)),
  }))
}

export async function runView(
  db: Reader,
  access: Access,
  runId: string,
): Promise<PayrollRunDetail> {
  requireRead(access)
  const { run, company } = await findRun(db, access, runId)
  const lines = await db
    .select()
    .from(payrollRunLines)
    .where(eq(payrollRunLines.runId, run.id))
    .orderBy(asc(payrollRunLines.staffNumber), asc(payrollRunLines.id))
  const people = lines.length
    ? await db
        .select({ id: employees.id, leftOn: employees.leftOn, email: employees.email })
        .from(employees)
        .where(
          inArray(
            employees.id,
            lines.map((l) => l.employeeId),
          ),
        )
    : []
  const leftOn = new Map(people.map((p) => [p.id, p.leftOn]))
  const emailOf = new Map(people.map((p) => [p.id, Boolean(p.email)]))
  const prev = await previousRun(db, run)
  const adjustments = await db
    .select()
    .from(payrollRunAdjustments)
    .where(eq(payrollRunAdjustments.runId, run.id))
    .orderBy(asc(payrollRunAdjustments.createdAt))
  const slips = await db.select().from(payslipEmails).where(eq(payslipEmails.runId, run.id))
  const slipOf = new Map(slips.map((s) => [s.lineId, slipStatus(s)]))
  const journals = await db
    .select({ id: ledgerJournals.id, number: ledgerJournals.number })
    .from(ledgerJournals)
    .where(
      inArray(
        ledgerJournals.id,
        [run.journalId, run.paidJournalId].filter((v): v is string => v !== null),
      ),
    )
  const numberOf = (id: string | null) => journals.find((j) => j.id === id)?.number ?? null
  const [approval] = run.approvalId
    ? await db
        .select({
          id: approvals.id,
          approverName: approvals.approverName,
          approverMemberId: approvals.approverMemberId,
        })
        .from(approvals)
        .where(eq(approvals.id, run.approvalId))
    : []
  const open = run.status === 'draft' || run.status === 'reviewed'
  const toVerify = open
    ? toVerifyWords(await ruleBook(db, run.organizationId, run.periodEnd), await rulesUsed(db, run))
    : []
  // Round 2 D34: the attendance warning, worked out now for a draft (whenever it was prepared).
  const attendance =
    run.status === 'draft'
      ? await attendanceWarning(db, run, await inMonth(db, run), usesAttendance(access))
      : null
  // Left off the bank schedule: missing bank details, or nothing to pay.
  const held = lines.filter((l) => !bankWords(l) || !dec(l.net).greaterThan(0))
  const banks = await companyBanks(db, access, company.id)
  const paidBank = banks.find((b) => b.id === run.paidBankAccountId)?.label ?? 'Bank account'
  const pools = await db
    .select({
      propertyId: payrollRunPools.propertyId,
      hotelName: properties.name,
      collected: payrollRunPools.collected,
      retainedPercent: payrollRunPools.retainedPercent,
      retained: payrollRunPools.retained,
      shared: payrollRunPools.shared,
      sharers: payrollRunPools.sharers,
    })
    .from(payrollRunPools)
    .innerJoin(properties, eq(properties.id, payrollRunPools.propertyId))
    .where(eq(payrollRunPools.runId, run.id))
    .orderBy(asc(properties.name))
  // The run says where its days came from; a locked run, from its lines.
  const typed = lines.some((l) => l.daysFrom === 'typed' || l.daysFrom === 'assumed')
  const attended = lines.some((l) => l.daysFrom === 'attendance')
  const daysFrom = open ? usesAttendance(access) : attended || !typed
  const prepare = can(access, 'payroll.prepare')
  const pay = can(access, 'payroll.pay')
  return {
    id: run.id,
    version: run.version,
    entityId: run.entityId,
    companyName: company.name,
    month: run.month,
    monthLabel: monthLabel(run.month),
    periodEnd: run.periodEnd,
    status: run.status,
    statusLabel: PAYROLL_RUN_STATUS_LABELS[run.status],
    preparedByName: run.preparedByName,
    changedByName: run.changedByName,
    approvedByName: run.status === 'approved' || run.status === 'paid' ? run.approverName : null,
    selfApproved: run.selfApproved,
    sentBack:
      run.sentBackByName && run.sentBackReason
        ? { byName: run.sentBackByName, reason: run.sentBackReason }
        : null,
    approval:
      run.status === 'reviewed' && approval?.approverName
        ? { id: approval.id, approverName: approval.approverName }
        : null,
    paid:
      run.status === 'paid' && run.paidOn && run.paidByName && run.paidAmount
        ? { paidOn: run.paidOn, bank: paidBank, byName: run.paidByName, amount: run.paidAmount }
        : null,
    journalNumber: numberOf(run.journalId),
    paidJournalNumber: numberOf(run.paidJournalId),
    totals: totalsView(run),
    previous: prev ? totalsView(prev.run) : null,
    changes: changesOf(
      run,
      lines,
      prev ? { month: prev.run.month, lines: prev.lines } : null,
      leftOn,
    ),
    lines: lines.map((l) =>
      lineView(l, slipOf.get(l.id) ?? 'none', emailOf.get(l.employeeId) ?? false),
    ),
    adjustments: adjustments.map((a) => ({
      id: a.id,
      employeeId: a.employeeId,
      kind: a.kind,
      label: a.label,
      amount: a.amount,
      taxable: a.taxable,
      reason: a.reason,
      addedByName: a.addedByName,
    })),
    held: { count: held.length, amount: toAmount(held.reduce((t, l) => t.plus(l.net), dec('0'))) },
    toVerify,
    attendance,
    serviceCharge: {
      daysFrom: daysFrom ? 'attendance' : 'typed',
      pools: pools.map((p) => ({ ...p, words: poolWords(p) })),
    },
    banks,
    can: {
      change: prepare && run.status === 'draft',
      submit: prepare && run.status === 'draft',
      approve:
        run.status === 'reviewed' &&
        approval?.approverMemberId === access.memberId &&
        can(access, 'payroll.approve'),
      pay: pay && run.status === 'approved',
      export: pay && (run.status === 'approved' || run.status === 'paid'),
    },
  }
}
