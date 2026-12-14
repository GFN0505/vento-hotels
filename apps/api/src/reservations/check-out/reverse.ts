// checkOut.reverse (spec: "Reverse check-out"): a GM or the owner puts a guest checked out by
// mistake back in house, the same business date, with a reason, never their own check-out. The
// folios reopen; room-night postings stay (they're true); the room's status is left as it is (the
// GM sets it). An exception at a live hotel. A company folio settled to the city ledger (brick 12) has
// its invoice voided (it keeps its number) and its city ledger payment reversed on the folio. Lock
// order: the hotel (2), the reservation (2b), the folios (2d), the corporate account (2e), the room (3).
import type { FolioStay } from '@vento/shared'
import { newId, reservationStatusFrom } from '@vento/shared'
import { and, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import { holdHotelsForShare, whtHotelsOf } from '../../city-ledger/allocate.ts'
import { reverseBlockedByCreditNote } from '../../city-ledger/errors.ts'
import { activeInvoiceOf, voidInvoice } from '../../city-ledger/invoices.ts'
import { creditNotes } from '../../db/schema/city-ledger.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { folioPostings, folios, payments } from '../../db/schema/folios.ts'
import { guests, reservationChanges, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import {
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  type MoneyStay,
  masterFolioOf,
  ownFolios,
  requireMoney,
  type Tx,
} from '../../folios/context.ts'
import {
  REVERSE_ONLY,
  reverseNotSameDay,
  roomOccupied,
  selfReverse,
  stayNotOpen,
} from '../../folios/errors.ts'
import { stayView } from '../../folios/read.ts'
import { writeReversal } from '../../folios/write.ts'
import { requireNotClosing } from '../../night-audit/guard.ts'
import type { Access } from '../../tenancy/access.ts'

export async function reverseCheckOut(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; stayId: string; reason: string },
): Promise<FolioStay> {
  requireMoney(access, 'stay.check_out_reverse', REVERSE_ONLY)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'check_out_reverse', hash: hashOf(input) },
    async (tx) => {
      // Step 2 for every hotel this may touch: the stay's own and, when its invoice carries WHT
      // received at other hotels, theirs (a WHT release is dated by its receipt's hotel), FOR SHARE
      // in id order before the reservation (2b) and the account (2e). Read without a lock first.
      const heldHotels = new Set(await hotelsOfReverse(tx, access, input.stayId))
      await holdHotelsForShare(tx, access.organizationId, [...heldHotels])
      const money = await holdStay(tx, access, input.stayId)
      const { stay, hotel } = money
      await requireNotClosing(tx, hotel)
      const guest = guestNameOf(money.loaded)
      if (stay.status !== 'checked_out' || !stay.checkedOutAt)
        throw stayNotOpen(`${guest} isn't checked out.`)
      if (stay.checkedOutBusinessDate !== hotel.businessDate) throw reverseNotSameDay()
      if (stay.checkedOutByMemberId === access.memberId) throw selfReverse(guest)
      // The stay's own folios (a group's master folio on its first stay isn't this check-out's).
      const locked = ownFolios(await lockFolios(tx, stay.id))
      // Back in house means nights to post to the group's master folio: it must still be open.
      if (money.loaded.reservation.masterFolio && stay.routing !== 'none') {
        const master = await masterFolioOf(tx, money.loaded.reservation.id)
        if (master && master.status !== 'open') {
          throw stayNotOpen(
            "The group's master folio is settled, so this check-out can't be reversed. Book the guest again.",
          )
        }
      }
      const invoices = await activeInvoiceOf(
        tx,
        locked.map((f) => f.id),
      )
      // Step 2e: the account of each invoice (one company folio per stay, so at most one).
      for (const invoice of invoices) {
        await tx
          .select({ id: corporateAccounts.id })
          .from(corporateAccounts)
          .where(eq(corporateAccounts.id, invoice.accountId))
          .for('no key update')
      }
      // A credit note drafted or approved on the invoice is finance's word on that bill: reversing
      // would void the invoice under it. Refused until it is withdrawn (pending) or settled with
      // finance (approved), checked under the account's lock so a new draft can't slip in.
      for (const invoice of invoices) {
        const notes = await tx
          .select({ status: creditNotes.status, numberText: creditNotes.numberText })
          .from(creditNotes)
          .where(
            and(
              eq(creditNotes.invoiceId, invoice.id),
              eq(creditNotes.organizationId, access.organizationId),
              inArray(creditNotes.status, ['pending', 'approved']),
            ),
          )
        if (notes.length) {
          const words = notes
            .map((n) =>
              n.status === 'approved' ? (n.numberText ?? 'approved') : 'waiting for approval',
            )
            .join(', ')
          throw reverseBlockedByCreditNote(invoice.numberText, words)
        }
      }
      // Step 3: the room. Someone else may have checked in to it since: refuse rather than put two
      // stays in one room.
      if (stay.roomId) {
        const [room] = await tx
          .select({ number: rooms.number })
          .from(rooms)
          .where(eq(rooms.id, stay.roomId))
          .for('update')
        const [other] = await tx
          .select({ firstName: guests.firstName, lastName: guests.lastName })
          .from(stays)
          .innerJoin(guests, eq(guests.id, stays.guestId))
          .where(
            and(
              eq(stays.roomId, stay.roomId),
              eq(stays.status, 'checked_in'),
              ne(stays.id, stay.id),
              // In the room today (a guest whose stay ended earlier is overdue, not in it now).
              gte(stays.departure, hotel.businessDate),
            ),
          )
          .limit(1)
        if (other) {
          throw roomOccupied(room?.number ?? '', `${other.firstName} ${other.lastName}`, guest)
        }
      }
      const now = new Date()
      const voided: { id: string; number: string }[] = []
      for (const invoice of invoices) {
        await reverseSettlement(tx, access, money, invoice.paymentId, input.reason, now)
        await voidInvoice(tx, access, invoice, hotel, input.reason, {
          now,
          by: 'reverse check-out',
          heldHotels,
        })
        voided.push({ id: invoice.id, number: invoice.numberText })
      }
      const version = stay.version + 1
      await tx
        .update(stays)
        .set({
          status: 'checked_in',
          checkedOutAt: null,
          checkedOutByMemberId: null,
          checkedOutByName: null,
          checkedOutDeviceId: null,
          checkedOutBusinessDate: null,
          version,
          updatedAt: now,
        })
        .where(eq(stays.id, stay.id))
      await tx
        .update(reservations)
        .set({
          status: reservationStatusFrom(
            money.loaded.stays.map((s) => (s.id === stay.id ? 'checked_in' : s.status)),
          ),
          updatedAt: now,
        })
        .where(eq(reservations.id, money.loaded.reservation.id))
      await tx
        .update(folios)
        .set({ status: 'open', settledAt: null, settledBusinessDate: null, updatedAt: now })
        .where(
          and(eq(folios.stayId, stay.id), eq(folios.status, 'settled'), ne(folios.letter, 'M')),
        )
      await tx.insert(reservationChanges).values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        reservationId: money.loaded.reservation.id,
        stayId: stay.id,
        kind: 'check_out_reverse',
        idempotencyKey: input.idempotencyKey,
        requestHash: hashOf(input),
        before: { status: 'checked_out', version: stay.version },
        after: { status: 'checked_in', version, reason: input.reason, invoicesVoided: voided },
        businessDate: hotel.businessDate,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
      })
      await recordAudit(tx, access, {
        action: 'stay.check_out_reversed',
        entityType: 'reservation',
        entityId: money.loaded.reservation.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        reason: input.reason,
        before: {
          status: 'checked_out',
          checkedOutAt: stay.checkedOutAt.toISOString(),
          checkedOutBy: stay.checkedOutByName,
        },
        after: {
          stayId: stay.id,
          reservationNumber: money.loaded.reservation.number,
          guestName: guest,
          roomId: stay.roomId,
          checkedOutBy: stay.checkedOutByName,
          checkedOutAt: stay.checkedOutAt.toISOString(),
          // "· invoice KHL-000119 voided" on the owner's report line.
          invoicesVoided: voided,
          exception: 'check_out_reversed',
          liveProperty: hotel.liveSince !== null,
        },
      })
      return { propertyId: hotel.id, result: { stayId: stay.id } }
    },
  )
  const {
    terms: _t,
    propertyId: _p,
    guestId: _g,
    roomId: _r,
    source: _s,
    payLaterReason: _l,
    ...out
  } = await stayView(db, input.stayId)
  return out
}

