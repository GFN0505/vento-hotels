// Mark clean on the housekeeping board puts the room on Inspections, as an attendant's Done does
// (fix brief D49): the shift's assignment for the room is marked done; with no assignment, one is
// recorded as done by the person who marked it clean, so the inspector sees who
// said it was clean. Runs inside the room status change's transaction, after the hk-assign lock
// (taken before the room row, the order progress and assign use), and only when housekeeping is on.
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import type { Tx } from '../rooms/context.ts'
import type { Access } from '../tenancy/access.ts'

type Hotel = { id: string; businessDate: string }

// Taken before the room's row lock, so it can't cycle with an attendant's Done.
export async function holdShift(tx: Tx, access: Access, hotel: Hotel): Promise<boolean> {
  if (!access.features.includes('housekeeping') || !access.memberId) return false
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`hk-assign:${hotel.id}:${hotel.businessDate}`}, 0))`,
  )
  return true
}

export async function queueForInspection(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  room: { id: string; number: string },
  cleanedAt: Date,
): Promise<void> {
  const D = hotel.businessDate
  const [row] = await tx
    .select({ id: assignments.id, status: assignments.status })
    .from(assignments)
    .where(
      and(
        eq(assignments.organizationId, access.organizationId),
        eq(assignments.propertyId, hotel.id),
        eq(assignments.businessDate, D),
        eq(assignments.roomId, room.id),
      ),
    )
    .for('update')
  // Already waiting for an inspector, or passed.
  if (row && (row.status === 'done' || row.status === 'inspected')) return
  const now = new Date()
  if (row) {
    await tx
      .update(assignments)
      .set({ status: 'done', doneAt: cleanedAt, dndAt: null, updatedAt: now })
      .where(eq(assignments.id, row.id))
  } else {
    const [type] = await tx
      .select({ credits: roomTypes.cleaningCredits })
      .from(rooms)
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .where(eq(rooms.id, room.id))
    await tx.insert(assignments).values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      businessDate: D,
      roomId: room.id,
      attendantMemberId: access.memberId,
      credits: type?.credits ?? '1.0',
      assignedByMemberId: access.memberId,
      assignedAt: now,
      status: 'done',
      doneAt: cleanedAt,
    })
  }
  await recordAudit(tx, access, {
    action: 'room.cleaning_done',
    entityType: 'room',
    entityId: room.id,
    propertyId: hotel.id,
    businessDate: D,
    before: { number: room.number, assignmentStatus: row?.status ?? null },
    after: {
      number: room.number,
      assignmentStatus: 'done',
      occurredAt: cleanedAt.toISOString(),
      // Marked clean on the board, not by an attendant's Done.
      markedClean: true,
    },
  })
}

// Mark dirty on the board, or Undo of its Mark clean (owner, 23 Dec: back to the attendant): a done
// or inspected room comes off Inspections. One recorded by whoever marked it clean (D49) is
// removed; an attendant's assignment goes back to to do on their list. What happened is returned
// for the room status change's audit event.
export async function reopenOnDirty(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  roomId: string,
): Promise<Record<string, unknown> | null> {
  const [row] = await tx
    .select({
      id: assignments.id,
      status: assignments.status,
      attendantId: assignments.attendantMemberId,
      attendantName: users.name,
      assignedBy: assignments.assignedByMemberId,
      startedAt: assignments.startedAt,
      doneAt: assignments.doneAt,
    })
    .from(assignments)
    .innerJoin(members, eq(members.id, assignments.attendantMemberId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(assignments.organizationId, access.organizationId),
        eq(assignments.propertyId, hotel.id),
        eq(assignments.businessDate, hotel.businessDate),
        eq(assignments.roomId, roomId),
      ),
    )
    .for('update', { of: assignments })
  if (!row || (row.status !== 'done' && row.status !== 'inspected')) return null
  const recorded = {
    id: row.id,
    attendantId: row.attendantId,
    attendantName: row.attendantName,
    from: row.status,
    doneAt: row.doneAt?.toISOString() ?? null,
  }
  if (row.assignedBy === row.attendantId && row.startedAt === null) {
    await tx.delete(assignments).where(eq(assignments.id, row.id))
    return { ...recorded, removed: true }
  }
  await tx
    .update(assignments)
    .set({
      status: 'pending',
      startedAt: null,
      doneAt: null,
      dndAt: null,
      updatedAt: new Date(),
    })
    .where(eq(assignments.id, row.id))
  return { ...recorded, to: 'pending' }
}
