// How a data import reads on the page (spec: "User flow"): counts, the first rows as they will be
// (or were) created, every problem with its row, column and value, the rows already in Vento, the
// conflicts, what the import added and whether it can still be undone.
import { type DataImportJob, IMPORT_UNDO_HOURS } from '@vento/shared'
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import { importJobs, importRows } from '../../db/schema/matching.ts'
import type { Reader } from '../../folios/context.ts'
import type { Access } from '../../tenancy/access.ts'
import { canImport, type DataJob } from './context.ts'
import { KINDS } from './kinds/index.ts'

const LIST_LIMIT = 200

export type DataResult = {
  summary: { label: string; value: string }[]
  undo?: { removed: number; kept: { row: number; message: string }[] }
}

export const undoUntil = (job: Pick<DataJob, 'appliedAt'>) =>
  job.appliedAt ? new Date(job.appliedAt.getTime() + IMPORT_UNDO_HOURS * 3600_000) : null

async function rowsOf(db: Reader, jobId: string, statuses: string[], limit: number) {
  return db
    .select({
      rowNumber: importRows.rowNumber,
      raw: importRows.raw,
      normalized: importRows.normalized,
      errors: importRows.errors,
    })
    .from(importRows)
    .where(
      and(
        eq(importRows.jobId, jobId),
        inArray(importRows.status, statuses as (typeof importRows.status.enumValues)[number][]),
      ),
    )
    .orderBy(asc(importRows.rowNumber))
    .limit(limit)
}

async function counts(db: Reader, jobId: string) {
  const rows = await db
    .select({ status: importRows.status, n: sql<number>`count(*)::int` })
    .from(importRows)
    .where(eq(importRows.jobId, jobId))
    .groupBy(importRows.status)
  return (status: string) => rows.find((row) => row.status === status)?.n ?? 0
}

async function sameFile(db: Reader, job: DataJob) {
  const [row] = await db
    .select({ at: importJobs.appliedAt })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.organizationId, job.organizationId),
        eq(importJobs.propertyId, job.propertyId),
        eq(importJobs.kind, job.kind),
        eq(importJobs.fileHash, job.fileHash),
        eq(importJobs.status, 'applied'),
        ne(importJobs.id, job.id),
      ),
    )
    .limit(1)
  return row?.at?.toISOString() ?? null
}

export async function dataJobView(
  db: Reader,
  access: Access,
  job: DataJob,
  options: { detail?: boolean } = {},
): Promise<DataImportJob> {
  const detail = options.detail ?? true
  const kind = KINDS[job.kind]
  const count = await counts(db, job.id)
  const previewStatuses = job.status === 'previewed' ? ['valid'] : ['applied', 'undone']
  const preview = detail ? await rowsOf(db, job.id, previewStatuses, 10) : []
  const problems = detail ? await rowsOf(db, job.id, ['invalid', 'skipped'], LIST_LIMIT) : []
  const duplicates = detail ? await rowsOf(db, job.id, ['duplicate'], LIST_LIMIT) : []
  const checks = detail
    ? await db
        .select({
          rowNumber: importRows.rowNumber,
          check: sql<string>`${importRows.normalized}->>'check'`,
        })
        .from(importRows)
        .where(
          and(eq(importRows.jobId, job.id), sql`${importRows.normalized}->>'check' is not null`),
        )
        .orderBy(asc(importRows.rowNumber))
        .limit(LIST_LIMIT)
    : []
  const conflicts = detail ? await rowsOf(db, job.id, ['conflict'], LIST_LIMIT) : []
  const result = (job.result as DataResult | null) ?? null
  const until = undoUntil(job)
  const within = job.status === 'applied' && until !== null && until.getTime() > Date.now()
  return {
    id: job.id,
    kind: job.kind,
    status: job.status === 'applied' || job.status === 'undone' ? job.status : 'previewed',
    propertyId: job.propertyId,
    fileName: job.fileName,
    at: (job.appliedAt ?? job.createdAt).toISOString(),
    byName: job.createdByName,
    sameFileAt: detail ? await sameFile(db, job) : null,
    counts: {
      rows: job.rowCount,
      ready: count('valid'),
      duplicates: count('duplicate'),
      problems: count('invalid') + count('skipped'),
      applied: count('applied') + count('undone'),
      conflicts: count('conflict'),
      kept: result?.undo?.kept.length ?? 0,
    },
    progress: job.progress,
    previewHeaders: kind.previewHeaders,
    preview: preview
      .filter((row) => row.normalized)
      .map((row) => ({ row: row.rowNumber, cells: kind.previewCells(row.normalized as never) })),
    problems: problems.flatMap((row) =>
      (row.errors ?? []).map((error) => ({
        row: row.rowNumber,
        column: error.field,
        value: error.field ? (row.raw?.[error.field] ?? null) : null,
        message: error.message,
      })),
    ),
    duplicates: [
      ...duplicates.map((row) => ({ row: row.rowNumber, message: row.errors?.[0]?.message ?? '' })),
      ...checks.map((row) => ({ row: row.rowNumber, message: row.check })),
    ].sort((a, b) => a.row - b.row),
    conflicts: conflicts.map((row) => ({
      row: row.rowNumber,
      message: row.errors?.[0]?.message ?? '',
    })),
    summary: result?.summary ?? [],
    undoUntil: job.status === 'applied' ? (until?.toISOString() ?? null) : null,
    canUndo: within && canImport(access, job.kind) && !access.deviceId,
    undo:
      job.status === 'undone' && job.undoneAt
        ? {
            at: job.undoneAt.toISOString(),
            byName: job.undoneByName ?? '',
            reason: job.undoReason ?? '',
            removed: result?.undo?.removed ?? 0,
            kept: result?.undo?.kept ?? [],
          }
        : null,
  }
}
