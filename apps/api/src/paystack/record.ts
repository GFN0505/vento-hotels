// recordProviderPayment (spec: "Recording a payment"): the one path from Paystack's money to the
// folio, used by the webhook's job, the server's checks and Check now. Verify Transaction by our
// reference with the connection's key, and record only a `success` in NGN with our reference (the
// webhook body's amount is never used). Then, in one transaction and brick 10's lock order plus the
// request last: the reservation, the request's shift FOR SHARE (whatever its status: Paystack money
// is never in the drawer), the folio, the request FOR UPDATE. A paid request is a no-op.
import { dec, feeOn, maskReference, newId, paystackPaymentWords, toAmount } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import { afterSitePayment } from '../booking-site/paid.ts'
import { cashierShifts } from '../db/schema/cash.ts'
import { payments } from '../db/schema/folios.ts'
import {
  type ConnectionRow,
  type PaymentRequestRow,
  paymentProviderConnections,
  paymentProviderFeeRates,
  paymentRequests,
} from '../db/schema/paystack.ts'
import { guestNameOf, holdStay, lockFolios, type Tx } from '../folios/context.ts'
import { liveOf } from '../folios/post.ts'
import { writePaymentPosting } from '../folios/write.ts'
import { paidLineInChat } from '../inbox/pay-link.ts'
import { logger } from '../observability/log.ts'
import type { Verified } from '../providers/payments.ts'
import { type PaystackDeps, providerFor, rateOf, requesterAccess } from './context.ts'

export type RecordOutcome = 'recorded' | 'duplicate' | 'pending' | 'mismatch'

async function loadRequest(deps: PaystackDeps, requestId: string) {
  const [row] = await deps.db
    .select({ request: paymentRequests, connection: paymentProviderConnections })
    .from(paymentRequests)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .where(eq(paymentRequests.id, requestId))
  return row
}

// What Verify says, checked against the request; a reason when it isn't ours to record.
export function verdict(
  request: Pick<PaymentRequestRow, 'reference' | 'organizationId'>,
  verified: Verified | null,
): 'ok' | 'pending' | 'mismatch' {
  if (verified?.status !== 'success') return 'pending'
  if (verified.reference !== request.reference || verified.currency !== 'NGN') return 'mismatch'
  const org = verified.metadata.organizationId
  if (org && org !== request.organizationId) return 'mismatch'
  return 'ok'
}

export async function recordProviderPayment(
  deps: PaystackDeps,
  requestId: string,
): Promise<RecordOutcome> {
  const found = await loadRequest(deps, requestId)
  if (!found) return 'mismatch'
  if (found.request.status === 'paid') return 'duplicate'
  if (found.request.status === 'failed') return 'mismatch'
  const verified = await providerFor(deps.payments, found.connection).verify(
    found.request.reference,
  )
  const checked = verdict(found.request, verified)
  if (checked === 'mismatch') {
    logger.warn({ requestId, connectionId: found.connection.id }, 'Paystack verify mismatch')
  }
  if (checked !== 'ok' || !verified) return checked === 'ok' ? 'pending' : checked
  return deps.db.transaction((tx) => writePayment(tx, found.request, found.connection, verified))
}

