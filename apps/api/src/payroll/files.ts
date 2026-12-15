// A run's files (spec: "Bank schedule", "Remittance schedules", "Payslips"): the bank schedule in one
// generic Excel layout (⚑ 12: Vento never moves money; people with missing bank details are listed
// under it, not on it), the remittance schedules (one sheet per remittance kind), a payslip PDF and
// Print payslips (one PDF of everyone without an email). Full account, tax, RSA PIN and NHF numbers
// are opened from their sealed columns only into these files; audit events name which file only.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  dec,
  LEDGER_DEPARTMENT_LABELS,
  monthLabel,
  type PayrollDeduction,
  type PayrollFile,
  type PayslipData,
  payslipInputSchema,
  runIdSchema,
  salaryNarration,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import { employees } from '../db/schema/employees.ts'
import { payrollRunLines, payslipEmails } from '../db/schema/payroll.ts'
import { renderPayslips } from '../documents/payslip.ts'
import { open } from '../employees/sealed.ts'
import { writeWorkbook } from '../imports/xlsx.ts'
import type { Company } from '../ledger/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Db, findRun, type Reader, type RunRow, requirePay, requireRead } from './context.ts'
import { lineNotFound, runLocked } from './errors.ts'
import { NO_PFA, NO_STATE } from './remittances.ts'
import { slipStatus } from './slips.ts'

type LineRow = typeof payrollRunLines.$inferSelect
type EmployeeRow = typeof employees.$inferSelect

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const num = (amount: string) => ({ number: toAmount(amount) })

async function linesOf(db: Reader, runId: string) {
  return db
    .select()
    .from(payrollRunLines)
    .where(eq(payrollRunLines.runId, runId))
    .orderBy(asc(payrollRunLines.staffNumber), asc(payrollRunLines.id))
}

async function peopleOf(db: Reader, lines: readonly LineRow[]): Promise<Map<string, EmployeeRow>> {
  if (lines.length === 0) return new Map()
  const rows = await db
    .select()
    .from(employees)
    .where(
      inArray(
        employees.id,
        lines.map((l) => l.employeeId),
      ),
    )
  return new Map(rows.map((r) => [r.id, r]))
}

const fileName = (company: Company, run: RunRow, what: string, ext: string) =>
  `${company.name} ${what} ${monthLabel(run.month)}.${ext}`

async function exported(db: Db, access: Access, run: RunRow, file: string) {
  await db.transaction((tx) =>
    recordAudit(tx, access, {
      action: 'payroll_run.exported',
      entityType: 'payroll_run',
      entityId: run.id,
      after: { file, month: run.month },
    }),
  )
}

async function approvedRun(db: Db, access: Access, runId: string) {
  requirePay(access)
  const found = await findRun(db, access, runId)
  if (found.run.status !== 'approved' && found.run.status !== 'paid') throw runLocked('draft')
  return found
}

export async function bankSchedule(
  db: Db,
  access: Access,
  raw: z.input<typeof runIdSchema>,
): Promise<PayrollFile> {
  const { run, company } = await approvedRun(db, access, runIdSchema.parse(raw).runId)
  const lines = await linesOf(db, run.id)
  const people = await peopleOf(db, lines)
  const narration = salaryNarration(run.month)
  const paid: (string | { number: string })[][] = []
  const held: (string | { number: string })[][] = []
  for (const l of lines) {
    const p = people.get(l.employeeId)
    const account = p ? open(p.accountNumberCipher) : null
    if (!dec(l.net).greaterThan(0)) {
      held.push([l.fullName, l.staffNumber, num(l.net), 'Nothing to pay'])
    } else if (p?.bankName && account && p.accountName) {
      paid.push([l.fullName, p.bankName, account, p.accountName, num(l.net), narration])
    } else {
      held.push([l.fullName, l.staffNumber, num(l.net), 'Missing bank details'])
    }
  }
  const total = toAmount(
    paid.reduce((t, r) => t.plus((r[4] as { number: string }).number), dec('0')),
  )
  const rows = [
    ['Employee', 'Bank', 'Account number', 'Account name', 'Net amount', 'Narration'],
    ...paid,
    ['Total', '', '', '', { number: total }, ''],
    ...(held.length
      ? [[], ['Not on this schedule'], ['Employee', 'Staff number', 'Net amount', ''], ...held]
      : []),
  ]
  await exported(db, access, run, 'bank_schedule')
  return {
    fileName: fileName(company, run, 'bank schedule', 'xlsx'),
    contentType: XLSX,
    base64: writeWorkbook([{ name: 'Bank schedule', rows }]).toString('base64'),
  }
}

