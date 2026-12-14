// Signed months (spec: "Sign off"): once a bank account's month is signed, its statement lines can't
// be unmatched, its posted bank charges can't be reversed, and no new line dated in it is imported.
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { monthSigned } from './errors.ts'

type Reader = Pick<Database, 'execute'>

export async function signedMonthsOf(
  db: Reader,
  organizationId: string,
  bankAccountId: string,
): Promise<Set<string>> {
  const rows = await db.execute<{ month: string }>(sql`
    select month from bank_reconciliations
    where organization_id = ${organizationId}::uuid and bank_account_id = ${bankAccountId}::uuid`)
  return new Set(rows.rows.map((r) => r.month))
}

// Refuses when any of these statement lines is in a signed month of its account.
export async function requireLinesOpen(db: Reader, lineIds: readonly string[]): Promise<void> {
  if (lineIds.length === 0) return
  const rows = await db.execute<{ month: string }>(sql`
    select r.month from statement_lines l
    join bank_reconciliations r on r.bank_account_id = l.bank_account_id
      and r.month = to_char(l.line_date, 'YYYY-MM')
    where l.id in (${sql.join(
      lineIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    limit 1`)
  const month = rows.rows[0]?.month
  if (month) throw monthSigned(month)
}

// The company's opening balances date (its ledger's start): lines and records on or before it are
// in the opening balance, not reconciling items. Null before opening balances are posted.
export async function openingDateOf(db: Reader, entityId: string): Promise<string | null> {
  const rows = await db.execute<{ date: string | null }>(sql`
    select min(date)::text as date from ledger_journals
    where entity_id = ${entityId}::uuid and source = 'opening' and status = 'posted'`)
  return rows.rows[0]?.date ?? null
}
