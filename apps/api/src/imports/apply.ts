// imports.apply (spec: "Apply"): the previewed lines are stored in one transaction, in batches of
// 500, each once (a fingerprint or a terminal's RRN already stored is skipped as already imported),
// idempotent per (job, row): applying again returns the applied job. Rows with problems block the
// import unless the person chose to skip them (logged with their numbers). After the lines commit,
// matching runs for the account or the report's terminals, then the result is worked out from the
// queue: matched automatically, terminal settlements set aside, lines with a suggestion, left.
// Runs in the request: 5,000 rows apply in a few seconds (pg-boss carries it in brick 17).
import type { ImportJobView } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { storeClosingBalances } from '../bank/balances.ts'
import type { Database } from '../db/client.ts'
import { importJobs, importRows, statementLines } from '../db/schema/matching.ts'
import { loadHotel, requireImport } from '../matching/context.ts'
import { hotelPool } from '../matching/hotel-pool.ts'
import { runMatching, settleAccountsOf } from '../matching/run.ts'
import type { NormalizedLine } from '../matching/statements.ts'
import type { Access } from '../tenancy/access.ts'
import { loadJob, withDuplicate } from './create.ts'
import { hasProblems, importNotReady, nothingNew } from './errors.ts'
import type { JobRow } from './view.ts'

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'execute' | 'transaction'>

async function storeLines(db: Db, access: Access, jobId: string, skipProblems: boolean) {
  return db.transaction(async (tx) => {
    const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId)).for('update')
    if (!job) throw importNotReady()
    if (job.status === 'applied') return { job, fresh: false, imported: 0 }
    if (job.status !== 'previewed') throw importNotReady()
    if (job.errorCount > 0 && !skipProblems) throw hasProblems(job.errorCount)
    const rows = await tx
      .select({
        id: importRows.id,
        rowNumber: importRows.rowNumber,
        normalized: importRows.normalized,
      })
      .from(importRows)
      .where(and(eq(importRows.jobId, job.id), eq(importRows.status, 'valid')))
      .orderBy(importRows.rowNumber)
    const appliedRows: string[] = []
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500)
      const inserted = await tx
        .insert(statementLines)
        .values(
          batch.map((row) => {
            const line = row.normalized as NormalizedLine
            return {
              organizationId: access.organizationId,
              kind: line.kind,
              direction: line.direction ?? 'in',
              bankAccountId: line.kind === 'bank' ? job.bankAccountId : null,
              posTerminalId: line.posTerminalId,
              propertyId: line.propertyId,
              importJobId: job.id,
              rowNumber: row.rowNumber,
              lineDate: line.date,
              lineTime: line.time,
              valueDate: line.valueDate,
              currency: line.currency,
              amount: line.amount,
              fee: line.fee,
              settledAmount: line.settledAmount,
              narration: line.narration,
              reference: line.reference,
              rrn: line.rrn,
              balanceAfter: line.balanceAfter,
              fingerprint: line.fingerprint,
            }
          }),
        )
        .onConflictDoNothing()
        .returning({ rowNumber: statementLines.rowNumber })
      const stored = new Set(inserted.map((row) => row.rowNumber))
      for (const row of batch) if (stored.has(row.rowNumber)) appliedRows.push(row.id)
    }
    const duplicates = rows.filter((row) => !appliedRows.includes(row.id)).map((row) => row.id)
    if (appliedRows.length === 0) throw nothingNew()
    await tx
      .update(importRows)
      .set({ status: 'applied' })
      .where(inArray(importRows.id, appliedRows))
    if (duplicates.length) {
      await tx
        .update(importRows)
        .set({ status: 'duplicate' })
        .where(inArray(importRows.id, duplicates))
    }
    const skipped = await tx
      .select({ rowNumber: importRows.rowNumber })
      .from(importRows)
      .where(and(eq(importRows.jobId, job.id), eq(importRows.status, 'invalid')))
    const counts = {
      ...(job.counts ?? {}),
      duplicates: (job.counts?.duplicates ?? 0) + duplicates.length,
    }
    const [applied] = await tx
      .update(importJobs)
      .set({
        status: 'applied',
        appliedAt: new Date(),
        progress: 100,
        skippedRows: skipped.map((row) => row.rowNumber),
        counts,
      })
      .where(eq(importJobs.id, job.id))
      .returning()
    if (!applied) throw importNotReady()
    // Stage 5 brick 7: each month's closing balance from the statement's running balance.
    await storeClosingBalances(tx, access, applied)
    return { job: applied, fresh: true, imported: appliedRows.length }
  })
}

