// minibar.post (spec: docs/specs/stage-2-minibar.md, rules 2–4): what a guest used, from the
// attendant's room page, online or from the phone's outbox. The command names the room and the stay
// the phone saw in it; the server prices each item from the hotel's list now and:
// - stay in house: posts through the Stage 1 folio pieces as desk charge `minibar` on the folio the
//   stay's routing picks for extras (Folio A unless it routes everything), on the business date, one
//   posting per item line with its item's tax category and the taxes backed out of the all-in price;
// - checked out with that folio still open: the same, on that folio (plan ⚑ 14);
// - that folio closed: a late charge for the desk, and nothing posts;
// - anything else (not this hotel, cancelled, never in, another room): MINIBAR_NO_GUEST.
// One money command (folios/context.ts): the key's lock and receipt make a resend return the first
// answer and a key reused with other lines a conflict. Locks: the hotel (2), the reservation (2b),
// the stay's folios (2d), as every folio write.
import {
  dec,
  type MinibarPosted,
  minibarLineDescription,
  type PostMinibarInput,
  postMinibarInputSchema,
  routedLetter,
  taxLines,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { ensureCompanyFolio } from '../city-ledger/settle.ts'
import { lateCharges, minibarItems } from '../db/schema/minibar.ts'
import { stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import {
  ensureFolio,
  type FolioRow,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  type MoneyStay,
  masterFolioOf,
  type Tx,
} from '../folios/context.ts'
import { writeCharge } from '../folios/write.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { itemGone, noGuest, requirePost, roomNotFound } from './context.ts'

type Ask = ReturnType<typeof postMinibarInputSchema.parse>

// A phone clock running ahead can't date a posting in the future, nor more than a week back.
const SKEW_MS = 5 * 60 * 1000
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export function occurredAt(sent: string, now: Date): Date {
  const at = new Date(sent)
  const off = at.getTime() > now.getTime() + SKEW_MS || at.getTime() < now.getTime() - MAX_AGE_MS
  return off ? now : at
}

export async function postMinibar(
  db: MoneyDb,
  access: Access,
  input: PostMinibarInput,
): Promise<MinibarPosted> {
  requirePost(access)
  const ask = postMinibarInputSchema.parse(input)
  return inMoneyTransaction(
    db,
    access,
    { key: ask.idempotencyKey, kind: 'minibar', hash: hashOf(ask) },
    (tx) => postInTx(tx, access, ask),
  )
}

// The room and the stay the phone named, both at the hotel it named.
async function seen(tx: Tx, access: Access, ask: Ask) {
  const [room] = await tx
    .select({ id: rooms.id, number: rooms.number })
    .from(rooms)
    .where(
      and(
        eq(rooms.id, ask.roomId),
        eq(rooms.organizationId, access.organizationId),
        eq(rooms.propertyId, ask.propertyId),
        scopeToProperties(access, rooms.propertyId),
      ),
    )
  if (!room) throw roomNotFound()
  const [stay] = await tx
    .select({ id: stays.id, propertyId: stays.propertyId, roomId: stays.roomId })
    .from(stays)
    .where(and(eq(stays.id, ask.stayId), eq(stays.organizationId, access.organizationId)))
  if (stay?.propertyId !== ask.propertyId || stay.roomId !== room.id) throw noGuest(room.number)
  return { room, stayId: stay.id }
}

// Each line at the item's price now (rule 4: a price changed mid-shift charges the new one).
async function priced(tx: Tx, access: Access, propertyId: string, ask: Ask) {
  const rows = await tx
    .select()
    .from(minibarItems)
    .where(
      and(
        inArray(
          minibarItems.id,
          ask.lines.map((line) => line.itemId),
        ),
        eq(minibarItems.organizationId, access.organizationId),
        eq(minibarItems.propertyId, propertyId),
        eq(minibarItems.active, true),
        isNull(minibarItems.archivedAt),
      ),
    )
  const byId = new Map(rows.map((row) => [row.id, row]))
  const lines = ask.lines.map((line) => {
    const item = byId.get(line.itemId)
    if (!item) throw itemGone()
    return {
      itemId: item.id,
      name: item.name,
      qty: line.qty,
      unitPrice: item.price,
      amount: toAmount(dec(item.price).times(line.qty)),
      taxCategory: item.taxCategory as 'beverage' | 'food',
    }
  })
  const total = toAmount(lines.reduce((sum, line) => sum.plus(line.amount), dec('0')))
  return { lines, total }
}

// The folio extras go on: Folio A, unless the stay routes everything (Folio B, or the group's
// master folio). In house it is made if missing; after check-out only an existing one counts.
export async function extrasFolio(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  locked: readonly FolioRow[],
  left: boolean,
): Promise<FolioRow | null> {
  const { stay, loaded } = money
  const letter =
    stay.routing === 'everything' ? routedLetter(stay.routing, loaded.reservation.masterFolio) : 'A'
  if (letter === 'M') {
    const master = await masterFolioOf(tx, loaded.reservation.id)
    if (master) return master
  }
  if (letter !== 'A') {
    const b =
      locked.find((f) => f.letter === 'B') ??
      (left ? null : await ensureCompanyFolio(tx, access, money))
    if (b) return b
    if (left) return null
  }
  const a = locked.find((f) => f.letter === 'A')
  if (a || left) return a ?? null
  return ensureFolio(tx, access, { stay, number: loaded.reservation.number }, 'A')
}

async function postInTx(tx: Tx, access: Access, ask: Ask) {
  const { room, stayId } = await seen(tx, access, ask)
  const money = await holdStay(tx, access, stayId)
  const { stay, hotel, loaded } = money
  // Under the reservation's lock: moved to another room, or never in it, meanwhile.
  const left = stay.status === 'checked_out'
  if (stay.roomId !== room.id || (stay.status !== 'checked_in' && !left)) {
    throw noGuest(room.number)
  }
  const { lines, total } = await priced(tx, access, hotel.id, ask)
  const locked = await lockFolios(tx, stay.id)
  const folio = await extrasFolio(tx, access, money, locked, left)
  const now = new Date()
  const at = occurredAt(ask.occurredAt, now)
  const late = now.getTime() - at.getTime() > 60_000
  const guestName = guestNameOf(loaded)
  const common = {
    roomId: room.id,
    roomNumber: room.number,
    stayId: stay.id,
    reservationNumber: loaded.reservation.number,
    guestName,
    total,
    chargeCode: 'minibar',
    gross: total,
    occurredAt: at.toISOString(),
    syncedAt: late ? now.toISOString() : null,
  }

  if (folio?.status !== 'open') {
    const [row] = await tx
      .insert(lateCharges)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        stayId: stay.id,
        folioId: folio?.id ?? null,
        roomId: room.id,
        roomNumber: room.number,
        reservationNumber: loaded.reservation.number,
        guestName,
        lines,
        total,
        occurredAt: at,
        businessDate: hotel.businessDate,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
        idempotencyKey: ask.idempotencyKey,
      })
      .returning({ id: lateCharges.id })
    if (!row) throw new Error('late charge not saved')
    await recordAudit(tx, access, {
      action: 'minibar.late_charge',
      entityType: 'late_charge',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: { ...common, lines, folio: folio?.letter ?? null, folioId: folio?.id ?? null },
    })
    const result: MinibarPosted = {
      outcome: 'late_charge',
      roomNumber: room.number,
      total,
      folio: null,
    }
    return { propertyId: hotel.id, result }
  }

  const rules = await rulesInForceFor(tx, access, hotel, hotel.businessDate)
  const where = { propertyId: hotel.id, businessDate: hotel.businessDate }
  const posted: { postingId: string; name: string; qty: number; gross: string }[] = []
  for (const line of lines) {
    const breakdown = taxLines({
      amount: line.amount,
      currency: 'NGN',
      pricing: 'inclusive',
      category: line.taxCategory,
      rules,
    })
    const posting = await writeCharge(tx, access, where, {
      folioId: folio.id,
      code: 'minibar',
      breakdown,
      qty: line.qty,
      unitGross: line.unitPrice,
      description: minibarLineDescription(line.name, line.qty),
      source: 'desk',
    })
    posted.push({ postingId: posting.id, name: line.name, qty: line.qty, gross: breakdown.gross })
  }
  await recordAudit(tx, access, {
    action: 'minibar.posted',
    entityType: 'folio',
    entityId: folio.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      ...common,
      folio: folio.letter,
      lines: lines.map((line, index) => ({ ...line, postingId: posted[index]?.postingId })),
    },
  })
  const result: MinibarPosted = {
    outcome: 'posted',
    roomNumber: room.number,
    total,
    folio: folio.letter,
  }
  return { propertyId: hotel.id, result }
}
