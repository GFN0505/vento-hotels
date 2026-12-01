// imports.get, imports.errors and the Imports segment; and the daily purge of uploaded files after
// the undo window (NDPA: sender names are personal data; the mapped lines stay as accounting
// records, the file and the rows' raw cells go). Brick 17's data imports are purged the same way.
import {
  IMPORT_KINDS,
  IMPORT_UNDO_HOURS,
  type ImportJobView,
  MAPPING_FIELD_LABELS,
  type Page,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { importJobs, importRows } from '../db/schema/matching.ts'
import type { Reader } from '../folios/context.ts'
import { accountsAt, accountUses, loadHotel, requireMatchRead } from '../matching/context.ts'
import type { StorageProvider } from '../providers/storage.ts'
import type { Access } from '../tenancy/access.ts'
import { loadJob, withDuplicate } from './create.ts'
import { toCsv } from './csv.ts'
import { jobViews } from './view.ts'

export async function getImport(
  db: Reader,
  access: Access,
  input: { jobId: string },
): Promise<ImportJobView> {
  requireMatchRead(access)
  return withDuplicate(db, access, await loadJob(db, access, input.jobId))
}

export async function listImports(
  db: Reader,
  access: Access,
  input: { propertyId: string; page: number; pageSize: number },
): Promise<Page<ImportJobView>> {
  requireMatchRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const accounts = accountsAt(await accountUses(db, access.organizationId), hotel.id)
  const where = and(
    eq(importJobs.organizationId, access.organizationId),
    inArray(importJobs.kind, IMPORT_KINDS),
    inArray(importJobs.status, ['applied', 'undone']),
    or(
      eq(importJobs.propertyId, hotel.id),
      accounts.length ? inArray(importJobs.bankAccountId, accounts) : undefined,
    ),
  )
  const [rows, counted] = await Promise.all([
    db
      .select()
      .from(importJobs)
      .where(where)
      .orderBy(desc(importJobs.createdAt))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(importJobs).where(where),
  ])
  return {
    items: await jobViews(db, access, rows),
    page: input.page,
    pageSize: input.pageSize,
    total: counted[0]?.n ?? 0,
  }
}

// A cell a spreadsheet would run as a formula (= + - @) is opened as text instead.
const safeCell = (value: string) => (/^[=+\-@]/.test(value) ? `'${value}` : value)

// Download errors: the rows with problems, their mapped cells and an `errors` column.
export async function importErrors(db: Reader, access: Access, input: { jobId: string }) {
  requireMatchRead(access)
  const job = await loadJob(db, access, input.jobId)
  const rows = await db
    .select()
    .from(importRows)
    .where(and(eq(importRows.jobId, job.id), eq(importRows.status, 'invalid')))
    .orderBy(asc(importRows.rowNumber))
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row.raw ?? {})))]
  const csv = toCsv([
    ['Row', ...fields.map((field) => MAPPING_FIELD_LABELS[field] ?? field), 'errors'],
    ...rows.map((row) => [
      String(row.rowNumber),
      ...fields.map((field) => safeCell(row.raw?.[field] ?? '')),
      (row.errors ?? []).map((e) => e.message).join('; '),
    ]),
  ])
  return { fileName: `${job.fileName.replace(/\.[^.]+$/, '')}-errors.csv`, csv }
}

export async function purgeImportFiles(
  db: Pick<Database, 'select' | 'update'>,
  storage: StorageProvider | undefined,
  now = new Date(),
): Promise<number> {
  const before = new Date(now.getTime() - IMPORT_UNDO_HOURS * 3600_000)
  const due = await db
    .select({
      id: importJobs.id,
      fileKey: importJobs.fileKey,
      dataKind: sql<boolean>`${importJobs.kind}::text not in ('bank_statement', 'terminal_report')`,
    })
    .from(importJobs)
    .where(and(isNull(importJobs.filePurgedAt), lt(importJobs.createdAt, before)))
  for (const job of due) {
    if (job.fileKey && storage) await storage.delete(job.fileKey)
    // Data imports (brick 17) keep names and contact details in `normalized` too: cleared with the
    // file, leaving row numbers, statuses, errors and what each row created.
    await db
      .update(importRows)
      .set(job.dataKind ? { raw: null, normalized: null } : { raw: null })
      .where(eq(importRows.jobId, job.id))
    await db
      .update(importJobs)
      .set({ fileKey: null, filePurgedAt: now })
      .where(eq(importJobs.id, job.id))
  }
  return due.length
}
