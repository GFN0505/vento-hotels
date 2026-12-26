// Confirm payment — I've seen this in the bank account (decision 0055): someone with Take payment at
// the hotel, on their own open shift, records the held booking's transfer on Folio A through the
// desk's own take-payment path (the session reference unique in the group, Not confirmed until a
// manager confirms it or the statement matches it, as any desk transfer; the owner's own is final at
// once, decision 0041), the hold ends confirmed,
// the guest's confirmation is queued and the owner's report lists it. One transaction, idempotent by
// the dialog's key. Lock order as every money path: the hotel, the reservation, then the hold, so a
// release racing this waits, then finds it confirmed (or this finds it released and says so).
import {
  type ConfirmedTransfer,
  type ConfirmTransferInput,
  confirmTransferInputSchema,
  dec,
  maskAccountNumber,
  maskReference,
  newId,
  transferReferenceSchema,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { ownerSelfApproves } from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import {
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  type MoneyDb,
  requireMoney,
} from '../folios/context.ts'
import { referenceInvalid, TAKE_ONLY } from '../folios/errors.ts'
import { requireOpenStay } from '../folios/post.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { matchAfterPayments } from '../matching/run.ts'
import { applyConfirmation, findTransfer } from '../payments/confirm.ts'
import { takeInTx } from '../payments/take.ts'
import { type Access, can, scopeToProperties } from '../tenancy/access.ts'
import { holdEnded, holdNotFound, lockHold } from './context.ts'
import { receivedOn } from './release.ts'

// The hold and its booking's first stay (Folio A holds the transfer, as a desk deposit would), only
// at a hotel the person works at.
async function findHold(db: MoneyDb, access: Access, holdId: string) {
  const [hold] = await db
    .select({
      id: transferHolds.id,
      reservationId: transferHolds.reservationId,
      propertyId: transferHolds.propertyId,
    })
    .from(transferHolds)
    .innerJoin(
      reservations,
      and(
        eq(reservations.organizationId, transferHolds.organizationId),
        eq(reservations.id, transferHolds.reservationId),
      ),
    )
    .where(
      and(
        eq(transferHolds.organizationId, access.organizationId),
        eq(transferHolds.id, holdId),
        scopeToProperties(access, transferHolds.propertyId),
      ),
    )
  if (!hold) throw holdNotFound()
  const [stay] = await db
    .select({ id: stays.id })
    .from(stays)
    .where(eq(stays.reservationId, hold.reservationId))
    .orderBy(asc(stays.arrival), asc(stays.id))
    .limit(1)
  if (!stay) throw holdNotFound()
  return { ...hold, stayId: stay.id }
}

export async function confirmBookingTransfer(
  db: MoneyDb,
  access: Access,
  raw: ConfirmTransferInput,
): Promise<ConfirmedTransfer> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const input = confirmTransferInputSchema.parse(raw)
  const reference = transferReferenceSchema.safeParse(input.reference)
  if (!reference.success) throw referenceInvalid("Enter the transfer's session reference.")
  const found = await findHold(db, access, input.holdId)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'transfer_confirm', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      const { reservation } = money.loaded
      const hold = await lockHold(tx, reservation.id)
      if (!hold) throw holdNotFound()
      if (hold.status !== 'awaiting') throw holdEnded(hold.status, reservation.number)
      if (reservation.status !== 'confirmed') throw holdEnded('ended', reservation.number)
      // Already paid at the desk (the job ends such a hold at its time): never credit it twice.
      if (dec(await receivedOn(tx, reservation.id)).gte(hold.amount)) {
        throw holdEnded('ended', reservation.number)
      }
      requireOpenStay(money, 'A')
      const now = new Date()
      const taken = await takeInTx(
        tx,
        access,
        money,
        'A',
        [
          {
            id: newId(),
            method: 'bank_transfer',
            currency: 'NGN',
            amount: hold.amount,
            reference: reference.data,
            senderName: input.senderName,
            fxSource: 'cbn',
          },
        ],
        {
          occurredAt: now,
          deviceBusinessDate: money.hotel.businessDate,
          transferAccountId: hold.bankAccountId,
          kind: 'booking_transfer',
        },
      )
      const paymentId = taken.paymentIds[0]
      if (!paymentId) throw new Error('transfer not recorded')
      await tx
        .update(transferHolds)
        .set({
          status: 'confirmed',
          confirmedAt: now,
          confirmedByMemberId: access.memberId,
          confirmedByName: access.userName,
          paymentId,
          updatedAt: now,
        })
        .where(eq(transferHolds.id, hold.id))
      // Decision 0041: the owner has just said they saw it in the bank, so nobody else is asked.
      if (ownerSelfApproves(access) && can(access, 'payment.confirm_transfer')) {
        const { payment } = await findTransfer(tx, access, paymentId)
        await applyConfirmation(
          tx,
          access,
          {
            payment,
            businessDate: money.hotel.businessDate,
            reservationNumber: reservation.number,
            guestName: guestNameOf(money.loaded),
          },
          'direct',
          null,
        )
      }
      // The guest's confirmation now the money is seen (once per channel, ever).
      await queueMessages(tx, { reservationId: reservation.id, kind: 'confirmation' })
      await recordAudit(tx, access, {
        action: 'transfer_hold.confirmed',
        entityType: 'transfer_hold',
        entityId: hold.id,
        propertyId: money.hotel.id,
        businessDate: money.hotel.businessDate,
        after: {
          reservationNumber: reservation.number,
          guestName: guestNameOf(money.loaded),
          paymentId,
          amount: hold.amount,
          kind: hold.kind,
          source: hold.source,
          account: `${hold.bankName} ${maskAccountNumber(hold.accountNumber)}`,
          reference: maskReference(reference.data),
          senderName: input.senderName?.trim() || null,
          seenInBank: true,
          saidPaid: hold.saidPaidCount > 0,
          exception: 'booking_transfer_confirmed',
          liveProperty: money.hotel.liveSince !== null,
        },
      })
      return {
        propertyId: money.hotel.id,
        result: {
          holdId: hold.id,
          reservationId: reservation.id,
          number: reservation.number,
          paymentId,
          amount: hold.amount,
        },
      }
    },
  )
  // As any desk transfer: matched now if its statement line is already imported. Never fails it.
  await matchAfterPayments(db, access, [result.paymentId])
  return result
}
