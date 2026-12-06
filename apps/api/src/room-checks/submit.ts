// roomChecks.submit (spec rules 4–6, 10–11): one floor's check from the phone, always through the
// outbox with the phone's key and check time (plan ⚑ 7). Compared on the server with front office
// status at the phone's check time, not at sync, so a check-in or check-out between the two raises
// no false alert. A phone time more than 7 days old or ahead of the server is replaced by the
// server's. Each difference is an open discrepancy; a skipper's room goes dirty at once through the
// room status service while it is still vacant (⚑ 8). Idempotent on the key: a resend returns the
// first answer. A second check of the same floor and time by someone else is kept and compared too.
import {
  currentSlot,
  discrepancyWords,
  ROOM_CHECK_MAX_AGE_DAYS,
  type RoomCheckResult,
  type SubmitRoomCheckInput,
  submitRoomCheckInputSchema,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { type RoomCheckMark, roomChecks, roomDiscrepancies } from '../db/schema/room-checks.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import { holdBookingHotel, type Reader, type Tx } from '../reservations/context.ts'
import { setStatusInTx } from '../rooms/status/set-status.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import {
  checkTimesOf,
  inHouseNow,
  keyUsed,
  notACheckTime,
  occupiedAt,
  requireCheck,
  roomNotOnFloor,
  wrongSlot,
} from './context.ts'

type Ask = ReturnType<typeof submitRoomCheckInputSchema.parse>

const KEY_CONSTRAINT = 'room_checks_organization_id_idempotency_key_unique'
const SKEW_MS = 5 * 60 * 1000
const MAX_AGE_MS = ROOM_CHECK_MAX_AGE_DAYS * 24 * 60 * 60 * 1000

async function replay(db: Reader, access: Access, ask: Ask): Promise<RoomCheckResult | null> {
  const [row] = await db
    .select()
    .from(roomChecks)
    .where(
      and(
        eq(roomChecks.organizationId, access.organizationId),
        eq(roomChecks.idempotencyKey, ask.idempotencyKey),
        scopeToProperties(access, roomChecks.propertyId),
      ),
    )
  if (!row) return null
  if (
    row.propertyId !== ask.propertyId ||
    row.floor !== ask.floor ||
    row.checkDate !== ask.date ||
    row.slot !== ask.time
  ) {
    throw keyUsed()
  }
  return {
    id: row.id,
    floor: row.floor,
    time: row.slot,
    rooms: row.roomCount,
    differences: row.differences,
  }
}

// The phone's time, unless it is in the future or more than 7 days old.
export function comparedAt(sent: Date, now: Date): Date {
  const t = sent.getTime()
  return t > now.getTime() + SKEW_MS || t < now.getTime() - MAX_AGE_MS ? now : sent
}

