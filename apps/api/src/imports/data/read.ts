// dataImport.get, .list (Recent imports at the hotel) and .problems (the rows with problems, as
// the file had them, with an errors column, to fix in Excel and upload again).
import {
  DATA_IMPORT_COLUMNS,
  DATA_IMPORT_KIND_INFO,
  DATA_IMPORT_KINDS,
  type DataImportJob,
  type Page,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { importJobs, importRows } from '../../db/schema/matching.ts'
import type { Reader } from '../../folios/context.ts'
import { loadHotel } from '../../matching/context.ts'
import type { Access } from '../../tenancy/access.ts'
import { toCsv } from '../csv.ts'
import { type DataJob, loadDataJob, requireDataImportRead } from './context.ts'
import { dataJobView } from './view.ts'

export async function getDataImport(db: Reader, access: Access, input: { jobId: string }) {
  requireDataImportRead(access)
  return dataJobView(db, access, await loadDataJob(db, access, input.jobId))
}

export async function listDataImports(
  db: Reader,
  access: Access,
  input: { propertyId: string; page: number; pageSize: number },
): Promise<Page<DataImportJob>> {
  requireDataImportRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const where = and(
    eq(importJobs.organizationId, access.organizationId),
    eq(importJobs.propertyId, hotel.id),
    inArray(importJobs.kind, [...DATA_IMPORT_KINDS]),
    inArray(importJobs.status, ['applied', 'undone']),
  )
  const rows = await db
    .select()
    .from(importJobs)
    .where(where)
    .orderBy(desc(importJobs.createdAt))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  const [counted] = await db.select({ n: sql<number>`count(*)::int` }).from(importJobs).where(where)
  const items: DataImportJob[] = []
  // One after another: a reader may be a transaction's single client.
  for (const row of rows)
    items.push(await dataJobView(db, access, row as DataJob, { detail: false }))
  return { items, page: input.page, pageSize: input.pageSize, total: counted?.n ?? 0 }
}

// A cell a spreadsheet would run as a formula (= + - @) is opened as text instead.
const safeCell = (value: string) => (/^[=+\-@]/.test(value) ? `'${value}` : value)

export async function dataImportProblems(db: Reader, access: Access, input: { jobId: string }) {
  requireDataImportRead(access)
  const job = await loadDataJob(db, access, input.jobId)
  const rows = await db
    .select()
    .from(importRows)
    .where(
      and(
        eq(importRows.jobId, job.id),
        inArray(importRows.status, ['invalid', 'skipped', 'conflict']),
      ),
    )
    .orderBy(asc(importRows.rowNumber))
  const headers = DATA_IMPORT_COLUMNS[job.kind].map((column) => column.header)
  const csv = toCsv([
    ['Row', ...headers, 'errors'],
    ...rows.map((row) => [
      String(row.rowNumber),
      ...headers.map((header) => safeCell(row.raw?.[header] ?? '')),
      (row.errors ?? []).map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)).join('; '),
    ]),
  ])
  const name = DATA_IMPORT_KIND_INFO[job.kind].fileName
  return {
    fileName: `${name}-problems.csv`,
    contentType: 'text/csv',
    base64: Buffer.from(`﻿${csv}`, 'utf8').toString('base64'),
  }
}
