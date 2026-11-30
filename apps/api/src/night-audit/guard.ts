// While a night audit run is actively posting, the hotel refuses anything that changes who sleeps
// in the house on the business date being closed (spec: "While a run is posting or interrupted"):
// check-in, walk-in, check-out and its reversal, check-in reversal, no-show, modify or cancel of a
// stay with a night on or before it, room moves and new bookings arriving on it. Called after the
// hotel row is held FOR SHARE, so it sees a run whose start committed before (start takes the row
// FOR UPDATE), and no run can start until this transaction ends. Payments and charges don't call it.
import { and, eq, gt } from 'drizzle-orm'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import type { Reader } from '../folios/context.ts'
import { closing } from './errors.ts'

// A run still `posting` that hasn't moved for this long lost its worker.
export const STALE_MS = 10 * 60 * 1000

export async function requireNotClosing(
  db: Reader,
  hotel: { id: string; businessDate: string },
  touchesBusinessDate = true,
): Promise<void> {
  if (!touchesBusinessDate) return
  const [run] = await db
    .select({ id: nightAuditRuns.id })
    .from(nightAuditRuns)
    .where(
      and(
        eq(nightAuditRuns.propertyId, hotel.id),
        eq(nightAuditRuns.businessDate, hotel.businessDate),
        // Only while actively posting: a stopped run (or one whose worker died) doesn't hold the
        // desk; Resume re-scans and the roll re-checks under the hotel lock (decision 0033's key
        // keeps every night charged once).
        eq(nightAuditRuns.status, 'posting'),
        gt(nightAuditRuns.updatedAt, new Date(Date.now() - STALE_MS)),
      ),
    )
  if (run) throw closing(hotel.businessDate)
}
