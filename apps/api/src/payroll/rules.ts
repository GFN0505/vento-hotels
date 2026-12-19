// The statutory pay rules a run uses (spec: "Deductions"): per kind, the version in force on the
// month's last day: for the employee's state of residence where that state has its own, else the
// all-states one. A rule nobody has checked (To verify) lets a run be prepared but not approved.
import {
  PAYROLL_RULE_LABELS,
  PAYROLL_RULE_VALUES,
  type PayrollRuleKind,
  type PayrollRuleValues,
} from '@vento/shared'
import { and, desc, eq, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { payrollRules } from '../db/schema/employees.ts'
import type { PayRules, RuleRef } from './calc.ts'
import { ruleMissing } from './errors.ts'

type RuleRow = typeof payrollRules.$inferSelect

export type RuleBook = {
  // Every version in force on the day, for picking per state.
  rows: RuleRow[]
  periodEnd: string
}

export async function ruleBook(
  db: Pick<Database, 'select'>,
  organizationId: string,
  periodEnd: string,
): Promise<RuleBook> {
  const rows = await db
    .select()
    .from(payrollRules)
    .where(
      and(
        eq(payrollRules.organizationId, organizationId),
        lte(payrollRules.effectiveFrom, periodEnd),
      ),
    )
    .orderBy(desc(payrollRules.effectiveFrom), desc(payrollRules.createdAt))
  return { rows, periodEnd }
}

function pick<K extends PayrollRuleKind>(
  book: RuleBook,
  kind: K,
  state: string | null,
): RuleRef<K> | null {
  // Newest first: the state's own version, else the all-states one.
  const row =
    (state ? book.rows.find((r) => r.kind === kind && r.state === state) : undefined) ??
    book.rows.find((r) => r.kind === kind && r.state === null)
  if (!row) return null
  const values = PAYROLL_RULE_VALUES[kind].parse(row.values) as PayrollRuleValues[K]
  return { id: row.id, effectiveFrom: row.effectiveFrom, state: row.state, values }
}

const where = (kind: PayrollRuleKind, state: string | null) =>
  `${PAYROLL_RULE_LABELS[kind]}${state ? ` for ${state}` : ''}`

// The rules for one employee; `headcount` decides whether ITF applies to the company.
export function rulesFor(book: RuleBook, state: string | null, headcount: number): PayRules {
  const need = <K extends PayrollRuleKind>(kind: K): RuleRef<K> => {
    const found = pick(book, kind, state)
    if (!found) throw ruleMissing(where(kind, state))
    return found
  }
  const itf = need('itf')
  return {
    bands: need('paye_bands'),
    reliefs: need('paye_reliefs'),
    pension: need('pension'),
    nhf: need('nhf'),
    nsitf: need('nsitf'),
    // Turnover isn't known to payroll: ITF applies by headcount (As built).
    itf: headcount >= itf.values.minEmployees ? itf : null,
  }
}

// "PAYE bands for Lagos are To verify", one per rule used that nobody has checked.
export function toVerifyWords(book: RuleBook, ruleIds: Iterable<string>): string[] {
  const used = new Set(ruleIds)
  return book.rows
    .filter((r) => used.has(r.id) && !r.verifiedAt)
    .map((r) => `${where(r.kind, r.state)} ${r.kind === 'paye_bands' ? 'are' : 'is'} To verify.`)
}

// Whether the service charge share is taxed (brick 15): the all-states version in force. Needed only
// when a run shares service charge.
export function serviceChargeRule(book: RuleBook): RuleRef<'service_charge'> {
  const found = pick(book, 'service_charge', null)
  if (!found) throw ruleMissing(where('service_charge', null))
  return found
}
