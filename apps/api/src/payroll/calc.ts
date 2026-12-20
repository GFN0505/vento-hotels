// The month's pay for one employee (spec: "Deductions", "Money"): pure arithmetic on decimal.js, each
// line rounded once, half-up. Rates come only from the statutory pay rules in force on the month's
// last day (rules.ts picks them); nothing here holds a rate.
//
// PAYE is cumulative over the tax year (the calendar year): taxable pay to date (year to date brought
// in, plus earlier approved runs, plus this month) less the reliefs the rule allows (employee pension
// and NHF when deductible), taxed on the annual bands scaled to the months covered, less PAYE already
// deducted, never below ₦0.00. Rent relief needs the rent an employee pays, which Vento doesn't hold
// yet, so it is not applied (As built).
import {
  type Decimal,
  dec,
  type PayrollDeduction,
  type PayrollLineCode,
  type PayrollRuleValues,
  toAmount,
  unpaidLeaveWords,
} from '@vento/shared'

export type RuleRef<K extends keyof PayrollRuleValues> = {
  id: string
  effectiveFrom: string
  state: string | null
  values: PayrollRuleValues[K]
}

export type PayRules = {
  bands: RuleRef<'paye_bands'>
  reliefs: RuleRef<'paye_reliefs'>
  pension: RuleRef<'pension'>
  nhf: RuleRef<'nhf'>
  nsitf: RuleRef<'nsitf'>
  // Null when the company is under the ITF threshold.
  itf: RuleRef<'itf'> | null
}

// `basic` marks NHF's base (the Basic component, or a casual's daily pay when NHF applies to them).
export type ComponentPay = {
  name: string
  amount: string
  taxable: boolean
  pensionable: boolean
  basic?: boolean
}
export type Adjustment = { kind: 'addition' | 'deduction'; amount: string; taxable: boolean }

// Pay and tax already counted this tax year: brought in (year to date) and earlier approved runs.
export type Earlier = {
  gross: string
  taxable: string
  paye: string
  pension: string
  nhf: string
  months: number
}

export type Worked = {
  // The components for the days employed, then the unpaid leave line (negative), then the extras.
  earnings: { name: string; amount: string }[]
  // Brick 16: the unpaid leave days' pay taken off gross (0.00 when none).
  unpaidLeave: string
  gross: string
  additions: string
  taxable: string
  pensionable: string
  basic: string
  paye: string
  pension: string
  nhf: string
  otherDeductions: string
  net: string
  pensionEmployer: string
  nsitf: string
  itf: string
  deductions: PayrollDeduction[]
  // Year to date after this run.
  ytd: { gross: string; paye: string; pension: string }
}

const ZERO = dec('0')
const sum = (values: readonly (string | Decimal)[]) =>
  values.reduce<Decimal>((t, v) => t.plus(v), ZERO)
const percent = (base: Decimal | string, rate: string) => toAmount(dec(base).times(rate).div(100))

// Calendar days employed in the month: from the later of the start date and the 1st to the earlier
// of the leaving date and the last day, both included.
export function daysEmployed(
  month: { first: string; last: string },
  employee: { startDate: string; leftOn: string | null },
): number {
  // biome-ignore lint/complexity/useMathMinMax: these are ISO date strings, not numbers.
  const from = employee.startDate > month.first ? employee.startDate : month.first
  const to = employee.leftOn && employee.leftOn < month.last ? employee.leftOn : month.last
  if (to < from) return 0
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  )
}

export const daysIn = (month: { last: string }) => Number(month.last.slice(8, 10))

// Tax on `chargeable` over the annual bands, each band's top scaled to `months` of the year.
export function bandTax(
  chargeable: Decimal,
  bands: PayrollRuleValues['paye_bands']['bands'],
  months: number,
): Decimal {
  let tax = ZERO
  let floor = ZERO
  for (const band of bands) {
    if (!chargeable.greaterThan(floor)) break
    const top = band.upTo === null ? null : dec(band.upTo).times(months).div(12)
    const slice = (top === null || chargeable.lessThan(top) ? chargeable : top).minus(floor)
    tax = tax.plus(slice.times(band.ratePercent).div(100))
    if (top === null) break
    floor = top
  }
  return tax
}

function line(
  code: PayrollLineCode,
  rule: { id: string; effectiveFrom: string; state: string | null },
  ratePercent: string | null,
  base: string,
  amount: string,
  employer: boolean,
): PayrollDeduction {
  return {
    code,
    label: '',
    ratePercent,
    base,
    amount,
    ruleId: rule.id,
    ruleFrom: rule.effectiveFrom,
    ruleState: rule.state,
    employer,
  }
}