export async function remittanceSchedules(
  db: Db,
  access: Access,
  raw: z.input<typeof runIdSchema>,
): Promise<PayrollFile> {
  const { run, company } = await approvedRun(db, access, runIdSchema.parse(raw).runId)
  const lines = await linesOf(db, run.id)
  const people = await peopleOf(db, lines)
  const pick = (l: LineRow) => people.get(l.employeeId)
  const by = <T>(key: (l: LineRow) => string, rows: (l: LineRow) => T[]) =>
    [...lines].sort((a, b) => key(a).localeCompare(key(b))).flatMap(rows)
  const sumOf = (f: (l: LineRow) => string) => ({
    number: toAmount(lines.reduce((t, l) => t.plus(f(l)), dec('0'))),
  })
  const sheets = [
    {
      name: 'PAYE',
      rows: [
        ['State', 'Employee', 'Staff number', 'Tax ID', 'Taxable pay', 'PAYE'],
        ...by(
          (l) => l.stateOfResidence ?? NO_STATE,
          (l) => [
            [
              l.stateOfResidence ?? NO_STATE,
              l.fullName,
              l.staffNumber,
              open(pick(l)?.taxIdCipher ?? null) ?? '',
              num(l.taxable),
              num(l.paye),
            ],
          ],
        ),
        ['Total', '', '', '', sumOf((l) => l.taxable), sumOf((l) => l.paye)],
      ],
    },
    {
      name: 'Pension',
      rows: [
        ['PFA', 'Employee', 'RSA PIN', 'Pensionable pay', 'Employee', 'Employer', 'Total'],
        ...by(
          (l) => l.pfa ?? NO_PFA,
          (l) => [
            [
              l.pfa ?? NO_PFA,
              l.fullName,
              open(pick(l)?.pensionNumberCipher ?? null) ?? '',
              num(l.pensionable),
              num(l.pension),
              num(l.pensionEmployer),
              num(toAmount(dec(l.pension).plus(l.pensionEmployer))),
            ],
          ],
        ),
        [
          'Total',
          '',
          '',
          '',
          sumOf((l) => l.pension),
          sumOf((l) => l.pensionEmployer),
          sumOf((l) => toAmount(dec(l.pension).plus(l.pensionEmployer))),
        ],
      ],
    },
    {
      name: 'NHF',
      rows: [
        ['Employee', 'NHF number', 'Basic', 'NHF'],
        ...lines.map((l) => [
          l.fullName,
          open(pick(l)?.nhfNumberCipher ?? null) ?? '',
          num(l.basic),
          num(l.nhf),
        ]),
        ['Total', '', '', sumOf((l) => l.nhf)],
      ],
    },
    {
      name: 'NSITF',
      rows: [
        ['Employee', 'Gross', 'NSITF'],
        ...lines.map((l) => [l.fullName, num(l.gross), num(l.nsitf)]),
        ['Total', sumOf((l) => l.gross), sumOf((l) => l.nsitf)],
      ],
    },
    {
      name: 'ITF',
      rows: [
        ['Employee', 'Gross', 'ITF'],
        ...lines.map((l) => [l.fullName, num(l.gross), num(l.itf)]),
        ['Total', sumOf((l) => l.gross), sumOf((l) => l.itf)],
      ],
    },
  ]
  await exported(db, access, run, 'remittance_schedules')
  return {
    fileName: fileName(company, run, 'remittance schedules', 'xlsx'),
    contentType: XLSX,
    base64: writeWorkbook(sheets).toString('base64'),
  }
}

// Payslips are for approved or paid runs: a draft's figures may still change.
function requirePayslips(run: RunRow): void {
  if (run.status !== 'approved' && run.status !== 'paid') throw runLocked('draft')
}

