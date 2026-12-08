// Post to room (spec: docs/specs/stage-3-post-to-room.md): a billed check is charged to an in-house
// guest's folio instead of paid at the outlet. The tablet names the room and the stay it saw there;
// the server re-checks that the guest is still in that room and that the desk's "Room charges
// allowed" switch is on, then posts through the folio service as the minibar does: on the folio the
// stay's routing picks for extras (Folio A, or Folio B when it pays everything), on the business
// date, one posting per item category with its taxes backed out of the all-in price. A refusal
// leaves the check billed, to be paid another way. Replays are found by the command key.
import {
  dec,
  type PosCheck,
  type PosInHouse,
  type PostToRoomInput,
  postToRoomInputSchema,
  taxLines,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { payments } from '../db/schema/folios.ts'
import { posCheckLines, posChecks, posItems, posOutlets, posTables } from '../db/schema/pos.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import { guestNameOf, holdStay, lockFolios } from '../folios/context.ts'
import { writeCharge } from '../folios/write.ts'
import { extrasFolio } from '../minibar/post.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { keySeen, remember } from './bills.ts'
import { happenedAt, holdCheck } from './checks.ts'
import {
  checkClosed,
  noRoomGuest,
  notBilled,
  nothingToBill,
  postedWithPayments,
  requireInHouse,
  requirePostToRoom,
  roomChargesOff,
  roomFolioClosed,
  roomOrderElsewhere,
} from './context.ts'
import { checkView } from './floor.ts'
import { noteIfPastClosing } from './past-closing.ts'

type Db = Pick<Database, 'transaction' | 'select'>

export async function postToRoom(
  db: Db,
  access: Access,
  input: PostToRoomInput,
): Promise<PosCheck> {
  requirePostToRoom(access)
  const ask = postToRoomInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    if (await keySeen(tx, check.id, ask.idempotencyKey)) return checkView(tx, scope, check.id)
    if (check.status === 'paid' || check.status === 'merged' || check.status === 'posted_to_room') {
      throw checkClosed()
    }
    if (check.status !== 'billed') throw notBilled()
    const [paid] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.posCheckId, check.id))
      .limit(1)
    if (paid) throw postedWithPayments()
    // A room-service order is charged to the room and stay it was taken for, nowhere else.
    if (check.roomStayId && (ask.stayId !== check.roomStayId || ask.roomId !== check.roomId)) {
      throw roomOrderElsewhere(check.roomNumber ?? '')
    }

    const [room] = await tx
      .select({ id: rooms.id, number: rooms.number })
      .from(rooms)
      .where(
        and(
          eq(rooms.id, ask.roomId),
          eq(rooms.organizationId, access.organizationId),
          eq(rooms.propertyId, hotel.id),
          scopeToProperties(access, rooms.propertyId),
        ),
      )
    const [seen] = await tx
      .select({ propertyId: stays.propertyId, roomId: stays.roomId })
      .from(stays)
      .where(and(eq(stays.id, ask.stayId), eq(stays.organizationId, access.organizationId)))
    if (!room || seen?.propertyId !== hotel.id || seen.roomId !== room.id) {
      throw noRoomGuest(room?.number ?? '')
    }
    // The reservation's lock, then its folios, as every folio write.
    const money = await holdStay(tx, access, ask.stayId)
    const { stay, loaded } = money
    if (stay.roomId !== room.id || stay.status !== 'checked_in') throw noRoomGuest(room.number)
    if (!stay.roomChargesAllowed) throw roomChargesOff(room.number)

    const locked = await lockFolios(tx, stay.id)
    const folio = await extrasFolio(tx, access, money, locked, false)
    if (folio?.status !== 'open') throw roomFolioClosed(room.number)

    const [outlet] = await tx
      .select({ name: posOutlets.name })
      .from(posOutlets)
      .where(eq(posOutlets.id, check.outletId))
    const [table] = check.tableId
      ? await tx
          .select({ name: posTables.name })
          .from(posTables)
          .where(eq(posTables.id, check.tableId))
      : []
    const lines = await tx
      .select({ total: posCheckLines.lineTotal, category: posItems.taxCategory })
      .from(posCheckLines)
      .innerJoin(posItems, eq(posItems.id, posCheckLines.itemId))
      .where(and(eq(posCheckLines.checkId, check.id), ne(posCheckLines.status, 'voided')))
      .orderBy(asc(posCheckLines.createdAt))
    const groups = new Map<'food' | 'beverage' | 'exempt', ReturnType<typeof dec>>()
    for (const line of lines) {
      const key = line.category as 'food' | 'beverage' | 'exempt'
      groups.set(key, (groups.get(key) ?? dec('0')).plus(line.total))
    }
    const rules = await rulesInForceFor(tx, access, hotel, hotel.businessDate)
    const where = { propertyId: hotel.id, businessDate: hotel.businessDate }
    // "Calabash restaurant · Table 12", or "Room service · Room 502" (brick 6b).
    const spot = check.roomNumber ? `Room ${check.roomNumber}` : `Table ${table?.name ?? ''}`
    const place = `${outlet?.name ?? 'Restaurant'} · ${spot}`.trim()
    const at = happenedAt(ask.occurredAt)
    const posted: { postingId: string; category: string; gross: string }[] = []
    for (const [category, amount] of groups) {
      if (amount.isZero()) continue
      const breakdown = taxLines({
        amount: toAmount(amount),
        currency: 'NGN',
        pricing: 'inclusive',
        category,
        rules,
      })
      const posting = await writeCharge(tx, access, where, {
        folioId: folio.id,
        code: category === 'beverage' ? 'pos_drinks' : 'pos_food',
        breakdown,
        description: `${place} · Check ${check.number}`,
        reference: `Check ${check.number}`,
        source: 'pos',
      })
      posted.push({ postingId: posting.id, category, gross: breakdown.gross })
    }
    // Every item comped: nothing to charge a room (pay it as a ₦0 check at the outlet).
    if (posted.length === 0) throw nothingToBill()
    const guestName = guestNameOf(loaded)
    await tx
      .update(posChecks)
      .set({
        status: 'posted_to_room',
        postedAt: at,
        postedStayId: stay.id,
        postedFolioId: folio.id,
        postedRoomNumber: room.number,
        postedGuestName: guestName,
      })
      .where(eq(posChecks.id, check.id))
    await noteIfPastClosing(tx, access, hotel, check, at, 'posted_to_room')
    await remember(tx, scope, check.id, ask.idempotencyKey, 'post')
    await recordAudit(tx, access, {
      action: 'pos_check.posted_to_room',
      entityType: 'pos_check',
      entityId: check.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        number: check.number,
        total: toAmount(lines.reduce((sum, line) => sum.plus(line.total), dec('0'))),
        roomNumber: room.number,
        guestName,
        stayId: stay.id,
        folio: folio.letter,
        folioId: folio.id,
        postings: posted,
        occurredAt: at.toISOString(),
      },
    })
    return checkView(tx, scope, check.id)
  })
}

