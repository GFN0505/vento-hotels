// workOrders.report (spec: docs/specs/stage-2-work-orders.md, flow 1–3): a fault reported from the
// attendant's room page, the housekeeping board's room card or New work order, online or from the
// phone's outbox (plan ⚑ 7). Idempotent on the device's key: a resend returns the first work order.
// The photo is checked from its bytes, stripped of metadata and stored in the private bucket before
// the transaction (storage sits outside the database; the key is made of ids, so a resend writes
// the same object). The number comes from the hotel's counter under its row lock.
import { ORPCError } from '@orpc/server'
import {
  isGroupAdmin,
  type ReportedWorkOrder,
  type ReportWorkOrderInput,
  reportWorkOrderInputSchema,
  WORK_ORDER_MAX_AGE_DAYS,
  WORK_ORDER_PHOTO_MAX_BYTES,
  WORK_ORDER_PHOTO_TOO_LARGE,
  WORK_ORDER_PHOTO_WRONG_FILE,
  workOrderNumber,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { workOrderCounters, workOrders } from '../db/schema/maintenance.ts'
import { rooms } from '../db/schema/rooms.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import type { StorageProvider } from '../providers/storage.ts'
import {
  holdBookingHotel,
  loadBookingHotel,
  type Reader,
  type Tx,
} from '../reservations/context.ts'
import { inspectImage } from '../storage/image.ts'
import { stripJpegMetadata } from '../storage/jpeg-strip.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import {
  boardPeople,
  keyUsed,
  requireReport,
  roomNotFound,
  roomRemoved,
  type Scope,
  storageOff,
} from './context.ts'

type Deps = {
  db: Pick<Database, 'transaction' | 'select'>
  privateStorage?: StorageProvider | undefined
}
type Ask = ReturnType<typeof reportWorkOrderInputSchema.parse>

const KEY_CONSTRAINT = 'work_orders_organization_id_idempotency_key_unique'
// A phone clock running ahead can't date a report in the future, nor far behind more than a week
// back: both fall back to the server's time.
const SKEW_MS = 5 * 60 * 1000
const MAX_AGE_MS = WORK_ORDER_MAX_AGE_DAYS * 24 * 60 * 60 * 1000

const badPhoto = (message: string, code: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code } })

// The photo as it will be stored: a JPEG by its own bytes (the phone re-encodes every photo), with
// its metadata stripped again.
export function checkPhoto(bytes: Uint8Array): { type: string; bytes: Uint8Array } {
  if (bytes.byteLength > WORK_ORDER_PHOTO_MAX_BYTES) {
    throw badPhoto(WORK_ORDER_PHOTO_TOO_LARGE, 'WORK_ORDER_PHOTO_TOO_LARGE')
  }
  const image = inspectImage(bytes)
  if (image?.type !== 'image/jpeg') {
    throw badPhoto(WORK_ORDER_PHOTO_WRONG_FILE, 'WORK_ORDER_PHOTO_INVALID')
  }
  const clean = stripJpegMetadata(bytes)
  if (!clean) throw badPhoto(WORK_ORDER_PHOTO_WRONG_FILE, 'WORK_ORDER_PHOTO_INVALID')
  return { type: image.type, bytes: clean }
}