export function workOut(input: {
  days: number
  daysInMonth: number
  components: readonly ComponentPay[]
  // Earned by the day or shared (daily pay, the service charge share): never prorated.
  extras?: readonly ComponentPay[]
  // Engagement terms (brick 15): false for someone pension and NHF don't apply to, and then NSITF
  // and ITF don't either. Their base is gross, the service charge share included.
  statutory?: boolean
  // Brick 16: days of unpaid leave, taken off the days paid (at most the days employed). Their pay
  // comes off gross as a named line, before PAYE and pension.
  unpaidDays?: number
  adjustments: readonly Adjustment[]
  rules: PayRules
  earlier: Earlier
}): Worked {
  const { rules, earlier } = input
  const share = (amount: string, days: number) =>
    days === input.daysInMonth
      ? toAmount(amount)
      : toAmount(dec(amount).times(days).div(input.daysInMonth))
  const unpaidDays = Math.min(input.days, Math.max(0, input.unpaidDays ?? 0))
  const full = input.components.map((c) => ({ ...c, amount: share(c.amount, input.days) }))
  const paid = input.components.map((c) => ({
    ...c,
    amount: share(c.amount, input.days - unpaidDays),
  }))
  const extras = (input.extras ?? []).map((c) => ({ ...c, amount: toAmount(c.amount) }))
  // What the figures are worked from: the components for the days paid, and the extras.
  const earnings = [...paid, ...extras]
  const unpaidLeave = toAmount(sum(full.map((c) => c.amount)).minus(sum(paid.map((c) => c.amount))))
  const shown = [
    ...full.map((e) => ({ name: e.name, amount: e.amount })),
    ...(dec(unpaidLeave).greaterThan(0)
      ? [{ name: unpaidLeaveWords(unpaidDays), amount: toAmount(dec(unpaidLeave).negated()) }]
      : []),
    ...extras.map((e) => ({ name: e.name, amount: e.amount })),
  ]
  const gross = toAmount(sum(earnings.map((e) => e.amount)))
  const additionsList = input.adjustments.filter((a) => a.kind === 'addition')
  const additions = toAmount(sum(additionsList.map((a) => a.amount)))
  const otherDeductions = toAmount(
    sum(input.adjustments.filter((a) => a.kind === 'deduction').map((a) => a.amount)),
  )
  const taxable = toAmount(
    sum([
      ...earnings.filter((e) => e.taxable).map((e) => e.amount),
      ...additionsList.filter((a) => a.taxable).map((a) => a.amount),
    ]),
  )
  const pensionable = toAmount(sum(earnings.filter((e) => e.pensionable).map((e) => e.amount)))
  const basic = toAmount(
    sum(earnings.filter((e) => e.basic ?? e.name === 'Basic').map((e) => e.amount)),
  )

  const p = rules.pension.values
  const pension = percent(pensionable, p.employeePercent)
  const pensionEmployer = percent(pensionable, p.employerPercent)
  const nhf = percent(basic, rules.nhf.values.employeePercent)
  const levies = input.statutory ?? true
  const nsitf = levies ? percent(gross, rules.nsitf.values.employerPercent) : '0.00'
  const itf = levies && rules.itf ? percent(gross, rules.itf.values.employerPercent) : '0.00'

  const r = rules.reliefs.values
  const reliefs = (pensionAmount: string, nhfAmount: string) =>
    sum([r.pensionDeductible ? pensionAmount : '0', r.nhfDeductible ? nhfAmount : '0'])
  const months = Math.min(12, earlier.months + 1)
  const chargeable = dec(earlier.taxable)
    .plus(taxable)
    .minus(reliefs(earlier.pension, earlier.nhf))
    .minus(reliefs(pension, nhf))
  const toDate = bandTax(
    chargeable.greaterThan(0) ? chargeable : ZERO,
    rules.bands.values.bands,
    months,
  )
  const owed = toDate.minus(earlier.paye)
  const paye = toAmount(owed.greaterThan(0) ? owed : ZERO)

  const net = toAmount(
    dec(gross).plus(additions).minus(paye).minus(pension).minus(nhf).minus(otherDeductions),
  )
  const deductions: PayrollDeduction[] = [
    line('paye', rules.bands, null, taxable, paye, false),
    line('pension', rules.pension, p.employeePercent, pensionable, pension, false),
    line('nhf', rules.nhf, rules.nhf.values.employeePercent, basic, nhf, false),
    line('pension_employer', rules.pension, p.employerPercent, pensionable, pensionEmployer, true),
    line(
      'nsitf',
      rules.nsitf,
      rules.nsitf.values.employerPercent,
      levies ? gross : '0.00',
      nsitf,
      true,
    ),
    ...(rules.itf
      ? [
          line(
            'itf',
            rules.itf,
            rules.itf.values.employerPercent,
            levies ? gross : '0.00',
            itf,
            true,
          ),
        ]
      : []),
  ]
  return {
    earnings: shown,
    unpaidLeave,
    gross,
    additions,
    taxable,
    pensionable,
    basic,
    paye,
    pension,
    nhf,
    otherDeductions,
    net,
    pensionEmployer,
    nsitf,
    itf,
    deductions,
    ytd: {
      gross: toAmount(dec(earlier.gross).plus(gross).plus(additions)),
      paye: toAmount(dec(earlier.paye).plus(paye)),
      pension: toAmount(dec(earlier.pension).plus(pension)),
    },
  }
}

// Each hotel's equal share of an amount, the remainder to the first (spec: "Ledger").
export function splitByHotel(amount: string, hotelIds: readonly string[]): [string, string][] {
  if (hotelIds.length <= 1) return hotelIds.map((id) => [id, toAmount(amount)])
  const each = dec(amount).div(hotelIds.length).toDecimalPlaces(2, 1)
  const rest = dec(amount).minus(each.times(hotelIds.length - 1))
  return hotelIds.map((id, i) => [id, toAmount(i === 0 ? rest : each)])
}
