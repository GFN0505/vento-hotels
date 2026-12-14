// The Suspense banner (spec: "Suspense banner"): what sits in a company's Suspense account (credit
// balance positive, from posted journals), and the distinct items behind its night audit lines that
// still have no active account. Mapping fixes future postings; what is already in Suspense is moved
// with a manual journal, so the balance can stay after every item is mapped.
import { toAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Reader } from './context.ts'

export type SuspenseState = { balance: string; items: number; chargeCodesOnly: boolean }

export async function suspenseOf(
  db: Pick<Reader, 'execute'>,
  entityId: string,
): Promise<SuspenseState> {
  const [balance] = (
    await db.execute<{ v: string }>(sql`
      select coalesce(sum(l.credit - l.debit), 0)::text as v
      from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      join ledger_accounts a on a.id = l.account_id and a.role = 'suspense'
      where l.entity_id = ${entityId}::uuid
    `)
  ).rows
  const items = (
    await db.execute<{ kind: string }>(sql`
      select distinct l.unmapped_kind::text as kind, l.unmapped_key
      from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      where l.entity_id = ${entityId}::uuid and l.unmapped_kind is not null
        and not exists (
          select 1 from ledger_mappings m join ledger_accounts a on a.id = m.account_id
          where m.entity_id = l.entity_id and m.kind = l.unmapped_kind and m.key = l.unmapped_key
            and a.archived_at is null)
    `)
  ).rows
  return {
    balance: toAmount(balance?.v ?? '0'),
    items: items.length,
    chargeCodesOnly: items.every((i) => i.kind === 'charge_code'),
  }
}
