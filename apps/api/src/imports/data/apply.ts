// dataImport.apply (spec: "Behind the scenes"): the checked rows are applied in batches of 200, one
// transaction each with the job row locked, every row in its own savepoint through its kind's
// service. A row the service refuses (the room type sold out meanwhile, a rate over the limit) is a
// conflict and the batch goes on; anything else rolls the batch back alone. Rows already applied
// are skipped, so a retry or a second press resumes and never applies a row twice; the job is
// applied after the last batch. Runs in the request (5,000 rows at most), with progress on the job.
import { ORPCError } from '@orpc/server'
import { DATA_IMPORT_KIND_INFO, type DataImportJob } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { isUniqueViolation } from '../../db/errors.ts'
import { importJobs, importRows } from '../../db/schema/matching.ts'
import { loadHotel, type MatchingHotel } from '../../matching/context.ts'
import type { Access } from '../../tenancy/access.ts'
import { type DataJob, loadDataJob, requireDataImport } from './context.ts'
import { nothingToImport, notPreviewed, problemsLeft } from './errors.ts'
import { KINDS } from './kinds/index.ts'
import type { Created, Tx } from './kinds/types.ts'
import { dataJobView } from './view.ts'

const BATCH = 200

type Outcome =
  | { status: 'applied'; created: Created[] }
  | { status: 'duplicate' | 'conflict'; message: string }

async function applyRow(
  tx: Tx,
  access: Access,
  hotel: MatchingHotel,
  job: DataJob,
  normalized: unknown,
): Promise<Outcome> {
  try {
    const applied = await tx.transaction((sp) =>
      KINDS[job.kind].apply({ tx: sp, access, hotel, jobId: job.id }, normalized as never),
    )
    return 'duplicate' in applied
      ? { status: 'duplicate', message: applied.duplicate }
      : { status: 'applied', created: applied.created }
  } catch (error) {
    if (error instanceof ORPCError) return { status: 'conflict', message: error.message }
    if (isUniqueViolation(error))
      return { status: 'duplicate', message: 'Already in Vento (added meanwhile)' }
    throw error
  }
}

// One batch: the next rows still to apply, under the job's lock. Returns how many it handled.
async function applyBatch(db: Database, access: Access, hotel: MatchingHotel, jobId: string) {
  return db.transaction(async (tx) => {
    const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId)).for('update')
    if (job?.status !== 'previewed') return 0
    const rows = await tx
      .select({ id: importRows.id, normalized: importRows.normalized })
      .from(importRows)
      .where(and(eq(importRows.jobId, jobId), eq(importRows.status, 'valid')))
      .orderBy(asc(importRows.rowNumber))
      .limit(BATCH)
    for (const row of rows) {
      const outcome = await applyRow(tx, access, hotel, job as DataJob, row.normalized)
      await tx
        .update(importRows)
        .set(
          outcome.status === 'applied'
            ? { status: 'applied', created: outcome.created }
            : { status: outcome.status, errors: [{ field: null, message: outcome.message }] },
        )
        .where(eq(importRows.id, row.id))
    }
    const [done] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(importRows)
      .where(and(eq(importRows.jobId, jobId), sql`${importRows.status} in ('applied', 'conflict')`))
    const progress = job.validCount
      ? Math.min(99, Math.floor(((done?.n ?? 0) * 100) / job.validCount))
      : 99
    await tx.update(importJobs).set({ progress }).where(eq(importJobs.id, jobId))
    return rows.length
  })
}

async function finish(
  db: Database,
  access: Access,
  hotel: MatchingHotel,
  jobId: string,
  skip: boolean,
) {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, jobId))
      .for('update')
    if (locked?.status !== 'previewed') return locked as DataJob
    const job = locked as DataJob
    const skipped = skip
      ? await tx
          .update(importRows)
          .set({ status: 'skipped' })
          .where(and(eq(importRows.jobId, jobId), eq(importRows.status, 'invalid')))
          .returning({ rowNumber: importRows.rowNumber })
      : []
    const applied = await tx
      .select({ normalized: importRows.normalized })
      .from(importRows)
      .where(and(eq(importRows.jobId, jobId), eq(importRows.status, 'applied')))
    const tally = await tx
      .select({ status: importRows.status, n: sql<number>`count(*)::int` })
      .from(importRows)
      .where(eq(importRows.jobId, jobId))
      .groupBy(importRows.status)
    const n = (status: string) => tally.find((row) => row.status === status)?.n ?? 0
    const summary = KINDS[job.kind].summary(applied.map((row) => row.normalized as never))
    const [updated] = await tx
      .update(importJobs)
      .set({
        status: 'applied',
        appliedAt: new Date(),
        progress: 100,
        skippedRows: skipped.map((row) => row.rowNumber).sort((a, b) => a - b),
        result: { summary },
      })
      .where(eq(importJobs.id, jobId))
      .returning()
    await recordAudit(tx, access, {
      action: 'data_import.applied',
      entityType: 'import_job',
      entityId: jobId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        kind: job.kind,
        kindLabel: DATA_IMPORT_KIND_INFO[job.kind].label,
        applied: n('applied'),
        alreadyInVento: n('duplicate'),
        conflicts: n('conflict'),
        rowsSkippedWithProblems: skipped.map((row) => row.rowNumber),
        liveProperty: hotel.live,
      },
    })
    return (updated ?? locked) as DataJob
  })
}

export async function applyDataImport(
  db: Database,
  access: Access,
  input: { idempotencyKey: string; jobId: string; skipProblems: boolean },
): Promise<DataImportJob> {
  const found = await loadDataJob(db, access, input.jobId)
  requireDataImport(access, found.kind)
  const hotel = await loadHotel(db, access, found.propertyId, { write: true })
  if (found.status === 'applied') return dataJobView(db, access, found)
  if (found.status !== 'previewed') throw notPreviewed()
  if (found.errorCount > 0 && !input.skipProblems) throw problemsLeft(found.errorCount)
  if (found.validCount === 0) throw nothingToImport()
  while ((await applyBatch(db, access, hotel, found.id)) > 0) {
    // Batch after batch until no row is left to apply.
  }
  const job = await finish(db, access, hotel, found.id, input.skipProblems)
  return dataJobView(db, access, job)
}