// The city ledger payment comes off the folio: a reversal payment row (no shift, the same invoice)
// and the reversal of its posting, so the folio owes its bill again. Nothing is deleted.
async function reverseSettlement(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  paymentId: string | null,
  reason: string,
  now: Date,
) {
  if (!paymentId) return
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId))
  if (!payment) return
  const [posting] = await tx
    .select()
    .from(folioPostings)
    .where(
      and(
        eq(folioPostings.paymentId, payment.id),
        eq(folioPostings.kind, 'payment'),
        sql`not exists (select 1 from folio_postings r where r.reverses_id = ${folioPostings.id})`,
      ),
    )
  const [already] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.reversesId, payment.id), isNull(payments.shiftId)))
  if (!posting || already) return
  const id = newId()
  await tx.insert(payments).values({
    ...payment,
    id,
    direction: 'out',
    reversesId: payment.id,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: money.hotel.businessDate,
    occurredAt: now,
    createdAt: now,
    updatedAt: now,
  })
  await writeReversal(
    tx,
    access,
    { propertyId: money.hotel.id, businessDate: money.hotel.businessDate },
    posting,
    { kind: 'void', reason, paymentId: id },
  )
}

// The stay's hotel and the hotels of the WHT on its folios' invoices, read without a lock. Another
// group's or an unknown stay gives none here; holdStay then refuses it as before.
async function hotelsOfReverse(tx: Tx, access: Access, stayId: string): Promise<string[]> {
  const [stay] = await tx
    .select({ propertyId: stays.propertyId })
    .from(stays)
    .where(and(eq(stays.id, stayId), eq(stays.organizationId, access.organizationId)))
  if (!stay) return []
  const folioIds = (
    await tx.select({ id: folios.id }).from(folios).where(eq(folios.stayId, stayId))
  ).map((f) => f.id)
  const invoices = await activeInvoiceOf(tx, folioIds)
  const wht = await whtHotelsOf(
    tx,
    access.organizationId,
    invoices.map((i) => i.id),
  )
  return [...new Set([stay.propertyId, ...wht])]
}
