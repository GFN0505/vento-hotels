// housekeeping.assign (spec: docs/specs/stage-2-assign-rooms.md): give rooms to an attendant for
// this shift (the hotel's business date), or take them off whoever has them. Only pending
// assignments move: once an attendant has started a room it stays theirs. One transaction, holding
// the hotel (so night audit can't roll the date meanwhile) and serialised per hotel and shift, so
// two supervisors assigning at once can't both insert a room. Repeating a call changes nothing and
// records nothing, which makes it safe to resend.
import { ORPCError } from '@orpc/server'
import {
  type AssignRoomsInput,
  type AssignRoomsResult,
  assignRoomsInputSchema,
  compareRoomNumbers,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { type AuditEvent, recordAuditMany } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { holdBookingHotel, type Tx } from '../reservations/context.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'
import { hotelAttendants } from './attendants.ts'

export const ASSIGN_ONLY =
  'Only housekeeping supervisors and managers can assign rooms. Ask your supervisor.'

// "Grace A."
export const shortName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/)
  const last = rest.at(-1)
  return last ? `${first} ${last.slice(0, 1)}.` : (first ?? name)
}

async function attendantFor(
  tx: Tx,
  access: Access,
  hotel: { id: string; name: string },
  id: string,
) {
  const found = (
    await hotelAttendants(tx, { organizationId: access.organizationId, propertyId: hotel.id })
  ).find((attendant) => attendant.id === id)
  if (found) return found
  const [member] = await tx
    .select({ name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.id, id), eq(members.organizationId, access.organizationId)))
  throw new ORPCError('NOT_FOUND', {
    message: member
      ? `${member.name} isn't a room attendant at ${hotel.name}.`
      : "We couldn't find that person. Refresh the board.",
    data: { code: 'NOT_AN_ATTENDANT' },
  })
}

export async function assignRooms(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: AssignRoomsInput,
): Promise<AssignRoomsResult> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.assign', ASSIGN_ONLY)
  const ask = assignRoomsInputSchema.parse(input)
  const roomIds = [...new Set(ask.roomIds)]
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const D = hotel.businessDate
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`hk-assign:${hotel.id}:${D}`}, 0))`,
    )
    const attendant = ask.attendantId
      ? await attendantFor(tx, access, hotel, ask.attendantId)
      : null

    const picked = await tx
      .select({ id: rooms.id, number: rooms.number, credits: roomTypes.cleaningCredits })
      .from(rooms)
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .where(
        and(
          eq(rooms.organizationId, access.organizationId),
          eq(rooms.propertyId, hotel.id),
          inArray(rooms.id, roomIds),
          sql`${rooms.archivedAt} is null`,
        ),
      )
    if (picked.length !== roomIds.length) {
      throw new ORPCError('NOT_FOUND', {
        message: "We couldn't find some of those rooms. Refresh the board and try again.",
      })
    }
    const current = await tx
      .select({
        id: assignments.id,
        roomId: assignments.roomId,
        status: assignments.status,
        attendantId: assignments.attendantMemberId,
        attendantName: users.name,
      })
      .from(assignments)
      .innerJoin(members, eq(members.id, assignments.attendantMemberId))
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(assignments.organizationId, access.organizationId),
          eq(assignments.propertyId, hotel.id),
          eq(assignments.businessDate, D),
          inArray(assignments.roomId, roomIds),
        ),
      )
    const had = new Map(current.map((row) => [row.roomId, row]))

    // A started room stays with its attendant: refuse the whole change, naming the rooms.
    const started = picked
      .filter((room) => {
        const row = had.get(room.id)
        return row && row.status !== 'pending' && row.attendantId !== attendant?.id
      })
      .sort((a, b) => compareRoomNumbers(a.number, b.number))
    if (started.length) {
      const first = started[0]
      const who = first ? had.get(first.id)?.attendantName : undefined
      const list = started.map((room) => room.number).join(', ')
      throw new ORPCError('CONFLICT', {
        message:
          started.length === 1
            ? `${list} is already being cleaned by ${shortName(who ?? 'someone')}. Leave it out and try again.`
            : `${list} are already being cleaned. Leave them out and try again.`,
        data: { code: 'ASSIGNMENT_STARTED', rooms: started.map((room) => room.number) },
      })
    }

    const now = new Date()
    const events: AuditEvent[] = []
    const previous: AssignRoomsResult['previous'] = []
    for (const room of picked) {
      const row = had.get(room.id)
      if ((row?.attendantId ?? null) === (attendant?.id ?? null)) continue
      previous.push({ roomId: room.id, attendantId: row?.attendantId ?? null })
      const before = {
        number: room.number,
        attendantId: row?.attendantId ?? null,
        attendantName: row?.attendantName ?? null,
      }
      if (attendant) {
        if (row) {
          await tx
            .update(assignments)
            .set({
              attendantMemberId: attendant.id,
              credits: room.credits,
              assignedByMemberId: access.memberId,
              assignedAt: now,
            })
            // Pending only: brick 3's Start must take the same hk-assign lock, and this guards it too.
            .where(and(eq(assignments.id, row.id), eq(assignments.status, 'pending')))
        } else {
          await tx.insert(assignments).values({
            organizationId: access.organizationId,
            propertyId: hotel.id,
            businessDate: D,
            roomId: room.id,
            attendantMemberId: attendant.id,
            credits: room.credits,
            assignedByMemberId: access.memberId,
            assignedAt: now,
          })
        }
        events.push({
          action: 'room.assigned',
          entityType: 'room',
          entityId: room.id,
          propertyId: hotel.id,
          businessDate: D,
          before,
          after: {
            number: room.number,
            attendantId: attendant.id,
            attendantName: attendant.name,
            credits: room.credits,
            shift: D,
          },
        })
      } else if (row) {
        await tx
          .delete(assignments)
          .where(and(eq(assignments.id, row.id), eq(assignments.status, 'pending')))
        events.push({
          action: 'room.unassigned',
          entityType: 'room',
          entityId: room.id,
          propertyId: hotel.id,
          businessDate: D,
          before,
          after: { number: room.number, attendantId: null, attendantName: null, shift: D },
        })
      }
    }
    await recordAuditMany(tx, access, events)
    return { changed: events.length, attendantName: attendant?.name ?? null, previous }
  })
}
