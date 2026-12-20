// Working a draft run's lines out (spec: "Who is in", "Deductions"): the company's employees employed
// during the month, salaried at their pay in force on its last day and casuals at their daily rate ×
// days worked (brick 15), each with their share of their hotel's service charge pool when eligible;
// each line from calc.ts with the rules in force then, and the run's totals as the sum of its lines.
// Runs inside the caller's transaction with the run row locked; lines and pools are replaced, never
// edited in place.
import {
  DAILY_PAY,
  dec,
  deductionLabel,
  type PayrollDeduction,
  SERVICE_CHARGE_SHARE,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm'
import { employees, employeeYtd, payComponents } from '../db/schema/employees.ts'
import {
  payrollRunAdjustments,
  payrollRunLines,
  payrollRunPools,
  payrollRuns,
} from '../db/schema/payroll.ts'
import { hotelIdsOf } from '../employees/context.ts'
import { payInForce } from '../employees/view.ts'
import {
  type Adjustment,
  type ComponentPay,
  daysEmployed,
  daysIn,
  type Earlier,
  workOut,
} from './calc.ts'
import { monthBounds, type RunRow, type Tx } from './context.ts'
import { netBelowZero, noEmployees } from './errors.ts'
import { ruleBook, rulesFor, serviceChargeRule } from './rules.ts'
import { daysFor, poolInputs } from './service-charge.ts'
import { type PoolOutcome, sharePools } from './share.ts'
import { unpaidLeaveFor } from './unpaid-leave.ts'

type EmployeeRow = typeof employees.$inferSelect

// Employees of the company employed at some point in the month, by staff number.
export async function inMonth(tx: Pick<Tx, 'select'>, run: RunRow): Promise<EmployeeRow[]> {
  const { first, last } = monthBounds(run.month)
  return tx
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.organizationId, run.organizationId),
        eq(employees.entityId, run.entityId),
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
  'serviceChargeShare',
] as const

export type SharePlan = {
  hotels: Map<string, string[]>
  days: Awaited<ReturnType<typeof daysFor>>
  pools: PoolOutcome[]
  shares: Map<string, string>
  // Each sharer's hotel: the first of theirs (by name) in the run's company with a pool; a sharer
  // with none is left out ("No pool" on their line).
  shareHotel: Map<string, string>
}