// Rooms with a guest in house, with the desk's switch: what the tablet caches to name the guest and
// check the room offline, for post to room and for room-service orders (brick 6b). Display name only, no contact or ID data.
export async function inHouse(
  db: Db,
  access: Access,
  input: { propertyId: string },
): Promise<PosInHouse> {
  requireInHouse(access)
  const rows = await db
    .select({
      roomId: rooms.id,
      roomNumber: rooms.number,
      stayId: stays.id,
      title: guests.title,
      firstName: guests.firstName,
      lastName: guests.lastName,
      nameToCome: stays.nameToCome,
      allowed: stays.roomChargesAllowed,
    })
    .from(stays)
    .innerJoin(rooms, eq(rooms.id, stays.roomId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, input.propertyId),
        inArray(stays.status, ['checked_in']),
        scopeToProperties(access, stays.propertyId),
      ),
    )
    .orderBy(asc(rooms.number))
  return {
    rooms: rows
      .filter((row) => !row.nameToCome)
      .map((row) => ({
        roomId: row.roomId,
        roomNumber: row.roomNumber,
        stayId: row.stayId,
        guestName: `${row.title ? `${row.title} ` : ''}${row.firstName} ${row.lastName}`,
        roomChargesAllowed: row.allowed,
      })),
  }
}
