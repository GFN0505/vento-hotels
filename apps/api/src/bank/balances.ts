// The statement's closing balance per month (spec: "Reconciliation › Statement closing balance"):
// from an import, the running balance after the last line of each month the file covers (in the
// file's own order: banks export oldest-first or newest-first); or typed by finance. Rows are
// appended; the current one is the latest date, then the latest written, ignoring undone imports.
import { sql } from 'drizzle-orm'
import { bankStatementBalances } from '../db/schema/bank.ts'
import type { importJobs } from '../db/schema/matching.ts'
import type { Access } from '../tenancy/access.ts'
import type { Reader, Tx } from './context.ts'

type Job = typeof importJobs.$inferSelect

export async function storeClosingBalances(tx: Tx, access: Access, job: Job): Promise<void> {
  if (job.kind !== 'bank_statement' || !job.bankAccountId) return
  if (!access.features.includes('finance')) return
  const lines = await tx
    .execute<{ row_number: number; line_date: string; balance_after: string | null }>(sql`
      select row_number, line_date::text, balance_after::text from statement_lines
      where import_job_id = ${job.id}::uuid and kind = 'bank' and currency = 'NGN'
      order by row_number`)
    .then((r) => r.rows)
  const first = lines[0]
  const last = lines[lines.length - 1]
  if (!first || !last) return
  // Newest-first files put the month's last line at its first row.
  const newestFirst = first.line_date > last.line_date
  const closing = new Map<string, { date: string; balance: string }>()
  for (const line of newestFirst ? [...lines].reverse() : lines) {
    if (line.balance_after === null) continue
    const month = line.line_date.slice(0, 7)
    const seen = closing.get(month)
    if (!seen || line.line_date >= seen.date) {
      closing.set(month, { date: line.line_date, balance: line.balance_after })
    }
  }
  if (closing.size === 0) return
  await tx.insert(bankStatementBalances).values(
    [...closing].map(([month, at]) => ({
      organizationId: access.organizationId,
      bankAccountId: job.bankAccountId as string,
      month,
      balanceDate: at.date,
      balance: at.balance,
      source: 'import' as const,
      importJobId: job.id,
      byMemberId: access.memberId,
      byName: access.userName,
    })),
  )
}

export type Closing = {
  balance: string
  date: string
  source: 'import' | 'typed'
  byName: string
}

export async function currentClosing(
  db: Reader,
  organizationId: string,
  bankAccountId: string,
  month: string,
): Promise<Closing | null> {
  const rows = await db.execute<{
    balance: string
    balance_date: string
    source: 'import' | 'typed'
    by_name: string
  }>(sql`
    select b.balance::text, b.balance_date::text, b.source, b.by_name
    from bank_statement_balances b
    left join import_jobs j on j.id = b.import_job_id
    where b.organization_id = ${organizationId}::uuid and b.bank_account_id = ${bankAccountId}::uuid
      and b.month = ${month} and (j.id is null or j.status <> 'undone')
    order by b.balance_date desc, b.created_at desc, b.id desc
    limit 1`)
  const row = rows.rows[0]
  return row
    ? { balance: row.balance, date: row.balance_date, source: row.source, byName: row.by_name }
    : null
}