async function replay(db: Reader, access: Access, ask: Ask): Promise<ReportedWorkOrder | null> {
  const [row] = await db
    .select({
      id: workOrders.id,
      number: workOrders.number,
      propertyId: workOrders.propertyId,
      roomId: workOrders.roomId,
      roomNumber: rooms.number,
      location: workOrders.location,
      title: workOrders.title,
    })
    .from(workOrders)
    .leftJoin(rooms, eq(rooms.id, workOrders.roomId))
    .where(
      and(
        eq(workOrders.organizationId, access.organizationId),
        eq(workOrders.idempotencyKey, ask.idempotencyKey),
        scopeToProperties(access, workOrders.propertyId),
      ),
    )
  if (!row) return null
  if (row.propertyId !== ask.propertyId || row.roomId !== (ask.roomId ?? null)) throw keyUsed()
  return {
    id: row.id,
    number: workOrderNumber(row.number),
    roomNumber: row.roomNumber,
    location: row.location,
    title: row.title,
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

// The hotel's next number, taken under its counter row's lock (a failed report gives it back).
async function takeNumber(tx: Tx, scope: Scope): Promise<number> {
  const [row] = await tx
    .insert(workOrderCounters)
    .values({ ...scope, nextNumber: 2 })
    .onConflictDoUpdate({
      target: workOrderCounters.propertyId,
      set: { nextNumber: sql`${workOrderCounters.nextNumber} + 1`, updatedAt: new Date() },
    })
    .returning({ next: workOrderCounters.nextNumber })
  return (row?.next ?? 2) - 1
}

type Photo = { key: string; type: string; bytes: number }

async function reportInTx(
  tx: Tx,
  access: Access,
  ask: Ask,
  photo: Photo | null,
): Promise<ReportedWorkOrder> {
  // Two sends of one key wait for each other, so the second finds the first one's work order.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`wo-report:${access.organizationId}:${ask.idempotencyKey}`}, 0))`,
  )
  const replayed = await replay(tx, access, ask)
  if (replayed) return replayed
  const hotel = await holdBookingHotel(tx, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const room = ask.area === 'room' && ask.roomId ? await readRoom(tx, scope, ask.roomId) : null
  const number = await takeNumber(tx, scope)
  const now = new Date()
  const sent = new Date(ask.occurredAt)
  const reportedAt =
    sent.getTime() > now.getTime() + SKEW_MS || sent.getTime() < now.getTime() - MAX_AGE_MS
      ? now
      : sent
  const [row] = await tx
    .insert(workOrders)
    .values({
      ...scope,
      number,
      area: ask.area,
      roomId: room?.id ?? null,
      location: room ? null : (ask.location ?? null),
      category: ask.category,
      title: ask.title,
      priority: ask.urgent ? 'urgent' : 'normal',
      reportedByMemberId: access.memberId,
      reportedByName: access.userName,
      reportedAt,
      reportedBusinessDate: hotel.businessDate,
      deviceId: access.deviceId,
      idempotencyKey: ask.idempotencyKey,
      photoKey: photo?.key ?? null,
      photoContentType: photo?.type ?? null,
      photoBytes: photo?.bytes ?? null,
    })
    .returning()
  if (!row) throw new Error('work order not saved')
  const view = {
    id: row.id,
    number: workOrderNumber(row.number),
    roomNumber: room?.number ?? null,
    location: row.location,
    title: row.title,
  }
  // From the outbox: it happened a while before it reached the server.
  const late = now.getTime() - reportedAt.getTime() > 60_000
  await recordAudit(tx, access, {
    action: 'work_order.reported',
    entityType: 'work_order',
    entityId: row.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      number: view.number,
      area: row.area,
      roomId: row.roomId,
      roomNumber: view.roomNumber,
      location: row.location,
      category: row.category,
      title: row.title,
      priority: row.priority,
      photo: Boolean(photo),
      occurredAt: reportedAt.toISOString(),
      syncedAt: late ? now.toISOString() : null,
    },
  })
  // Stage 2 brick 6: whoever works the maintenance board at this hotel sees it in the bell, except
  // the person who reported it, and owners and group admins, who aren't told of every fault.
  const people = await boardPeople(tx, scope)
  await notifyInEvent(tx, {
    ...scope,
    eventKey: row.id,
    memberIds: people
      .filter((p) => p.id !== access.memberId && !isGroupAdmin(p.role))
      .map((p) => p.id),
    subject: {
      kind: 'work_order_reported',
      workOrderId: row.id,
      number: view.number,
      where: view.roomNumber ?? view.location,
      title: row.title,
      urgent: row.priority === 'urgent',
      byName: access.userName,
    },
  })
  return view
}

export async function reportWorkOrder(
  deps: Deps,
  access: Access,
  input: ReportWorkOrderInput,
): Promise<ReportedWorkOrder> {
  requireReport(access)
  const ask = reportWorkOrderInputSchema.parse(input)
  const replayed = await replay(deps.db, access, ask)
  if (replayed) return replayed
  // Checked before the photo is stored, so a refused report leaves no file behind.
  const hotel = await loadBookingHotel(deps.db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  if (ask.area === 'room' && ask.roomId) await readRoom(deps.db, scope, ask.roomId)
  let photo: Photo | null = null
  if (ask.photo) {
    if (!deps.privateStorage) throw storageOff()
    const checked = checkPhoto(Buffer.from(ask.photo.data, 'base64'))
    // Ids only: no room, name or date in the key.
    const key = `work-orders/${access.organizationId}/${hotel.id}/${ask.idempotencyKey}.jpg`
    await deps.privateStorage.put(key, checked.bytes, checked.type)
    photo = { key, type: checked.type, bytes: checked.bytes.byteLength }
  }
  try {
    return await deps.db.transaction((tx) => reportInTx(tx, access, ask, photo))
  } catch (error) {
    // The same key sent twice at once from two places: the first one's answer (its photo is this
    // same key's object, so it stays).
    if (isUniqueViolation(error) && violatedConstraint(error) === KEY_CONSTRAINT) {
      const again = await replay(deps.db, access, ask)
      if (again) return again
    }
    // Nothing names the photo now: delete it, unless a work order with this key holds it after all.
    if (photo && deps.privateStorage) {
      // A key already used (by this or another room) means that work order holds the object: keep it.
      const kept = await replay(deps.db, access, ask).then(Boolean, () => true)
      if (!kept) await deps.privateStorage.delete(photo.key).catch(() => undefined)
    }
    throw error
  }
}