// Days worked, each hotel's pool and everyone's share of it, as they stand now.
export async function planShares(
  tx: Tx,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<SharePlan> {
  const hotels = new Map<string, string[]>()
  for (const p of people) hotels.set(p.id, await hotelIdsOf(tx, p.id))
  const days = await daysFor(tx, run, people, attendance)
  const inputs = await poolInputs(tx, run)
  const shareHotel = new Map<string, string>()
  const sharers = people.flatMap((p) => {
    const theirs = hotels.get(p.id) ?? []
    // Pools come ordered by hotel name, so this is the first of their hotels that has one.
    const hotel = inputs.find((pool) => theirs.includes(pool.propertyId))?.propertyId
    if (!p.serviceChargeEligible || !hotel) return []
    shareHotel.set(p.id, hotel)
    return [
      {
        employeeId: p.id,
        propertyId: hotel,
        points: p.serviceChargePoints,
        days: days.get(p.id)?.days ?? 0,
      },
    ]
  })
  const { pools, shares } = sharePools(inputs, sharers)
  return { hotels, days, pools, shares, shareHotel }
}

// Works out every line again, or only `onlyEmployeeId`'s (a one-off line added or removed), and
// stores the run's totals as the sum of its lines.
export async function workLines(
  tx: Tx,
  run: RunRow,
  attendance: boolean,
  onlyEmployeeId?: string,
): Promise<void> {
  const { first, last } = monthBounds(run.month)
  const people = await inMonth(tx, run)
  if (people.length === 0) throw noEmployees(await companyName(tx, run.entityId), run.month)
  const book = await ruleBook(tx, run.organizationId, last)
  const plan = await planShares(tx, run, people, attendance)
  await tx.delete(payrollRunPools).where(eq(payrollRunPools.runId, run.id))
  const pools = plan.pools.filter((p) => !dec(p.collected).isZero() || p.sharers > 0)
  if (pools.length) {
    await tx.insert(payrollRunPools).values(
      pools.map((p) => ({
        organizationId: run.organizationId,
        runId: run.id,
        propertyId: p.propertyId,
        collected: p.collected,
        retainedPercent: p.retainedPercent,
        retained: p.retained,
        shared: p.shared,
        units: p.units,
        sharers: p.sharers,
      })),
    )
  }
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
  const unpaid = await unpaidLeaveFor(tx, run, targets, attendance)
  if (onlyEmployeeId) {
    await tx
      .delete(payrollRunLines)
      .where(and(eq(payrollRunLines.runId, run.id), eq(payrollRunLines.employeeId, onlyEmployeeId)))
  } else {
    await tx.delete(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  }
  const rows: (typeof payrollRunLines.$inferInsert)[] = []
  for (const person of targets) {
    const casual = person.engagement === 'casual'
    const pay = casual ? [] : await payInForce(tx, person.id, last)
    const days = daysEmployed({ first, last }, person)
    // The earliest unpaid days first; any beyond the days employed wait for the next run.
    const unpaidDates = (unpaid.get(person.id) ?? []).slice(0, days)
    const worked = plan.days.get(person.id) ?? null
    // Engagement terms: without pension and NHF, nothing they earn is pensionable or NHF's base.
    const terms = person.pensionAndNhf
    const extras: ComponentPay[] = []
    if (casual) {
      extras.push({
        name: DAILY_PAY,
        amount: toAmount(dec(person.dailyRate ?? '0').times(worked?.days ?? 0)),
        taxable: true,
        pensionable: terms,
        basic: terms,
      })
    }
    const share = plan.shares.get(person.id) ?? '0.00'
    if (dec(share).greaterThan(0)) {
      extras.push({
        name: SERVICE_CHARGE_SHARE,
        amount: share,
        taxable: serviceChargeRule(book).values.taxable,
        pensionable: false,
        basic: false,
      })
    }
    const figures = workOut({
      days,
      daysInMonth: daysIn({ last }),
      components: pay.flatMap((p) => {
        const c = components.get(p.componentId)
        return c
          ? [
              {
                name: c.name,
                amount: p.amount,
                taxable: c.taxable,
                pensionable: c.pensionable && terms,
                ...(terms ? {} : { basic: false }),
              },
            ]
          : []
      }),
      extras,
      statutory: terms,
      unpaidDays: unpaidDates.length,
      adjustments: adjustments
        .filter((a) => a.employeeId === person.id)
        .map((a): Adjustment => ({ kind: a.kind, amount: a.amount, taxable: a.taxable })),
      rules: rulesFor(book, person.stateOfResidence, people.length),
      earlier: await earlierOf(tx, run, person.id),
    })
    if (dec(figures.net).lessThan(0)) throw netBelowZero(person.fullName)
    const shareHotel = plan.shareHotel.get(person.id) ?? null
    const deductions: PayrollDeduction[] = figures.deductions.map((d) => ({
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
      hotelIds: plan.hotels.get(person.id) ?? [],
      stateOfResidence: person.stateOfResidence,
      pfa: person.pfa,
      bankName: person.bankName,
      accountLast4: person.accountNumberCipher ? person.accountLast4 : null,
      engagement: person.engagement,
      dailyRate: casual ? person.dailyRate : null,
      daysWorked: worked?.days ?? null,
      daysFrom: worked?.from ?? null,
      serviceChargePoints: person.serviceChargeEligible ? person.serviceChargePoints : null,
      serviceChargePropertyId: shareHotel,
      serviceChargeShare: share,
      unpaidLeaveDates: unpaidDates,
      unpaidLeave: figures.unpaidLeave,
      days,
      daysInMonth: daysIn({ last }),
      gross: figures.gross,
      additions: figures.additions,
      taxable: figures.taxable,
      pensionable: figures.pensionable,
      basic: figures.basic,
      paye: figures.paye,
      pension: figures.pension,
      nhf: figures.nhf,
      otherDeductions: figures.otherDeductions,
      net: figures.net,
      pensionEmployer: figures.pensionEmployer,
      nsitf: figures.nsitf,
      itf: figures.itf,
      earnings: figures.earnings,
      deductions,
      ytdGross: figures.ytd.gross,
      ytdPaye: figures.ytd.paye,
      ytdPension: figures.ytd.pension,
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
    .select({
      deductions: payrollRunLines.deductions,
      state: payrollRunLines.stateOfResidence,
      share: payrollRunLines.serviceChargeShare,
    })
    .from(payrollRunLines)
    .where(eq(payrollRunLines.runId, run.id))
  const book = await ruleBook(tx, run.organizationId, monthBounds(run.month).last)
  const ids = new Set<string>()
  for (const l of lines) {
    for (const d of l.deductions as PayrollDeduction[]) ids.add(d.ruleId)
    ids.add(rulesFor(book, l.state, lines.length).reliefs.id)
  }
  // Whether the share is taxed is a rule too: approval waits while it is To verify.
  if (lines.some((l) => dec(l.share).greaterThan(0))) ids.add(serviceChargeRule(book).id)
  return [...ids]
}

export const employeeIdsOn = async (tx: Pick<Tx, 'select'>, runId: string) =>
  (
    await tx
      .select({ id: payrollRunLines.employeeId })
      .from(payrollRunLines)
      .where(eq(payrollRunLines.runId, runId))
  ).map((r) => r.id)