async function submitInTx(tx: Tx, access: Access, ask: Ask): Promise<RoomCheckResult> {
  // Two sends of one key wait for each other, so the second finds the first one's check.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`room-check:${access.organizationId}:${ask.idempotencyKey}`}, 0))`,
  )
  const replayed = await replay(tx, access, ask)
  if (replayed) return replayed
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const found = await tx
    .select({
      id: rooms.id,
      number: rooms.number,
      floor: rooms.floor,
      archivedAt: rooms.archivedAt,
      typeName: roomTypes.name,
    })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .where(
      and(
        eq(rooms.organizationId, scope.organizationId),
        eq(rooms.propertyId, scope.propertyId),
        inArray(
          rooms.id,
          ask.marks.map((m) => m.roomId),
        ),
      ),
    )
  const byId = new Map(found.map((room) => [room.id, room]))
  if (ask.marks.some((m) => byId.get(m.roomId)?.floor !== ask.floor))
    throw roomNotOnFloor(ask.floor)
  // A room removed since the phone loaded the check isn't compared.
  const kept = ask.marks.filter((m) => !byId.get(m.roomId)?.archivedAt)
  if (!kept.length) throw roomNotOnFloor(ask.floor)
  const now = new Date()
  const at = comparedAt(new Date(ask.checkedAt), now)
  // The phone says which check this is: it must be one of the hotel's check times, and the one
  // whose span (its time to the next, or midnight) holds the moment it was compared at.
  const times = await checkTimesOf(tx, scope)
  if (!times.includes(ask.time)) throw notACheckTime(ask.time)
  const slot = currentSlot(times, at, hotel.timeZone)
  if (slot?.date !== ask.date || slot.time !== ask.time) throw wrongSlot(ask.time)
  const system = await occupiedAt(
    tx,
    scope,
    hotel,
    kept.map((m) => m.roomId),
    at,
  )
  const marks: RoomCheckMark[] = kept.map((m) => ({
    roomId: m.roomId,
    number: byId.get(m.roomId)?.number ?? '',
    found: m.found,
    system: system.has(m.roomId) ? 'occupied' : 'vacant',
  }))
  const differ = marks.filter((m) => m.found !== m.system)
  // A second check of the same floor and time (someone else, or a phone syncing late) is kept and
  // compared, but a room already open for the same check time and kind isn't opened twice.
  const already = await openForSlot(tx, scope, ask)
  const fresh = differ.filter(
    (m) => !already.has(`${m.roomId}:${m.found === 'occupied' ? 'skipper' : 'sleeper'}`),
  )
  const [check] = await tx
    .insert(roomChecks)
    .values({
      ...scope,
      floor: ask.floor,
      checkDate: ask.date,
      slot: ask.time,
      checkedAt: at,
      receivedAt: now,
      businessDate: hotel.businessDate,
      byMemberId: access.memberId,
      byName: access.userName,
      deviceId: access.deviceId,
      idempotencyKey: ask.idempotencyKey,
      marks,
      roomCount: marks.length,
      differences: differ.length,
    })
    .returning({ id: roomChecks.id })
  if (!check) throw new Error('room check not saved')
  const live = Boolean(hotel.liveSince)
  // From the outbox: it happened a while before it reached the server.
  const syncedAt = now.getTime() - at.getTime() > 60_000 ? now.toISOString() : null
  for (const mark of fresh) {
    const room = byId.get(mark.roomId)
    const kind = mark.found === 'occupied' ? 'skipper' : 'sleeper'
    const stayId = kind === 'sleeper' ? (system.get(mark.roomId) ?? null) : null
    const words = discrepancyWords({
      kind,
      roomNumber: mark.number,
      slot: ask.time,
      checkedByName: access.userName,
    })
    const [made] = await tx
      .insert(roomDiscrepancies)
      .values({
        ...scope,
        roomCheckId: check.id,
        roomId: mark.roomId,
        kind,
        stayId,
        roomNumber: mark.number,
        roomTypeName: room?.typeName ?? '',
        slot: ask.time,
        checkedAt: at,
        checkedByMemberId: access.memberId,
        checkedByName: access.userName,
        businessDate: hotel.businessDate,
      })
      .returning({ id: roomDiscrepancies.id })
    if (!made) throw new Error('room discrepancy not saved')
    await recordAudit(tx, access, {
      action: 'room_discrepancy.created',
      entityType: 'room_discrepancy',
      entityId: made.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        discrepancyId: made.id,
        roomCheckId: check.id,
        kind,
        number: mark.number,
        roomTypeName: room?.typeName ?? '',
        time: ask.time,
        checkedAt: at.toISOString(),
        stayId,
        words,
        // The owner's report lists it on this business date, open or resolved (spec rule 8).
        exception: 'room_discrepancy',
        liveProperty: live,
      },
    })
    // Stage 2 brick 6: the GM and owner see it in the bell at once.
    await notifyInEvent(tx, {
      ...scope,
      eventKey: made.id,
      subject: {
        kind: 'room_discrepancy_found',
        discrepancyId: made.id,
        roomNumber: mark.number,
        discrepancy: kind,
        time: ask.time,
        checkedByName: access.userName,
      },
    })
    if (kind === 'skipper') await skipperRoomDirty(tx, access, hotel, mark.roomId, made.id)
  }
  await recordAudit(tx, access, {
    action: 'room_check.submitted',
    entityType: 'room_check',
    entityId: check.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      floor: ask.floor,
      date: ask.date,
      time: ask.time,
      rooms: marks.length,
      marks: marks.map(({ number, found, system: was }) => ({ number, found, system: was })),
      differences: differ.map((m) => m.number),
      // Differences already open from another check of this floor and time: not opened again.
      alreadyOpen: differ.filter((m) => !fresh.includes(m)).map((m) => m.number),
      checkedAt: at.toISOString(),
      syncedAt,
    },
  })
  return {
    id: check.id,
    floor: ask.floor,
    time: ask.time,
    rooms: marks.length,
    differences: differ.length,
  }
}

// The rooms with a discrepancy still open from a check of the same day and time, with its kind.
async function openForSlot(
  tx: Tx,
  scope: { organizationId: string; propertyId: string },
  ask: Ask,
): Promise<Set<string>> {
  const rows = await tx
    .select({ roomId: roomDiscrepancies.roomId, kind: roomDiscrepancies.kind })
    .from(roomDiscrepancies)
    .innerJoin(roomChecks, eq(roomChecks.id, roomDiscrepancies.roomCheckId))
    .where(
      and(
        eq(roomDiscrepancies.organizationId, scope.organizationId),
        eq(roomDiscrepancies.propertyId, scope.propertyId),
        eq(roomDiscrepancies.status, 'open'),
        eq(roomChecks.checkDate, ask.date),
        eq(roomChecks.slot, ask.time),
      ),
    )
  return new Set(rows.map((r) => `${r.roomId}:${r.kind}`))
}

// ⚑ 8: the skipper's room goes dirty at once if it is still vacant now and not already dirty, under
// the room's lock, through the room status service. The discrepancy stays open either way.
async function skipperRoomDirty(
  tx: Tx,
  access: Access,
  hotel: { id: string; businessDate: string },
  roomId: string,
  discrepancyId: string,
) {
  const [room] = await tx
    .select({ status: rooms.housekeepingStatus })
    .from(rooms)
    .where(and(eq(rooms.id, roomId), eq(rooms.organizationId, access.organizationId)))
    .for('update')
  if (!room || room.status === 'dirty') return
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  if (await inHouseNow(tx, scope, roomId)) return
  await setStatusInTx(tx, access, {
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    roomId,
    status: 'dirty',
    source: 'room_check',
    causedBy: { discrepancyId },
  })
}

export async function submitRoomCheck(
  db: Pick<Database, 'transaction' | 'select'>,
  access: Access,
  input: SubmitRoomCheckInput,
): Promise<RoomCheckResult> {
  requireCheck(access)
  const ask = submitRoomCheckInputSchema.parse(input)
  const replayed = await replay(db, access, ask)
  if (replayed) return replayed
  try {
    return await db.transaction((tx) => submitInTx(tx, access, ask))
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const again = await replay(db, access, ask)
      if (again) return again
    }
    throw error
  }
}
