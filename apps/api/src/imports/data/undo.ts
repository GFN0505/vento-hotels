// dataImport.undoPlan and .undo (spec: "User flow" 4, design ImportUndo): within 24 hours, with a
// reason and a personal sign-in. In one transaction, with the job and the hotel held, every row the
// import applied is assessed: what nobody has used since is removed (undo-records.ts), the rest is
// kept and listed with why. The plan is the same assessment without the removal, for the dialog.
import {
  clockAt,
  DATA_IMPORT_KIND_INFO,
  type DataImportJob,
  type DataImportUndoPlan,
  IMPORT_UNDO_HOURS,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { importJobs, importRows } from '../../db/schema/matching.ts'
import { loadHotel } from '../../matching/context.ts'
import { holdBookingHotel } from '../../reservations/context.ts'
import type { Access } from '../../tenancy/access.ts'
import { type DataJob, loadDataJob, requireDataImport } from './context.ts'
import { notApplied, undoExpired } from './errors.ts'
import type { Created, Tx } from './kinds/types.ts'
import { assessRow, moneyTotal, removeRow, type UndoContext } from './undo-records.ts'
import { type DataResult, dataJobView } from './view.ts'

async function appliedRows(tx: Tx, jobId: string) {
  return tx
    .select({ id: importRows.id, rowNumber: importRows.rowNumber, created: importRows.created })
    .from(importRows)
    .where(and(eq(importRows.jobId, jobId), eq(importRows.status, 'applied')))
    .orderBy(asc(importRows.rowNumber))
}

function requireWithin(job: DataJob, timeZone: string) {
  if (job.status !== 'applied' || !job.appliedAt) throw notApplied()
  if (Date.now() - job.appliedAt.getTime() > IMPORT_UNDO_HOURS * 3600_000) {
    throw undoExpired(
      `at ${clockAt(job.appliedAt, timeZone)} on ${job.appliedAt.toISOString().slice(0, 10)}`,
    )
  }
}

const MONEY_KINDS = new Set(['reservations', 'opening_balances', 'ledger_opening_balances'])

export async function dataUndoPlan(
  db: Database,
  access: Access,
  input: { jobId: string },
): Promise<DataImportUndoPlan> {
  const job = await loadDataJob(db, access, input.jobId)
  requireDataImport(access, job.kind)
  const hotel = await loadHotel(db, access, job.propertyId)
  requireWithin(job, hotel.timeZone)
  // A read in a transaction that is rolled back: the assessment locks rows it would remove.
  return db
    .transaction(async (tx) => {
      const c: UndoContext = {
        tx,
        access,
        hotel,
        jobId: job.id,
        appliedAt: job.appliedAt as Date,
        reason: '',
      }
      const kept: { row: number; message: string }[] = []
      const money: string[] = []
      let removed = 0
      for (const row of await appliedRows(tx, job.id)) {
        const assessed = await assessRow(c, (row.created ?? []) as Created[])
        if (assessed.keep) kept.push({ row: row.rowNumber, message: assessed.keep })
        else {
          removed++
          if (assessed.money) money.push(assessed.money)
        }
      }
      throw new PlanReady({
        removed,
        kept,
        money: MONEY_KINDS.has(job.kind) ? moneyTotal(money) : null,
      })
    })
    .catch((error) => {
      if (error instanceof PlanReady) return error.plan
      throw error
    })
}

// Thrown to roll the assessment's transaction back with its answer.
class PlanReady extends Error {
  readonly plan: DataImportUndoPlan
  constructor(plan: DataImportUndoPlan) {
    super('plan ready')
    this.plan = plan
  }
}

export async function undoDataImport(
  db: Database,
  access: Access,
  input: { idempotencyKey: string; jobId: string; reason: string },
): Promise<DataImportJob> {
  const found = await loadDataJob(db, access, input.jobId)
  requireDataImport(access, found.kind)
  const hotel = await loadHotel(db, access, found.propertyId, { write: true })
  const reason = input.reason.trim()
  const job = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(importJobs)
      .where(eq(importJobs.id, found.id))
      .for('update')
    if (!locked) throw notApplied()
    if (locked.status === 'undone') return locked as DataJob
    requireWithin(locked as DataJob, hotel.timeZone)
    // Reservations release nights: the hotel first, in the booking service's lock order.
    if (found.kind === 'reservations') await holdBookingHotel(tx, access, hotel.id)
    const c: UndoContext = {
      tx,
      access,
      hotel,
      jobId: locked.id,
      appliedAt: locked.appliedAt as Date,
      reason,
    }
    const kept: { row: number; message: string }[] = []
    let removed = 0
    for (const row of await appliedRows(tx, locked.id)) {
      const records = (row.created ?? []) as Created[]
      const assessed = await assessRow(c, records)
      const stayed = assessed.keep ?? (await removeRow(c, records))
      if (stayed) {
        kept.push({ row: row.rowNumber, message: stayed })
        continue
      }
      removed++
      await tx.update(importRows).set({ status: 'undone' }).where(eq(importRows.id, row.id))
    }
    const result = {
      ...((locked.result as DataResult | null) ?? { summary: [] }),
      undo: { removed, kept },
    }
    const [undone] = await tx
      .update(importJobs)
      .set({
        status: 'undone',
        undoneAt: new Date(),
        undoReason: reason,
        undoneByName: access.userName,
        result,
      })
      .where(eq(importJobs.id, locked.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'data_import.undone',
      entityType: 'import_job',
      entityId: locked.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason,
      after: {
        kind: found.kind,
        kindLabel: DATA_IMPORT_KIND_INFO[found.kind].label,
        removed,
        kept: kept.length,
        keptRows: kept.map((k) => k.row),
        importedBy: locked.createdByName,
      },
    })
    return (undone ?? locked) as DataJob
  })
  return dataJobView(db, access, job)
}