async function writePayment(
  tx: Tx,
  first: PaymentRequestRow,
  connection: ConnectionRow,
  verified: Verified,
): Promise<RecordOutcome> {
  // The booking site's checkout has no person and no shift (Stage 4 brick 2): "Booking site".
  const access = requesterAccess(first.organizationId, {
    memberId: first.memberId,
    name: first.memberName,
  })
  const money = await holdStay(tx, access, first.stayId)
  if (first.shiftId) {
    await tx
      .select({ id: cashierShifts.id })
      .from(cashierShifts)
      .where(eq(cashierShifts.id, first.shiftId))
      .for('share')
  }
  const locked = await lockFolios(tx, first.stayId)
  const folio = locked.find((f) => f.id === first.folioId)
  const [request] = await tx
    .select()
    .from(paymentRequests)
    .where(eq(paymentRequests.id, first.id))
    .for('update')
  if (!folio || !request) return 'mismatch'
  if (request.status === 'paid') return 'duplicate'
  const { hotel } = money
  const [rate] = await tx
    .select()
    .from(paymentProviderFeeRates)
    .where(eq(paymentProviderFeeRates.id, request.feeRateId))
  const received = dec(verified.amount)
  const providerFee = verified.fee ?? (rate ? feeOn(verified.amount, rateOf(rate)) : '0.00')
  const differed = !received.equals(request.gross)
  // Money that arrived is always recorded: a different amount pays what reached the hotel.
  const applied = !differed
    ? dec(request.applied)
    : request.feePayer === 'hotel'
      ? received
      : received.minus(providerFee)
  if (!applied.greaterThan(0)) {
    logger.warn({ requestId: request.id }, 'Paystack amount below its fee; not recorded')
    // Money reached Paystack but nothing was posted: on the record for the owner and finance.
    await recordSystemAudit(
      tx,
      request.organizationId,
      {
        action: 'payment.not_recorded',
        entityType: 'folio',
        entityId: folio.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          provider: 'paystack',
          why: 'at_or_below_fee',
          gross: toAmount(received),
          actualFee: toAmount(providerFee),
          requestId: request.id,
          reference: maskReference(request.reference),
          transactionId: verified.transactionId,
          reservationNumber: money.loaded.reservation.number,
        },
      },
      'Paystack',
    )
    return 'mismatch'
  }
  const late = request.status === 'stopped' || request.status === 'expired'
  const paymentId = newId()
  const words = paystackPaymentWords({
    providerChannel: verified.channel === 'card' ? 'card' : 'bank_transfer',
    cardBrand: verified.cardBrand,
    cardLast4: verified.cardLast4,
  })
  await tx.insert(payments).values({
    id: paymentId,
    organizationId: request.organizationId,
    propertyId: request.propertyId,
    folioId: folio.id,
    shiftId: request.shiftId,
    direction: 'in',
    method: 'paystack',
    currency: 'NGN',
    amount: toAmount(applied),
    amountNgn: toAmount(applied),
    reference: request.reference,
    deposit: money.stay.status === 'confirmed',
    byMemberId: request.memberId,
    byName: request.memberName,
    deviceId: request.deviceId,
    businessDate: hotel.businessDate,
    occurredAt: verified.paidAt ?? new Date(),
    providerConnectionId: connection.id,
    providerReference: request.reference,
    paymentRequestId: request.id,
    providerChannel: verified.channel === 'card' ? 'card' : 'bank_transfer',
    guestFee: toAmount(received.minus(applied)),
    grossPaid: toAmount(received),
    providerFee: toAmount(providerFee),
    cardBrand: verified.cardBrand,
    cardLast4: verified.cardLast4,
    senderBank: verified.senderBank,
    amountDiffered: differed,
    late,
  })
  await writePaymentPosting(
    tx,
    access,
    { propertyId: hotel.id, businessDate: hotel.businessDate },
    {
      folioId: folio.id,
      paymentId,
      kind: 'payment',
      gross: toAmount(applied.negated()),
      description: `Payment · ${words}`,
      reference: maskReference(request.reference),
    },
  )
  await tx
    .update(paymentRequests)
    .set({ status: 'paid', paymentId, nextCheckAt: null })
    .where(eq(paymentRequests.id, request.id))
  // Stage 6: a link sent into a chat says so in the chat.
  await paidLineInChat(tx, request, toAmount(applied))
  if (request.kind === 'checkout') {
    await afterSitePayment(tx, {
      organizationId: request.organizationId,
      propertyId: hotel.id,
      reservationId: money.loaded.reservation.id,
      number: money.loaded.reservation.number,
      guestName: guestNameOf(money.loaded),
      paymentId,
      applied: toAmount(applied),
    })
  }
  if (received.greaterThan(request.gross)) {
    await tx
      .update(paymentProviderConnections)
      .set({ overpaidOn: hotel.businessDate })
      .where(eq(paymentProviderConnections.id, connection.id))
  }
  await recordSystemAudit(
    tx,
    request.organizationId,
    {
      action: 'payment.taken',
      entityType: 'folio',
      entityId: folio.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        paymentId,
        folio: folio.letter,
        reservationNumber: money.loaded.reservation.number,
        guestName: guestNameOf(money.loaded),
        method: 'paystack',
        provider: 'paystack',
        confirmedBy: 'paystack',
        actor: 'system',
        requestedBy: request.memberName,
        requestedByMemberId: request.memberId,
        ...(request.kind === 'checkout' ? { bookingSite: true } : {}),
        channel: verified.channel,
        applied: toAmount(applied),
        guestFee: toAmount(received.minus(applied)),
        gross: toAmount(received),
        actualFee: toAmount(providerFee),
        amountDiffered: differed,
        late,
        requestId: request.id,
        reference: maskReference(request.reference),
        transactionId: verified.transactionId,
        shiftId: request.shiftId,
        deposit: money.stay.status === 'confirmed',
        afterCheckOut: folio.status !== 'open',
        liveProperty: liveOf(money),
      },
    },
    'Paystack',
  )
  return 'recorded'
}

// For the expiry job and Check now: whether anything is still owed is read under no lock.
export const requestIsPaid = async (deps: PaystackDeps, requestId: string) =>
  (
    await deps.db.execute<{ status: string }>(
      sql`select status from payment_requests where id = ${requestId}::uuid`,
    )
  ).rows[0]?.status === 'paid'
