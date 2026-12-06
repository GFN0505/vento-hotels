// roomChecks.due (spec flow 1–2): the room checks a person can do now at a hotel. The current check
// time (due from its time, late 30 minutes after, until the next time), and their floors: the floors
// of their rooms this shift, or every floor with rooms assigned for someone who assigns rooms. Each
// floor's rooms (none out of order tonight), and whether it was sent for this time already. Also the
// late checks the housekeeping board shows supervisors and GMs.
import {
  type BoardInput,
  boardInputSchema,
  compareRoomNumbers,
  currentSlot,
  type DueChecks,
} from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { roomChecks } from '../db/schema/room-checks.ts'
import { loadBookingHotel, type Reader } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { assignedFloors, checkTimesOf, requireCheck, roomsToCheck, type Scope } from './context.ts'

// Who sent each floor's check for a check time, first one first.
async function sentFloors(db: Reader, scope: Scope, date: string, time: string) {
  const rows = await db
    .select({ floor: roomChecks.floor, byName: roomChecks.byName, at: roomChecks.receivedAt })
    .from(roomChecks)
    .where(
      and(
        eq(roomChecks.organizationId, scope.organizationId),
        eq(roomChecks.propertyId, scope.propertyId),
        eq(roomChecks.checkDate, date),
        eq(roomChecks.slot, time),
      ),
    )
    .orderBy(asc(roomChecks.receivedAt))
  const out = new Map<number, { byName: string; at: Date }>()
  for (const row of rows) if (!out.has(row.floor)) out.set(row.floor, row)
  return out
}

export async function getDueChecks(
  db: Reader,
  access: Access,
  input: BoardInput,
  now = new Date(),
): Promise<DueChecks> {
  requireCheck(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const times = await checkTimesOf(db, scope)
  const slot = currentSlot(times, now, hotel.timeZone)
  const view = { hotel: { id: hotel.id, name: hotel.name, timeZone: hotel.timeZone }, times, slot }
  if (!slot) return { ...view, floors: [] }
  const floors = await assignedFloors(
    db,
    scope,
    hotel.businessDate,
    can(access, 'housekeeping.assign') ? undefined : access.memberId,
  )
  const [rooms, sent] = await Promise.all([
    roomsToCheck(db, scope, hotel.businessDate, floors),
    sentFloors(db, scope, slot.date, slot.time),
  ])
  return {
    ...view,
    floors: floors
      .map((floor) => {
        const done = sent.get(floor)
        return {
          floor,
          rooms: rooms
            .filter((room) => room.floor === floor)
            .sort((a, b) => compareRoomNumbers(a.number, b.number))
            .map(({ id, number }) => ({ id, number })),
          sent: done ? { byName: done.byName, at: done.at.toISOString() } : null,
        }
      })
      .filter((floor) => floor.rooms.length > 0),
  }
}

// The current check time's floors not sent 30 minutes after it: every floor with rooms assigned this
// shift (housekeeping board banner, spec flow 4).
export async function lateChecks(
  db: Reader,
  scope: Scope,
  hotel: { businessDate: string; timeZone: string },
  now = new Date(),
): Promise<{ time: string; floor: number }[]> {
  const slot = currentSlot(await checkTimesOf(db, scope), now, hotel.timeZone)
  if (!slot?.late) return []
  const floors = await assignedFloors(db, scope, hotel.businessDate)
  if (!floors.length) return []
  const sent = await db
    .select({ floor: roomChecks.floor })
    .from(roomChecks)
    .where(
      and(
        eq(roomChecks.organizationId, scope.organizationId),
        eq(roomChecks.propertyId, scope.propertyId),
        eq(roomChecks.checkDate, slot.date),
        eq(roomChecks.slot, slot.time),
        inArray(roomChecks.floor, floors),
      ),
    )
  const done = new Set(sent.map((row) => row.floor))
  return floors.filter((floor) => !done.has(floor)).map((floor) => ({ time: slot.time, floor }))
}