// One payslip as the PDF draws it.
export function payslipData(
  company: Company,
  run: RunRow,
  line: LineRow,
  person: EmployeeRow | undefined,
): PayslipData {
  const ds = line.deductions as PayrollDeduction[]
  const employee = ds.filter((d) => !d.employer)
  const extras: { label: string; amount: string }[] = []
  const deductions = [
    ...employee.map((d) => ({ label: d.label, amount: d.amount })),
    ...(dec(line.otherDeductions).greaterThan(0)
      ? [{ label: 'Other deductions', amount: line.otherDeductions }]
      : []),
  ].filter((d) => dec(d.amount).greaterThan(0) || d.label.startsWith('PAYE'))
  if (dec(line.additions).greaterThan(0))
    extras.push({ label: 'One-off additions', amount: line.additions })
  return {
    company: { name: company.name, lines: company.hotels.map((h) => h.name) },
    month: run.month,
    monthLabel: monthLabel(run.month),
    paidOn: run.paidOn,
    employee: {
      fullName: line.fullName,
      staffNumber: line.staffNumber,
      jobTitle: line.jobTitle,
      department: LEDGER_DEPARTMENT_LABELS[line.department],
      startDate: person?.startDate ?? run.periodEnd,
      bank: line.bankName && line.accountLast4 ? `${line.bankName} ••••${line.accountLast4}` : null,
      pfa: line.pfa,
      state: line.stateOfResidence,
    },
    earnings: [...line.earnings, ...extras.map((x) => ({ name: x.label, amount: x.amount }))],
    gross: toAmount(dec(line.gross).plus(line.additions)),
    deductions,
    totalDeductions: toAmount(deductions.reduce((t, d) => t.plus(d.amount), dec('0'))),
    net: line.net,
    employer: ds.filter((d) => d.employer).map((d) => ({ label: d.label, amount: d.amount })),
    ytd: { gross: line.ytdGross, paye: line.ytdPaye, pension: line.ytdPension },
    generatedOn: calendarDateIn(DEFAULT_TIME_ZONE),
  }
}

async function oneLine(db: Reader, run: RunRow, lineId: string) {
  const [line] = await db
    .select()
    .from(payrollRunLines)
    .where(and(eq(payrollRunLines.id, lineId), eq(payrollRunLines.runId, run.id)))
  if (!line) throw lineNotFound()
  const [person] = await db.select().from(employees).where(eq(employees.id, line.employeeId))
  return { line, person }
}

export async function payslip(
  db: Db,
  access: Access,
  raw: z.input<typeof payslipInputSchema>,
): Promise<PayslipData> {
  requireRead(access)
  const input = payslipInputSchema.parse(raw)
  const { run, company } = await findRun(db, access, input.runId)
  requirePayslips(run)
  const { line, person } = await oneLine(db, run, input.lineId)
  return payslipData(company, run, line, person)
}

export async function payslipPdf(
  db: Db,
  access: Access,
  raw: z.input<typeof payslipInputSchema>,
): Promise<PayrollFile> {
  requireRead(access)
  const input = payslipInputSchema.parse(raw)
  const { run, company } = await findRun(db, access, input.runId)
  requirePayslips(run)
  const { line, person } = await oneLine(db, run, input.lineId)
  const pdf = await renderPayslips([payslipData(company, run, line, person)])
  await db.transaction((tx) =>
    recordAudit(tx, access, {
      action: 'payslip.printed',
      entityType: 'payroll_run',
      entityId: run.id,
      after: { lineId: line.id, month: run.month, count: 1 },
    }),
  )
  return {
    fileName: `Payslip ${line.staffNumber} ${monthLabel(run.month)}.pdf`,
    contentType: 'application/pdf',
    base64: pdf.toString('base64'),
  }
}

// Print payslips: one PDF of everyone on the run without an email.
export async function printPayslips(
  db: Db,
  access: Access,
  raw: z.input<typeof runIdSchema>,
): Promise<PayrollFile> {
  requireRead(access)
  const { run, company } = await findRun(db, access, runIdSchema.parse(raw).runId)
  requirePayslips(run)
  const lines = await linesOf(db, run.id)
  const people = await peopleOf(db, lines)
  const slips = await db.select().from(payslipEmails).where(eq(payslipEmails.runId, run.id))
  const notSent = new Set(slips.filter((s) => slipStatus(s) === 'failed').map((s) => s.lineId))
  // Everyone without an email or whose email didn't go; when there are none, everyone (a reprint).
  const without = lines.filter((l) => !people.get(l.employeeId)?.email || notSent.has(l.id))
  const unmailed = without.length ? without : lines
  const pdf = await renderPayslips(
    unmailed.map((l) => payslipData(company, run, l, people.get(l.employeeId))),
  )
  await db.transaction((tx) =>
    recordAudit(tx, access, {
      action: 'payslip.printed',
      entityType: 'payroll_run',
      entityId: run.id,
      after: { month: run.month, count: unmailed.length },
    }),
  )
  return {
    fileName: fileName(company, run, 'payslips', 'pdf'),
    contentType: 'application/pdf',
    base64: pdf.toString('base64'),
  }
}
