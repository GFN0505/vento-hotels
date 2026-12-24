// Round 2 N2: an in-house guest is never unassigned by Extend (or any change that keeps their room).
// When the guest's room is booked on a new night by an arriving booking, the guest keeps the room
// they're sleeping in and that booking moves to a free room of its own type for its whole stay,
// said plainly in the dialog ("Nwosu U. moves to 412"). With no such room free, the change is
// refused and the dialog says why. The quote suggests the room (read without a lock); the save
// moves it inside modify's transaction, under the rooms' locks (lock step 3, room ids in order)
// and the arriving stay's row lock, before the in-house stay takes the night (the exclusion
// constraint on stays is checked at once). Room types and inventory don't change: the arriving
// booking keeps its type, its price and its nights.
import { ORPCError } from '@orpc/server'
import { shortGuestName } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { AuditEvent } from '../../audit/record.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { busyRooms, type RoomRow, requireFits, roomConflict } from '../assign/room-check.ts'
import type { Reader, Tx } from '../context.ts'

type Scope = { organizationId: string; propertyId: string }

export type Incoming = {
  stayId: string
  reservationId: string
  reservationNumber: string
  guestName: string
  guestShort: string
  roomTypeId: string
  arrival: string
  departure: string
  adults: number
  children: number
  status: string
  roomId: string | null
  version: number
}

async function incomingStay(db: Reader, scope: Scope, stayId: string): Promise<Incoming | null> {
  const [row] = await db
    .select({
      stayId: stays.id,
      reservationId: stays.reservationId,
      reservationNumber: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomTypeId: stays.roomTypeId,
      arrival: stays.arrival,
      departure: stays.departure,
      adults: stays.adults,
      children: stays.children,
      status: stays.status,
      roomId: stays.roomId,
      version: stays.version,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.id, stayId),
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
      ),
    )
  if (!row) return null
  const { firstName, lastName, ...rest } = row
  return {
    ...rest,
    guestName: `${firstName} ${lastName}`,
    guestShort: shortGuestName(firstName, lastName),
  }
}

// The room of the arriving booking's type free for its whole stay, other than the in-house guest's
// room, nearest the kept room (its floor first, then by room number, 402 before 1001), or null.
export async function freeRoomForIncoming(
  db: Reader,
  scope: Scope,
  incoming: Pick<Incoming, 'stayId' | 'roomTypeId' | 'arrival' | 'departure'>,
  kept: { id: string; floor: number },
): Promise<{ id: string; number: string } | null> {
  const busy = await busyRooms(
    db,
    scope.propertyId,
    incoming.arrival,
    incoming.departure,
    incoming.stayId,
  )
  const candidates = await db
    .select({ id: rooms.id, number: rooms.number, floor: rooms.floor })
    .from(rooms)
    .where(
      and(
        eq(rooms.organizationId, scope.organizationId),
        eq(rooms.propertyId, scope.propertyId),
        eq(rooms.roomTypeId, incoming.roomTypeId),
        isNull(rooms.archivedAt),
      ),
    )
  const free = candidates
    .filter((r) => r.id !== kept.id && !busy.has(r.id))
    .sort(
      (a, b) =>
        Math.abs(a.floor - kept.floor) - Math.abs(b.floor - kept.floor) ||
        a.number.localeCompare(b.number, 'en', { numeric: true }),
    )
  const [first] = free
  return first ? { id: first.id, number: first.number } : null
}

// For the quote: who is in the way, and where they can go.
export async function suggestIncomingMove(
  db: Reader,
  scope: Scope,
  stayId: string,
  kept: { id: string; floor: number },
): Promise<{
  stayId: string
  reservationNumber: string
  guestShort: string
  toRoom: { id: string; number: string } | null
} | null> {
  const incoming = await incomingStay(db, scope, stayId)
  if (!incoming || incoming.status !== 'confirmed' || incoming.roomId !== kept.id) return null
  return {
    stayId: incoming.stayId,
    reservationNumber: incoming.reservationNumber,
    guestShort: incoming.guestShort,
    toRoom: await freeRoomForIncoming(db, scope, incoming, kept),
  }
}

const moveFailed = (message: string, code = 'INCOMING_NOT_MOVABLE') =>
  new ORPCError('CONFLICT', { message, data: { code } })

export type MovedIncoming = { incoming: Incoming; from: RoomRow; to: RoomRow }

// The save: the arriving stay, locked, moves from the kept room to `toRoom` (already locked by the
// caller with the kept room, in id order), checked free for its whole stay under that lock.
export async function moveIncoming(
  tx: Tx,
  scope: Scope,
  kept: RoomRow,
  to: RoomRow,
  stayId: string,
): Promise<MovedIncoming> {
  const [locked] = await tx
    .select({ id: stays.id })
    .from(stays)
    .where(and(eq(stays.id, stayId), eq(stays.organizationId, scope.organizationId)))
    .for('update')
  const incoming = locked ? await incomingStay(tx, scope, stayId) : null
  if (!incoming || incoming.status !== 'confirmed' || incoming.roomId !== kept.id) {
    throw moveFailed(
      `The booking in Room ${kept.number} changed. Check the dates again.`,
      'RESERVATION_CHANGED',
    )
  }
  if (to.id === kept.id || to.roomTypeId !== incoming.roomTypeId || to.archived) {
    throw moveFailed(
      `${incoming.guestShort} can't move to Room ${to.number}. Check the dates again.`,
    )
  }
  requireFits(to, incoming)
  const clash = await roomConflict(tx, to.id, incoming.arrival, incoming.departure, {
    stay: incoming.stayId,
  })
  if (clash) {
    throw moveFailed(
      `Room ${to.number} was just taken, so ${incoming.guestShort} can't move there. Check the dates again.`,
    )
  }
  await tx
    .update(stays)
    .set({ roomId: to.id, version: incoming.version + 1, updatedAt: new Date() })
    .where(
      and(
        eq(stays.id, incoming.stayId),
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
      ),
    )
  return { incoming, from: kept, to }
}

// The arriving booking's own trail: stay.room_moved on its reservation, saying why.
export function incomingMovedEvent(
  moved: MovedIncoming,
  context: {
    propertyId: string
    businessDate: string
    changeId: string
    forReservationNumber: string
    forGuestName: string
  },
): AuditEvent {
  const roomOf = (room: RoomRow) => ({
    id: room.id,
    number: room.number,
    roomTypeName: room.roomTypeName,
  })
  return {
    action: 'stay.room_moved',
    entityType: 'reservation',
    entityId: moved.incoming.reservationId,
    propertyId: context.propertyId,
    businessDate: context.businessDate,
    reason: `Room ${moved.from.number} kept for in-house guest ${context.forGuestName} (${context.forReservationNumber})`,
    before: { room: roomOf(moved.from) },
    after: {
      changeId: context.changeId,
      stayId: moved.incoming.stayId,
      reservationNumber: moved.incoming.reservationNumber,
      guestName: moved.incoming.guestName,
      arrival: moved.incoming.arrival,
      departure: moved.incoming.departure,
      source: 'in_house_extension',
      room: roomOf(moved.to),
    },
  }
}
