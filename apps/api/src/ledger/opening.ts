// Opening balances and the subledgers behind them (DOMAIN "Opening balance"): the company's one
// opening journal, and what the payables and stock subledgers hold that the ledger doesn't yet.
// The opening trial balance carries the old system's control accounts; the open bills and opening
// stock brought in at go-live are the detail behind them, so they never post a second time:
// - accounts payable: the trial balance's AP must equal the open bills not yet in the ledger (in a
//   fresh company, the opening bills of the suppliers import). After it is posted, an opening bill
//   posts its own journal against opening balance equity, so nothing is counted twice either way.
// - stock: each stock account must carry at least the opening stock already in the stores (stores
//   go live hotel by hotel, often after the ledger); after it is posted, opening stock fills in what
//   the account holds and no more.
import { DEFAULT_CONTROL_ACCOUNTS, dec, toAmount } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ledgerAccounts, ledgerJournals, ledgerMappings } from '../db/schema/ledger.ts'
import { bills } from '../db/schema/payables.ts'
import { openOf } from '../payables/sql.ts'

type Reader = Pick<Database, 'select'>

// The company's posted opening journal, unless it has been undone (a posted reversal).
export async function openingJournalOf(db: Reader, entityId: string) {
  const [row] = await db
    .select({ id: ledgerJournals.id, number: ledgerJournals.number })
    .from(ledgerJournals)
    .where(
      and(
        eq(ledgerJournals.entityId, entityId),
        eq(ledgerJournals.source, 'opening'),
        eq(ledgerJournals.status, 'posted'),
        sql`not exists (select 1 from ledger_journals r where r.reverses_id = "ledger_journals"."id" and r.status = 'posted')`,
      ),
    )
  return row
}

// A posted balance, debit positive.
export async function ledgerBalance(db: Pick<Database, 'execute'>, accountId: string) {
  const result = await db.execute<{ v: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as v
    from ledger_journal_lines l
    join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
    where l.account_id = ${accountId}::uuid
  `)
  return toAmount(result.rows[0]?.v ?? '0')
}

// The accounts payable control: the mapped account bills post to, else the account the first bill
// would map (2010 in the Vento chart), so a trial balance loaded before any bill is checked too.
export async function payablesAccountOf(db: Reader, entityId: string): Promise<string | null> {
  const [mapped] = await db
    .select({ id: ledgerMappings.accountId })
    .from(ledgerMappings)
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        eq(ledgerMappings.kind, 'accounts_payable'),
        eq(ledgerMappings.key, ''),
      ),
    )
  if (mapped) return mapped.id
  const [byNumber] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.entityId, entityId),
        eq(ledgerAccounts.number, DEFAULT_CONTROL_ACCOUNTS.accounts_payable),
      ),
    )
  return byNumber?.id ?? null
}

// What the company's bills say it owes (approved, part paid or paid: total less gross payments),
// less what accounts payable already holds (a credit). In a company with no ledger activity yet,
// that's its opening bills; it stays right after voids, payments and an undone opening.
export async function payablesOutsideLedger(
  db: Pick<Database, 'select' | 'execute'>,
  entityId: string,
  accountId: string,
): Promise<{ owed: string; inLedger: string; outside: string }> {
  const [row] = await db
    .select({ owed: sql<string>`coalesce(sum(${openOf}), 0)::text` })
    .from(bills)
    .where(
      and(eq(bills.entityId, entityId), inArray(bills.status, ['approved', 'part_paid', 'paid'])),
    )
  const owed = toAmount(row?.owed ?? '0')
  const inLedger = toAmount(dec(await ledgerBalance(db, accountId)).negated())
  return { owed, inLedger, outside: toAmount(dec(owed).minus(inLedger)) }
}
