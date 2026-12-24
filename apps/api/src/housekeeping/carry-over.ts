// Round 2 (D49): Inspections is worked out from room status. A room clean and not inspected with no
// assignment this shift (marked clean before the D49 fix, or cleaned on a shift night audit has
// since closed) gets one when Inspections is read, done by whoever marked it clean, at that time,
// so the inspector can pass it or send it back like any other. Audited as `room.inspection_queued`, with no cleaning credits. Backfilled on read rather than by a
// one-off step because the second cause recurs every business date. One transaction under the
// shift lock assigning takes, and the shift's unique room key makes a second reader's insert a
// no-op. Recorded by the marker, as Mark clean on the board does (queue-clean.ts), so Mark dirty
// takes it off Inspections again.
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import type { Reader } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { holdShift } from './queue-clean.ts'

type Hotel = { id: string; businessDate: string }

// Clean rooms with nobody's assignment this shift, and who marked them clean.
function uncarried(db: Reader, access: Access, hotel: Hotel) {
  return (
    db
      .select({
        id: rooms.id,
        number: rooms.number,
        by: rooms.housekeepingStatusByMemberId,
        byName: rooms.housekeepingStatusByName,
        at: rooms.housekeepingStatusAt,
        credits: roomTypes.cleaningCredits,
      })
      .from(rooms)
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      // The marker still works here (an attendant is a member).
      .innerJoin(members, eq(members.id, rooms.housekeepingStatusByMemberId))
      .leftJoin(
        assignments,
        and(
          eq(assignments.propertyId, rooms.propertyId),
          eq(assignments.roomId, rooms.id),
          eq(assignments.businessDate, hotel.businessDate),
        ),
      )
      .where(
        and(
          eq(rooms.organizationId, access.organizationId),
          eq(rooms.propertyId, hotel.id),
          isNull(rooms.archivedAt),
          eq(rooms.housekeepingStatus, 'clean'),
          isNotNull(rooms.housekeepingStatusByMemberId),
          isNull(assignments.id),
        ),
      )
  )
}

export async function carryOverClean(
  db: Pick<Database, 'select' | 'transaction'>,
  access: Access,
  hotel: Hotel,
): Promise<void> {
  // Most reads find nothing to do: only then take the lock.
  if ((await uncarried(db, access, hotel)).length === 0) return
  await db.transaction(async (tx) => {
    if (!(await holdShift(tx, access, hotel))) return
    const found = await uncarried(tx, access, hotel)
    const now = new Date()
    for (const room of found) {
      const by = room.by
      if (!by) continue
      const cleanedAt = room.at ?? now
      const [made] = await tx
        .insert(assignments)
        .values({
          organizationId: access.organizationId,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          roomId: room.id,
          attendantMemberId: by,
          // Nobody cleaned it this shift: no credits, so no attendant's load or board total counts
          // the room twice, or once more each night it waits.
          credits: '0.0',
          assignedByMemberId: by,
          assignedAt: now,
          status: 'done',
          doneAt: cleanedAt,
        })
        .onConflictDoNothing()
        .returning({ id: assignments.id })
      if (!made) continue
      // Its own action, so cleaning counts by person and by date stay those of real cleans. The
      // actor is whoever's read put it on the list, marked as such; the cleaner is in `after`.
      await recordAudit(tx, access, {
        action: 'room.inspection_queued',
        entityType: 'room',
        entityId: room.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { number: room.number, assignmentStatus: null },
        after: {
          number: room.number,
          assignmentStatus: 'done',
          cleanedAt: cleanedAt.toISOString(),
          cleanedByMemberId: by,
          cleanedByName: room.byName,
          queuedOn: 'inspections_read',
        },
      })
    }
  })
}
