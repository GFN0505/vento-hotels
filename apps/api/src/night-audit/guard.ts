// While a night audit run is posting or stopped, the hotel refuses anything that changes who sleeps
// in the house on the business date being closed (spec: "While a run is posting or interrupted"):
// check-in, walk-in, check-out and its reversal, check-in reversal, no-show, modify or cancel of a
// stay with a night on or before it, room moves and new bookings arriving on it. Called after the
// hotel row is held FOR SHARE, so it sees a run whose start committed before (start takes the row
// FOR UPDATE), and no run can start until this transaction ends. Payments and charges don't call it.
import { and, eq, inArray } from 'drizzle-orm'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import type { Reader } from '../folios/context.ts'
import { closing } from './errors.ts'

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
        inArray(nightAuditRuns.status, ['posting', 'interrupted']),
      ),
    )
  if (run) throw closing(hotel.businessDate)
}