async function scopeOf(db: Db, job: JobRow) {
  if (job.kind === 'bank_statement') {
    return { accountIds: job.bankAccountId ? [job.bankAccountId] : [], terminalIds: [] }
  }
  const rows = await db.execute<{ id: string }>(
    sql`select distinct pos_terminal_id as id from statement_lines where import_job_id = ${job.id}::uuid`,
  )
  const terminalIds = rows.rows.map((row) => row.id)
  return { accountIds: await settleAccountsOf(db, terminalIds), terminalIds }
}

// What the result line says, from the queue as it now stands.
async function resultOf(db: Db, access: Access, job: JobRow, imported: number) {
  const [counts] = await db
    .execute<{ matched: number; settlements: number; paystack: number }>(sql`
      select
        (select count(*)::int from payment_matches m where m.import_job_id = ${job.id}::uuid and m.unmatched_at is null) as matched,
        (select count(*)::int from statement_line_set_asides s where s.import_job_id = ${job.id}::uuid and s.released_at is null and s.category <> 'paystack_settlement') as settlements,
        (select count(*)::int from statement_line_set_asides s where s.import_job_id = ${job.id}::uuid and s.released_at is null and s.category = 'paystack_settlement') as paystack`)
    .then((r) => r.rows)
  const pool = await hotelPool(db, access, job.propertyId)
  const mine = pool.lines.filter((line) => line.importJobId === job.id)
  const suggested = mine
    .map((line) => pool.suggest.forLine(line))
    .filter((s) => s.confidence !== 'none' && s.paymentId)
  const out = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from statement_lines where import_job_id = ${job.id}::uuid and direction = 'out'`,
  )
  return {
    imported,
    moneyOut: out.rows[0]?.n ?? 0,
    matched: counts?.matched ?? 0,
    settlements: counts?.settlements ?? 0,
    paystack: counts?.paystack ?? 0,
    suggestedLines: suggested.length,
    suggestedPayments: new Set(suggested.map((s) => s.paymentId)).size,
    left: mine.length - suggested.length,
  }
}

export async function applyImport(
  db: Db,
  access: Access,
  input: { idempotencyKey: string; jobId: string; skipProblems: boolean },
): Promise<ImportJobView> {
  requireImport(access)
  const found = await loadJob(db, access, input.jobId)
  const hotel = await loadHotel(db, access, found.propertyId, { write: true })
  const stored = await storeLines(db, access, found.id, input.skipProblems)
  if (!stored.fresh) return withDuplicate(db, access, stored.job)
  await runMatching(db, access, { ...(await scopeOf(db, stored.job)), importJobId: stored.job.id })
  const result = await resultOf(db, access, stored.job, stored.imported)
  const [done] = await db.transaction(async (tx) => {
    await recordAudit(tx, access, {
      action: 'statement_import.applied',
      entityType: 'import_job',
      entityId: stored.job.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        kind: stored.job.kind,
        source: stored.job.provider ?? stored.job.bankAccountId,
        imported: result.imported,
        skipped: stored.job.counts,
        rowsSkippedWithProblems: stored.job.skippedRows ?? [],
        matchedAutomatically: result.matched,
        setAsideAutomatically: result.settlements,
      },
    })
    return tx.update(importJobs).set({ result }).where(eq(importJobs.id, stored.job.id)).returning()
  })
  return withDuplicate(db, access, done ?? stored.job)
}
