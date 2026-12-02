// Room credits per room type (spec: docs/specs/stage-2-assign-rooms.md) and, from brick 3, each
// type's checklists (checklists.ts): Housekeeping settings. Read by whoever assigns rooms or sets
// up rooms; changed with housekeeping.assign. Credits apply to rooms assigned from then on.
import { ORPCError } from '@orpc/server'
import {
  type BoardInput,
  boardInputSchema,
  type Credits,
  creditsSchema,
  type RoomCredits,
  type SetRoomCreditsInput,
  setRoomCreditsInputSchema,
} from '@vento/shared'
import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { holdBookingHotel, loadBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'
import { ASSIGN_ONLY } from './assign.ts'
import { checklistsFor } from './checklists.ts'

const asCredits = (value: string): Credits => creditsSchema.parse(Number(value).toFixed(1))

export async function getRoomCredits(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
): Promise<RoomCredits> {
  requireFeature(access, 'housekeeping')
  if (!can(access, 'housekeeping.assign') && !can(access, 'rooms.setup')) {
    throw new ORPCError('FORBIDDEN', { message: ASSIGN_ONLY })
  }
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const [types, counts] = await Promise.all([
    db
      .select({
        id: roomTypes.id,
        code: roomTypes.code,
        name: roomTypes.name,
        credits: roomTypes.cleaningCredits,
      })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.organizationId, access.organizationId),
          eq(roomTypes.propertyId, hotel.id),
          isNull(roomTypes.archivedAt),
        ),
      )
      .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name)),
    db
      .select({ roomTypeId: rooms.roomTypeId, rooms: count() })
      .from(rooms)
      .where(
        and(
          eq(rooms.organizationId, access.organizationId),
          eq(rooms.propertyId, hotel.id),
          isNull(rooms.archivedAt),
        ),
      )
      .groupBy(rooms.roomTypeId),
  ])
  const roomsOf = new Map(counts.map((row) => [row.roomTypeId, row.rooms]))
  const lists = await checklistsFor(
    db,
    { organizationId: access.organizationId, propertyId: hotel.id },
    types.map((type) => type.id),
  )
  return {
    hotel: { id: hotel.id, name: hotel.name },
    canEdit: can(access, 'housekeeping.assign') && !access.deviceId,
    roomTypes: types.map((type) => ({
      ...type,
      credits: asCredits(type.credits),
      rooms: roomsOf.get(type.id) ?? 0,
      checklists: lists.get(type.id) ?? {
        departure: [],
        stayover: [],
        standard: { departure: true, stayover: true },
      },
    })),
  }
}

export async function setRoomCredits(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: SetRoomCreditsInput,
): Promise<{ roomTypeId: string; credits: Credits }> {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.assign', ASSIGN_ONLY)
  // A setting, so it needs a personal sign-in like every other (assigning works with a PIN).
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'Room credits need your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
  const ask = setRoomCreditsInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const where = and(
      eq(roomTypes.id, ask.roomTypeId),
      eq(roomTypes.organizationId, access.organizationId),
      eq(roomTypes.propertyId, hotel.id),
      isNull(roomTypes.archivedAt),
    )
    const [type] = await tx
      .select({ name: roomTypes.name, credits: roomTypes.cleaningCredits })
      .from(roomTypes)
      .where(where)
      .for('update')
    if (!type) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that room type." })
    const before = asCredits(type.credits)
    if (before === ask.credits) return { roomTypeId: ask.roomTypeId, credits: before }
    await tx.update(roomTypes).set({ cleaningCredits: ask.credits }).where(where)
    await recordAudit(tx, access, {
      action: 'room_type.credits_changed',
      entityType: 'room_type',
      entityId: ask.roomTypeId,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { name: type.name, credits: before },
      after: { name: type.name, credits: ask.credits },
    })
    return { roomTypeId: ask.roomTypeId, credits: ask.credits }
  })
}
