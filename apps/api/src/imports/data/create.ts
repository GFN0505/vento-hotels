// dataImport.create (spec: "User flow" 2): the file is read (CSV or the first sheet of an .xlsx),
// kept in the private bucket under imports/{organizationId}/{jobId} with its hash (purged after the
// undo window), and every row checked by its kind: fields, codes, duplicates, availability. Nothing
// changes until the person presses Import.
import { createHash } from 'node:crypto'
import {
  type CreateDataImportInput,
  createDataImportSchema,
  DATA_IMPORT_KIND_INFO,
  type DataImportJob,
  newId,
} from '@vento/shared'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { importJobs, importRows } from '../../db/schema/matching.ts'
import { ensureChart } from '../../ledger/chart.ts'
import { loadCompany } from '../../ledger/context.ts'
import { loadHotel } from '../../matching/context.ts'
import type { StorageProvider } from '../../providers/storage.ts'
import type { Access } from '../../tenancy/access.ts'
import { readGrid } from '../parse.ts'
import { sheetRows } from './cells.ts'
import { type DataJob, requireDataImport } from './context.ts'
import { dataImportNotFound } from './errors.ts'
import { KINDS } from './kinds/index.ts'
import { dataJobView } from './view.ts'

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'execute' | 'transaction'>

export async function createDataImport(
  db: Db,
  access: Access,
  storage: StorageProvider | undefined,
  raw: CreateDataImportInput,
): Promise<DataImportJob> {
  const input = createDataImportSchema.parse(raw)
  requireDataImport(access, input.kind)
  const hotel = await loadHotel(db, access, input.propertyId, { write: true })
  const bytes = Buffer.from(input.content, 'base64')
  const grid = readGrid(input.fileName, bytes)
  const rows = sheetRows(input.kind, grid)
  // The ledger kind reads the company's chart: made on first use, as Finance › Ledger does.
  if (input.kind === 'ledger_opening_balances') {
    const company = await loadCompany(db, access, hotel.entityId)
    await ensureChart(db, access.organizationId, company)
  }
  const checked = await KINDS[input.kind].check({ db, access, hotel, asOf: input.asOf }, rows)
  const id = newId()
  const fileHash = createHash('sha256').update(bytes).digest('hex')
  const fileKey = storage ? `imports/${access.organizationId}/${id}` : null
  if (storage && fileKey) await storage.put(fileKey, bytes, 'application/octet-stream')
  const errorCount = checked.filter((row) => row.status === 'invalid').length
  const job = await db.transaction(async (tx) => {
    const [made] = await tx
      .insert(importJobs)
      .values({
        id,
        organizationId: access.organizationId,
        propertyId: hotel.id,
        kind: input.kind,
        status: 'previewed',
        fileName: input.fileName,
        fileKey,
        fileHash,
        headers: grid.headers,
        rowCount: checked.length,
        validCount: checked.filter((row) => row.status === 'valid').length,
        errorCount,
        createdByMemberId: access.memberId,
        createdByName: access.userName,
      })
      .returning()
    if (!made) throw dataImportNotFound()
    for (let i = 0; i < checked.length; i += 500) {
      await tx.insert(importRows).values(
        checked.slice(i, i + 500).map((row) => ({
          organizationId: access.organizationId,
          jobId: id,
          rowNumber: row.rowNumber,
          raw: row.raw,
          normalized: row.normalized,
          status: row.status,
          errors: row.errors.length ? row.errors : null,
        })),
      )
    }
    // Counts and the kind only: never a cell (names and phones are guest data).
    await recordAudit(tx, access, {
      action: 'data_import.uploaded',
      entityType: 'import_job',
      entityId: id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        kind: input.kind,
        kindLabel: DATA_IMPORT_KIND_INFO[input.kind].label,
        fileHash,
        rows: checked.length,
        ready: checked.filter((row) => row.status === 'valid').length,
        alreadyInVento: checked.filter((row) => row.status === 'duplicate').length,
        problems: errorCount,
      },
    })
    return made as DataJob
  })
  return dataJobView(db, access, job)
}
