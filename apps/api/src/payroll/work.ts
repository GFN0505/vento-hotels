// Working a draft run's lines out (spec: "Who is in", "Deductions"): the company's salaried
// employees employed during the month, at their pay in force on its last day, each line from
// calc.ts with the rules in force then, and the run's totals as the sum of its lines. Runs inside
// the caller's transaction with the run row locked; lines are replaced, never edited in place.
import { dec, deductionLabel, type PayrollDeduction, toAmount } from '@vento/shared'
import { and, asc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm'
import { employees, employeeYtd, payComponents } from '../db/schema/employees.ts'
import { payrollRunAdjustments, payrollRunLines, payrollRuns } from '../db/schema/payroll.ts'
import { hotelIdsOf } from '../employees/context.ts'
import { payInForce } from '../employees/view.ts'
import { type Adjustment, daysEmployed, daysIn, type Earlier, workOut } from './calc.ts'
import { monthBounds, type RunRow, type Tx } from './context.ts'
import { netBelowZero, noEmployees } from './errors.ts'
import { ruleBook, rulesFor } from './rules.ts'

type EmployeeRow = typeof employees.$inferSelect

// Salaried employees of the company employed at some point in the month, by staff number.
export async function inMonth(tx: Pick<Tx, 'select'>, run: RunRow): Promise<EmployeeRow[]> {
  const { first, last } = monthBounds(run.month)
  return tx
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.organizationId, run.organizationId),
        eq(employees.entityId, run.entityId),
        eq(employees.engagement, 'salaried'),
        isNull(employees.archivedAt),
        lte(employees.startDate, last),
        or(isNull(employees.leftOn), gte(employees.leftOn, first)),
      ),
    )
    .orderBy(asc(employees.staffNumber), asc(employees.id))
}

// What this tax year already holds for the employee: year to date brought in (taken as taxable:
// it has no split), plus their lines on the company's earlier approved runs.
export async function earlierOf(
  tx: Pick<Tx, 'execute' | 'select'>,
  run: RunRow,
  employeeId: string,
): Promise<Earlier> {
  const year = Number(run.month.slice(0, 4))
  const rows = await tx.execute<{
    gross: string
    taxable: string
    paye: string
    pension: string
    nhf: string
    months: number
  }>(sql`
    select coalesce(sum(l.gross + l.additions), 0)::text as gross,
      coalesce(sum(l.taxable), 0)::text as taxable, coalesce(sum(l.paye), 0)::text as paye,
      coalesce(sum(l.pension), 0)::text as pension, coalesce(sum(l.nhf), 0)::text as nhf,
      count(*)::int as months
    from payroll_run_lines l join payroll_runs r on r.id = l.run_id
    where l.employee_id = ${employeeId}::uuid and r.status in ('approved', 'paid')
      and r.month < ${run.month} and r.month >= ${`${year}-01`}`)
  const runs = rows.rows[0]
  const [ytd] = await tx
    .select()
    .from(employeeYtd)
    .where(and(eq(employeeYtd.employeeId, employeeId), eq(employeeYtd.taxYear, year)))
  return {
    gross: toAmount(dec(runs?.gross ?? '0').plus(ytd?.gross ?? '0')),
    taxable: toAmount(dec(runs?.taxable ?? '0').plus(ytd?.gross ?? '0')),
    paye: toAmount(dec(runs?.paye ?? '0').plus(ytd?.paye ?? '0')),
    pension: toAmount(dec(runs?.pension ?? '0').plus(ytd?.pension ?? '0')),
    nhf: toAmount(runs?.nhf ?? '0'),
    months: (runs?.months ?? 0) + (ytd?.months ?? 0),
  }
}

const SUMMED = [
  'gross',
  'additions',
  'paye',
  'pension',
  'nhf',
  'otherDeductions',
  'net',
  'pensionEmployer',
  'nsitf',
  'itf',
] as const

