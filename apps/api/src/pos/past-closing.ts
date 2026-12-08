// Stage 3 brick 8 (plan ⚑ 7): a bill still open after its outlet's closing time is an exception for
// the owner's daily report, whenever it is closed. Night audit can't run while a bill is open, so the
// exception is written when the bill closes (paid or posted to room), once, on the business date the
// bill was opened. "Closes at" before 06:00 means after midnight, on the day after.
import { addDays, instantAt } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { type posChecks, posOutlets } from '../db/schema/pos.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

type Hotel = { id: string; timeZone: string; live: boolean }

export async function noteIfPastClosing(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  check: typeof posChecks.$inferSelect,
  closedAt: Date,
  how: 'paid' | 'posted_to_room',
) {
  const [outlet] = await tx
    .select({ name: posOutlets.name, closesAt: posOutlets.closesAt })
    .from(posOutlets)
    .where(eq(posOutlets.id, check.outletId))
  if (!outlet) return
  const day = outlet.closesAt < '06:00' ? addDays(check.businessDate, 1) : check.businessDate
  if (closedAt <= instantAt(day, outlet.closesAt, hotel.timeZone)) return
  await recordAudit(tx, access, {
    action: 'pos_check.closed_past_closing',
    entityType: 'pos_check',
    entityId: check.id,
    propertyId: hotel.id,
    businessDate: check.businessDate,
    after: {
      number: check.number,
      outlet: outlet.name,
      closesAt: outlet.closesAt,
      closedAt: closedAt.toISOString(),
      how,
      exception: 'pos_bill_open_past_closing',
      liveProperty: hotel.live,
    },
  })
}
