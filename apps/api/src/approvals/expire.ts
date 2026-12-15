// The approvals.expire job (every minute): stores as expired every open approval past its time or
// its business date, clears its draft and writes one approval.expired system event each. Idempotent
// (only open rows move), and reads never depend on its timing: they compare the time themselves.
// Night audit (brick 13) runs the same before rolling a hotel's date. An expired stock count
// request cancels its count in the same transaction ("Approval expired"), so the store isn't stuck.
import { and, asc, eq, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { approvals } from '../db/schema/approvals.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import { purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stockCounts } from '../db/schema/stores.ts'
import { properties } from '../db/schema/tenancy.ts'
import { expireRun } from '../payroll/approve.ts'
import { expireOrder } from '../purchase-orders/orders.ts'
import { expireCount } from '../stores/count.ts'

export async function expireApprovals(db: Database, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const due = and(
      inArray(approvals.status, ['pending', 'approved']),
      isNull(approvals.usedAt),
      or(
        lte(approvals.expiresAt, now),
        // A journal's or credit note's approval waits its own days, not the hotel's business date
        // (stage 5 bricks 1 and 3), and so do a bill's and a stock count's (bricks 6 and 9).
        and(
          notInArray(approvals.kind, [
            'manual_journal',
            'credit_note',
            'bill',
            'stock_count',
            'purchase_order',
            'payroll_run',
          ]),
          sql`exists (select 1 from ${properties} where ${properties.id} = ${approvals.propertyId} and ${ne(properties.businessDate, approvals.businessDate)})`,
        ),
      ),
    )
    // Stock counts first, as their answers lock them (the count, then the approval), skipping any
    // an approver holds: that request is left for next minute rather than expired under them.
    const counts = await tx
      .select({ id: stockCounts.id, approvalId: stockCounts.approvalId })
      .from(stockCounts)
      .innerJoin(approvals, eq(approvals.id, stockCounts.approvalId))
      .where(and(due, eq(approvals.kind, 'stock_count')))
      .orderBy(asc(stockCounts.id))
      .for('update', { of: stockCounts, skipLocked: true })
    const heldCounts = new Map(counts.map((c) => [c.approvalId, c.id]))
    // Purchase orders the same way (brick 10): an expired request makes the order a draft again.
    const orders = await tx
      .select({ id: purchaseOrders.id, approvalId: purchaseOrders.approvalId })
      .from(purchaseOrders)
      .innerJoin(approvals, eq(approvals.id, purchaseOrders.approvalId))
      .where(and(due, eq(approvals.kind, 'purchase_order')))
      .orderBy(asc(purchaseOrders.id))
      .for('update', { of: purchaseOrders, skipLocked: true })
    const heldOrders = new Map(orders.map((o) => [o.approvalId, o.id]))
    // Payroll runs too (brick 13): an expired request makes the run a draft again.
    const runs = await tx
      .select({ id: payrollRuns.id, approvalId: payrollRuns.approvalId })
      .from(payrollRuns)
      .innerJoin(approvals, eq(approvals.id, payrollRuns.approvalId))
      .where(and(due, eq(approvals.kind, 'payroll_run')))
      .orderBy(asc(payrollRuns.id))
      .for('update', { of: payrollRuns, skipLocked: true })
    const heldRuns = new Map(runs.map((r) => [r.approvalId, r.id]))
    // In id order, skipping rows a booking holds: the job never waits on a booking (it gets them
    // next minute if still unused), and never locks in an order a booking could cross.
    const ids = (
      await tx
        .select({ id: approvals.id, kind: approvals.kind })
        .from(approvals)
        .where(due)
        .orderBy(asc(approvals.id))
        .for('update', { skipLocked: true })
    )
      .filter((row) => row.kind !== 'stock_count' || heldCounts.has(row.id))
      .filter((row) => row.kind !== 'purchase_order' || heldOrders.has(row.id))
      .filter((row) => row.kind !== 'payroll_run' || heldRuns.has(row.id))
      .map((row) => row.id)
    if (ids.length === 0) return 0
    const expired = await tx
      .update(approvals)
      .set({ status: 'expired', draft: null, updatedAt: now })
      .where(and(inArray(approvals.id, ids), due))
      .returning({
        id: approvals.id,
        organizationId: approvals.organizationId,
        propertyId: approvals.propertyId,
        // The status before this update is gone; an answered row was approved, else pending.
        answeredAt: approvals.answeredAt,
        requestedAt: approvals.requestedAt,
        requesterName: approvals.requesterName,
        approverName: approvals.approverName,
        businessDate: approvals.businessDate,
        value: approvals.value,
      })
    for (const row of expired) {
      const countId = heldCounts.get(row.id)
      if (countId) await expireCount(tx, row.organizationId, countId)
      const orderId = heldOrders.get(row.id)
      if (orderId) await expireOrder(tx, row.organizationId, orderId)
      const runId = heldRuns.get(row.id)
      if (runId) await expireRun(tx, row.organizationId, runId)
      await recordSystemAudit(
        tx,
        row.organizationId,
        {
          action: 'approval.expired',
          entityType: 'approval',
          entityId: row.id,
          propertyId: row.propertyId,
          after: {
            approvalId: row.id,
            was: row.answeredAt ? 'approved' : 'pending',
            askedAt: row.requestedAt.toISOString(),
            requesterName: row.requesterName,
            approverName: row.approverName,
            value: row.value,
            businessDate: row.businessDate,
          },
        },
        'Approvals',
      )
    }
    return expired.length
  })
}

// Used by tests: an approval's stored status.
export async function storedStatus(db: Database, id: string) {
  const [row] = await db
    .select({ status: approvals.status, draft: approvals.draft })
    .from(approvals)
    .where(eq(approvals.id, id))
  return row
}