// Works out every line again, or only `onlyEmployeeId`'s (a one-off line added or removed), and
// stores the run's totals as the sum of its lines.
export async function workLines(tx: Tx, run: RunRow, onlyEmployeeId?: string): Promise<void> {
  const { first, last } = monthBounds(run.month)
  const people = await inMonth(tx, run)
  if (people.length === 0) throw noEmployees(await companyName(tx, run.entityId), run.month)
  const book = await ruleBook(tx, run.organizationId, last)
  const components = new Map(
    (
      await tx
        .select()
        .from(payComponents)
        .where(eq(payComponents.organizationId, run.organizationId))
    ).map((c) => [c.id, c]),
  )
  const adjustments = await tx
    .select()
    .from(payrollRunAdjustments)
    .where(eq(payrollRunAdjustments.runId, run.id))
  const targets = onlyEmployeeId ? people.filter((p) => p.id === onlyEmployeeId) : people
  if (onlyEmployeeId) {
    await tx
      .delete(payrollRunLines)
      .where(and(eq(payrollRunLines.runId, run.id), eq(payrollRunLines.employeeId, onlyEmployeeId)))
  } else {
    await tx.delete(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  }
  const rows: (typeof payrollRunLines.$inferInsert)[] = []
  for (const person of targets) {
    const pay = await payInForce(tx, person.id, last)
    const days = daysEmployed({ first, last }, person)
    const worked = workOut({
      days,
      daysInMonth: daysIn({ last }),
      components: pay.flatMap((p) => {
        const c = components.get(p.componentId)
        return c
          ? [{ name: c.name, amount: p.amount, taxable: c.taxable, pensionable: c.pensionable }]
          : []
      }),
      adjustments: adjustments
        .filter((a) => a.employeeId === person.id)
        .map((a): Adjustment => ({ kind: a.kind, amount: a.amount, taxable: a.taxable })),
      rules: rulesFor(book, person.stateOfResidence, people.length),
      earlier: await earlierOf(tx, run, person.id),
    })
    if (dec(worked.net).lessThan(0)) throw netBelowZero(person.fullName)
    const deductions: PayrollDeduction[] = worked.deductions.map((d) => ({
      ...d,
      label: deductionLabel(d),
    }))
    rows.push({
      organizationId: run.organizationId,
      runId: run.id,
      employeeId: person.id,
      fullName: person.fullName,
      staffNumber: person.staffNumber,
      jobTitle: person.jobTitle,
      department: person.department,
      hotelIds: await hotelIdsOf(tx, person.id),
      stateOfResidence: person.stateOfResidence,
      pfa: person.pfa,
      bankName: person.bankName,
      accountLast4: person.accountNumberCipher ? person.accountLast4 : null,
      days,
      daysInMonth: daysIn({ last }),
      gross: worked.gross,
      additions: worked.additions,
      taxable: worked.taxable,
      pensionable: worked.pensionable,
      basic: worked.basic,
      paye: worked.paye,
      pension: worked.pension,
      nhf: worked.nhf,
      otherDeductions: worked.otherDeductions,
      net: worked.net,
      pensionEmployer: worked.pensionEmployer,
      nsitf: worked.nsitf,
      itf: worked.itf,
      earnings: worked.earnings,
      deductions,
      ytdGross: worked.ytd.gross,
      ytdPaye: worked.ytd.paye,
      ytdPension: worked.ytd.pension,
    })
  }
  if (rows.length) await tx.insert(payrollRunLines).values(rows)
  await storeTotals(tx, run.id)
}

async function storeTotals(tx: Tx, runId: string): Promise<void> {
  const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, runId))
  const totals = Object.fromEntries(
    SUMMED.map((k) => [k, toAmount(lines.reduce((t, l) => t.plus(l[k]), dec('0')))]),
  ) as Record<(typeof SUMMED)[number], string>
  await tx
    .update(payrollRuns)
    .set({ ...totals, headcount: lines.length, updatedAt: new Date() })
    .where(eq(payrollRuns.id, runId))
}

async function companyName(tx: Pick<Tx, 'execute'>, entityId: string): Promise<string> {
  const rows = await tx.execute<{ name: string }>(
    sql`select name from entities where id = ${entityId}::uuid`,
  )
  return rows.rows[0]?.name ?? 'This company'
}

// The rule versions a run's lines used, with the reliefs each state's PAYE read.
export async function rulesUsed(tx: Pick<Tx, 'select'>, run: RunRow): Promise<string[]> {
  const lines = await tx
    .select({ deductions: payrollRunLines.deductions, state: payrollRunLines.stateOfResidence })
    .from(payrollRunLines)
    .where(eq(payrollRunLines.runId, run.id))
  const book = await ruleBook(tx, run.organizationId, monthBounds(run.month).last)
  const ids = new Set<string>()
  for (const l of lines) {
    for (const d of l.deductions as PayrollDeduction[]) ids.add(d.ruleId)
    ids.add(rulesFor(book, l.state, lines.length).reliefs.id)
  }
  return [...ids]
}

export const employeeIdsOn = async (tx: Pick<Tx, 'select'>, runId: string) =>
  (
    await tx
      .select({ id: payrollRunLines.employeeId })
      .from(payrollRunLines)
      .where(eq(payrollRunLines.runId, runId))
  ).map((r) => r.id)
