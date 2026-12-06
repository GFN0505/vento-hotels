// lostItems.log (spec: docs/specs/stage-2-lost-and-found.md, rules 1–4): a found item logged from the
// phone's outbox (online too, plan ⚑ 7) or the office. Idempotent on the device's key: a resend
// returns the first item, and the same key with anything else is refused (IDEMPOTENCY_CONFLICT,
// compared by a hash of the request, so a later Move doesn't make a resend look different). The
// photo is checked from its bytes first, then everything runs under the key's advisory lock: the
// replay, the hotel and room checks, the photo stored in the private bucket (the work order
// pipeline), the LF number from the hotel's counter and the insert, so a racing twin never
// overwrites the first one's photo. Found in a room, the item is linked to the stay that was in it
// when it was found, else the last to leave it within 3 days before; kept until is the found date
// plus the group's retention days.
import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  calendarDateIn,
  keptUntilOf,
  LOST_ITEM_MAX_AGE_DAYS,
  LOST_ITEM_PHOTO_MAX_BYTES,
  LOST_ITEM_PHOTO_WRONG_FILE,
  LOST_ITEM_STAY_DAYS,
  type LoggedLostItem,
  type LogLostItemInput,
  logLostItemInputSchema,
  lostItemNumber,
  WORK_ORDER_PHOTO_TOO_LARGE,
} from '@vento/shared'
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { lostItemCounters, lostItems } from '../db/schema/lost-and-found.ts'
import { stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { holdBookingHotel, type Reader, type Tx } from '../reservations/context.ts'
import { inspectImage } from '../storage/image.ts'
import { stripJpegMetadata } from '../storage/jpeg-strip.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import {
  keyUsed,
  requireLog,
  roomNotFound,
  roomRemoved,
  type Scope,
  storageOff,
} from './context.ts'
import { retentionDaysOf } from './retention.ts'

type Deps = {
  db: Pick<Database, 'transaction' | 'select'>
  privateStorage?: StorageProvider | undefined
}
type Ask = ReturnType<typeof logLostItemInputSchema.parse>

const KEY_CONSTRAINT = 'lost_items_organization_id_idempotency_key_unique'
// A phone clock running ahead can't date an item in the future, nor far behind more than a week
// back: both fall back to the server's time (as fault reports).
const SKEW_MS = 5 * 60 * 1000
const MAX_AGE_MS = LOST_ITEM_MAX_AGE_DAYS * 24 * 60 * 60 * 1000
const STAY_MS = LOST_ITEM_STAY_DAYS * 24 * 60 * 60 * 1000

const badPhoto = (message: string, code: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code } })

// The photo as it will be stored: a JPEG by its own bytes, with its metadata stripped again.
export function checkItemPhoto(bytes: Uint8Array): { type: string; bytes: Uint8Array } {
  if (bytes.byteLength > LOST_ITEM_PHOTO_MAX_BYTES) {
    throw badPhoto(WORK_ORDER_PHOTO_TOO_LARGE, 'LOST_ITEM_PHOTO_TOO_LARGE')
  }
  const image = inspectImage(bytes)
  if (image?.type !== 'image/jpeg') {
    throw badPhoto(LOST_ITEM_PHOTO_WRONG_FILE, 'LOST_ITEM_PHOTO_INVALID')
  }
  const clean = stripJpegMetadata(bytes)
  if (!clean) throw badPhoto(LOST_ITEM_PHOTO_WRONG_FILE, 'LOST_ITEM_PHOTO_INVALID')
  return { type: image.type, bytes: clean }
}

