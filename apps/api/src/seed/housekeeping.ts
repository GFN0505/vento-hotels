// Housekeeping in the demo (Stage 2 brick 2, stage-2-assign-rooms.md): room credits per room type
// at every hotel, and the morning of room-attendant-shift.md at Kora Victoria Island: Grace gave
// Blessing her 8 rooms on floors 4 and 5 at 06:45. Peter Eko has none yet, so a reviewer can give
// him a floor.
import { formatRateDate, instantAt } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { assignRooms } from '../housekeeping/assign.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

// The workload of one clean, by room type code (a suite takes about twice a standard room).
const CREDITS: Record<string, string> = { STQ: '1.0', DLK: '1.0', EXK: '1.5', JRS: '2.0' }

// Blessing's rooms (room-attendant-shift.md, setting).
const BLESSING_ROOMS = ['502', '404', '403', '504', '405', '402', '503', '401']

export async function seedHousekeeping(
  tx: Tx,
  context: {
    organizationId: string
    businessDate: string
    vi: string
    seedStartedAt: Date
    grace: Access
    blessingMemberId: string
  },
): Promise<string[]> {
  for (const [code, credits] of Object.entries(CREDITS)) {
    await tx
      .update(roomTypes)
      .set({ cleaningCredits: credits })
      .where(and(eq(roomTypes.organizationId, context.organizationId), eq(roomTypes.code, code)))
  }
  const picked = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(
      and(
        eq(rooms.organizationId, context.organizationId),
        eq(rooms.propertyId, context.vi),
        inArray(rooms.number, BLESSING_ROOMS),
      ),
    )
  if (picked.length !== BLESSING_ROOMS.length) throw new Error("The demo needs Blessing's rooms")
  await assignRooms(tx, context.grace, {
    propertyId: context.vi,
    roomIds: picked.map((room) => room.id),
    attendantId: context.blessingMemberId,
  })
  // 06:45, or now when the seed runs earlier in the day.
  const at = instantAt(context.businessDate, '06:45', 'Africa/Lagos')
  await tx
    .update(assignments)
    .set({ assignedAt: new Date(Math.min(at.getTime(), context.seedStartedAt.getTime())) })
    .where(
      and(
        eq(assignments.propertyId, context.vi),
        eq(assignments.businessDate, context.businessDate),
      ),
    )
  return [
    `Housekeeping ${formatRateDate(context.businessDate, false)}: Blessing has 8 rooms on floors 4–5; as Grace, select floor 6's dirty rooms and assign them to Peter Eko`,
  ]
}
