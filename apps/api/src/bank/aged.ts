// Unexplained money out (spec: "Unexplained money out"): a debit on a company bank account neither
// matched nor posted after the flag-after days of the company's oldest hotel, dated after the
// company's opening balances. Derived from state like brick 11's aged lines; listed once per company
// on the owner's report (owner-report/read.ts companySection).
import { type AgedItem, daysFrom, formatMoney, formatRateDate } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Company } from '../ledger/context.ts'
import { settingsFor } from '../matching/context.ts'
import type { Reader } from './context.ts'
import { loadDebits } from './money-out.ts'
import { openingDateOf } from './months.ts'

export async function agedDebits(
  db: Reader,
  organizationId: string,
  company: Company,
  on: string,
): Promise<AgedItem[]> {
  const oldest = company.hotels[0]
  if (!oldest) return []
  // Before the opening balances, a line is in them (no opening yet: every line counts).
  const opening = (await openingDateOf(db, company.id)) ?? '1900-01-01'
  const flag = (await settingsFor(db, [oldest.id])).get(oldest.id)?.flagAfterDays ?? 3
  const lines = await loadDebits(
    db,
    organizationId,
    sql`a.entity_id = ${company.id}::uuid and a.currency = 'NGN' and l.status = 'unmatched'
      and l.line_date > ${opening}::date and l.line_date <= ${on}::date`,
  )
  return lines
    .map((line) => ({ line, days: daysFrom(line.date, on) }))
    .filter(({ days }) => days > flag)
    .map(({ line, days }) => ({
      side: 'debit' as const,
      id: line.id,
      words: `${line.account} · ${formatMoney({ amount: line.amount, currency: 'NGN' })} out · ${line.narration} · ${formatRateDate(line.date, false)} · not explained for ${days} days`,
      amount: line.amount,
      currency: 'NGN',
      days,
    }))
}