// What the device asked for, as a hash: a resend with the same key must ask for the same item.
export function lostItemRequestHash(ask: Ask): string {
  const fields = {
    propertyId: ask.propertyId,
    roomId: ask.roomId ?? null,
    place: ask.place ?? null,
    description: ask.description,
    storage: ask.storage,
    idDocuments: ask.idDocuments,
    photo: Boolean(ask.photo),
  }
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

async function replay(db: Reader, access: Access, ask: Ask): Promise<LoggedLostItem | null> {
  const [row] = await db
    .select({
      id: lostItems.id,
      number: lostItems.number,
      requestHash: lostItems.requestHash,
      roomNumber: rooms.number,
      place: lostItems.place,
      description: lostItems.description,
    })
    .from(lostItems)
    .leftJoin(rooms, eq(rooms.id, lostItems.roomId))
    .where(
      and(
        eq(lostItems.organizationId, access.organizationId),
        eq(lostItems.idempotencyKey, ask.idempotencyKey),
        scopeToProperties(access, lostItems.propertyId),
      ),
    )
  if (!row) return null
  if (row.requestHash !== lostItemRequestHash(ask)) throw keyUsed()
  return {
    id: row.id,
    number: lostItemNumber(row.number),
    description: row.description,
    roomNumber: row.roomNumber,
    place: row.place,
  }
}

async function readRoom(db: Reader, scope: Scope, roomId: string) {
  const [room] = await db
    .select({ id: rooms.id, number: rooms.number, archivedAt: rooms.archivedAt })
    .from(rooms)
    .where(
      and(
        eq(rooms.id, roomId),
        eq(rooms.organizationId, scope.organizationId),
        eq(rooms.propertyId, scope.propertyId),
      ),
    )
  if (!room) throw roomNotFound()
  if (room.archivedAt) throw roomRemoved(room.number)
  return room
}

// The stay the item came from (rule 2): the one in the room when it was found (checked in by then,
// not checked out before), else the last to leave it within three days before.
async function stayFor(tx: Tx, scope: Scope, roomId: string, foundAt: Date) {
  const inRoom = and(
    eq(stays.organizationId, scope.organizationId),
    eq(stays.propertyId, scope.propertyId),
    eq(stays.roomId, roomId),
    inArray(stays.status, ['checked_in', 'checked_out']),
  )
  const [then] = await tx
    .select({ id: stays.id })
    .from(stays)
    .where(
      and(
        inRoom,
        lte(stays.checkedInAt, foundAt),
        or(isNull(stays.checkedOutAt), gte(stays.checkedOutAt, foundAt)),
      ),
    )
    .orderBy(desc(stays.checkedInAt))
    .limit(1)
  if (then) return then.id
  const [left] = await tx
    .select({ id: stays.id })
    .from(stays)
    .where(
      and(
        inRoom,
        eq(stays.status, 'checked_out'),
        gte(stays.checkedOutAt, new Date(foundAt.getTime() - STAY_MS)),
        lte(stays.checkedOutAt, foundAt),
      ),
    )
    .orderBy(desc(stays.checkedOutAt))
    .limit(1)
  return left?.id ?? null
}

// The hotel's next number, taken under its counter row's lock (a failed log gives it back).
async function takeNumber(tx: Tx, scope: Scope): Promise<number> {
  const [row] = await tx
    .insert(lostItemCounters)
    .values({ ...scope, nextNumber: 2 })
    .onConflictDoUpdate({
      target: lostItemCounters.propertyId,
      set: { nextNumber: sql`${lostItemCounters.nextNumber} + 1`, updatedAt: new Date() },
    })
    .returning({ next: lostItemCounters.nextNumber })
  return (row?.next ?? 2) - 1
}

type Checked = { type: string; bytes: Uint8Array }

async function logInTx(
  tx: Tx,
  deps: Deps,
  access: Access,
  ask: Ask,
  checked: Checked | null,
  onStored: (key: string) => void,
): Promise<LoggedLostItem> {
  // Two sends of one key wait for each other, so the second finds the first one's item.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`lost-item:${access.organizationId}:${ask.idempotencyKey}`}, 0))`,
  )
  const replayed = await replay(tx, access, ask)
  if (replayed) return replayed
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const room = ask.roomId ? await readRoom(tx, scope, ask.roomId) : null
  // Stored only now, under the key's lock and after every check: a refused item leaves no file.
  let photo: { key: string; type: string; bytes: number } | null = null
  if (checked) {
    if (!deps.privateStorage) throw storageOff()
    // Ids only: no room, name or date in the key.
    const key = `lost-items/${access.organizationId}/${hotel.id}/${ask.idempotencyKey}.jpg`
    await deps.privateStorage.put(key, checked.bytes, checked.type)
    onStored(key)
    photo = { key, type: checked.type, bytes: checked.bytes.byteLength }
  }
  const now = new Date()
  const sent = new Date(ask.occurredAt)
  const foundAt =
    sent.getTime() > now.getTime() + SKEW_MS || sent.getTime() < now.getTime() - MAX_AGE_MS
      ? now
      : sent
  const stayId = room ? await stayFor(tx, scope, room.id, foundAt) : null
  const retention = await retentionDaysOf(tx, access.organizationId)
  const keptUntil = keptUntilOf(calendarDateIn(hotel.timeZone, foundAt), retention)
  const number = await takeNumber(tx, scope)
  const [row] = await tx
    .insert(lostItems)
    .values({
      ...scope,
      number,
      description: ask.description,
      roomId: room?.id ?? null,
      place: room ? null : (ask.place ?? null),
      storage: ask.storage,
      idDocuments: ask.idDocuments,
      stayId,
      foundByMemberId: access.memberId,
      foundByName: access.userName,
      foundAt,
      foundBusinessDate: hotel.businessDate,
      keptUntil,
      deviceId: access.deviceId,
      idempotencyKey: ask.idempotencyKey,
      requestHash: lostItemRequestHash(ask),
      photoKey: photo?.key ?? null,
      photoContentType: photo?.type ?? null,
      photoBytes: photo?.bytes ?? null,
    })
    .returning()
  if (!row) throw new Error('lost item not saved')
  const view = {
    id: row.id,
    number: lostItemNumber(row.number),
    description: row.description,
    roomNumber: room?.number ?? null,
    place: row.place,
  }
  // From the outbox: it was found a while before it reached the server.
  const late = now.getTime() - foundAt.getTime() > 60_000
  await recordAudit(tx, access, {
    action: 'lost_item.logged',
    entityType: 'lost_item',
    entityId: row.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      number: view.number,
      status: row.status,
      description: row.description,
      roomId: row.roomId,
      roomNumber: view.roomNumber,
      place: row.place,
      storage: row.storage,
      idDocuments: row.idDocuments,
      stayId,
      keptUntil,
      photo: Boolean(photo),
      occurredAt: foundAt.toISOString(),
      syncedAt: late ? now.toISOString() : null,
    },
  })
  return view
}

export async function logLostItem(
  deps: Deps,
  access: Access,
  input: LogLostItemInput,
): Promise<LoggedLostItem> {
  requireLog(access)
  const ask = logLostItemInputSchema.parse(input)
  if (ask.photo && !deps.privateStorage) throw storageOff()
  // The bytes are checked before anything is locked or stored.
  const checked = ask.photo ? checkItemPhoto(Buffer.from(ask.photo.data, 'base64')) : null
  let stored: string | null = null
  try {
    return await deps.db.transaction((tx) =>
      logInTx(tx, deps, access, ask, checked, (key) => {
        stored = key
      }),
    )
  } catch (error) {
    // The item wasn't saved: its photo goes too (its key names this hotel and this key only).
    const orphan: string | null = stored
    if (orphan && deps.privateStorage) {
      await deps.privateStorage.delete(orphan).catch(() => undefined)
    }
    // The key is already an item's at a hotel the replay can't see (another hotel of the group):
    // the device reused it, not a fault of ours.
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const again = await replay(deps.db, access, ask)
      if (again) return again
      throw keyUsed()
    }
    throw error
  }
}
