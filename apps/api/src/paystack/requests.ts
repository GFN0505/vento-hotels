// paymentRequests.create / stop (spec: "Payment request"). Show account or Show QR makes a request
// in one transaction (brick 10's locks: the hotel, the reservation, the taker's own open shift FOR
// SHARE, the folio; then the connection FOR SHARE so a disconnect waits), one waiting per folio.
// After it commits, Paystack is asked for the one-time account or card link (8 seconds, one retry);
// a provider error marks the request failed and the desk falls back to brick 10's forms.

import {
  bookingSitePath,
  type CreatePaymentRequestInput,
  createPaymentRequestSchema,
  dec,
  type FolioLetter,
  grossUp,
  manageBookingPath,
  PAYSTACK_RULES,
  type PaymentRequestKind,
  type PaymentRequestView,
  requestReference,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { bookingSites, siteBookings } from '../db/schema/booking-site.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import {
  hashOf,
  holdStay,
  inMoneyTransaction,
  type MoneyStay,
  requireMoney,
  type Tx,
} from '../folios/context.ts'
import { TAKE_ONLY } from '../folios/errors.ts'
import { folioFor, liveOf, requireOpenFolio, requireOpenStay } from '../folios/post.ts'
import { holdMyShift } from '../payments/take.ts'
import { ProviderError } from '../providers/payments.ts'
import { paystackLapsed } from '../reservations/cover/lapsed.ts'
import type { Access } from '../tenancy/access.ts'
import { type PaystackDeps, providerFor, rateInForce, rateOf } from './context.ts'
import {
  alreadyWaiting,
  notConnected,
  notWaiting,
  testModeLive,
  tooLarge,
  tooSmall,
  unavailable,
} from './errors.ts'
import { findRequest, requestView } from './request-views.ts'
import { paystackOn } from './switch.ts'

export type NewRequestInTx = {
  id: string
  kind: PaymentRequestKind
  applied: string
  idempotencyKey: string
  walkIn: boolean
}

// The request, in the caller's transaction, which holds the hotel and the reservation (2, 2b).
export async function requestInTx(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  letter: FolioLetter,
  input: NewRequestInTx,
): Promise<string> {
  const { hotel } = money
  const shift = await holdMyShift(tx, access, hotel)
  const folio = await folioFor(tx, access, money, letter)
  requireOpenFolio(folio, hotel.timeZone)
  const [connection] = await tx
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.organizationId, access.organizationId),
        eq(paymentProviderConnections.entityId, hotel.entityId),
        eq(paymentProviderConnections.status, 'active'),
      ),
    )
    .for('share')
  if (!connection || !paystackOn()) throw notConnected()
  // Demo Paystack is a local stand-in, allowed on the demo's live hotels.
  if (connection.mode === 'test' && connection.provider !== 'demo' && hotel.liveSince) {
    throw testModeLive(hotel.entityName)
  }
  if (dec(input.applied).lessThan(PAYSTACK_RULES.minimum)) throw tooSmall(PAYSTACK_RULES.minimum)
  const [waiting] = await tx
    .select()
    .from(paymentRequests)
    .where(and(eq(paymentRequests.folioId, folio.id), eq(paymentRequests.status, 'waiting')))
  if (waiting) throw alreadyWaiting(waiting.gross, waiting.kind, waiting.id)
  const rate = await rateInForce(tx, connection.id, hotel.businessDate)
  const fee = grossUp({ applied: input.applied, rate: rateOf(rate), feePayer: connection.feePayer })
  const expiresAt = new Date(Date.now() + PAYSTACK_RULES.expiresMinutes * 60 * 1000)
  try {
    await tx.insert(paymentRequests).values({
      id: input.id,
      organizationId: access.organizationId,
      propertyId: hotel.id,
      folioId: folio.id,
      reservationId: money.loaded.reservation.id,
      stayId: money.stay.id,
      shiftId: shift.id,
      memberId: access.memberId,
      memberName: access.userName,
      deviceId: access.deviceId,
      connectionId: connection.id,
      kind: input.kind,
      reference: requestReference(input.id),
      applied: toAmount(input.applied),
      guestFee: fee.guestFee,
      gross: fee.gross,
      feePayer: connection.feePayer,
      feeRateId: rate.id,
      businessDate: hotel.businessDate,
      expiresAt,
      walkIn: input.walkIn,
      idempotencyKey: input.idempotencyKey,
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'payment_requests_one_waiting') {
      throw alreadyWaiting(fee.gross, input.kind, '')
    }
    throw error
  }
  await recordAudit(tx, access, {
    action: 'payment_request.created',
    entityType: 'payment_request',
    entityId: input.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      folioId: folio.id,
      folio: folio.letter,
      reservationNumber: money.loaded.reservation.number,
      kind: input.kind,
      applied: toAmount(input.applied),
      guestFee: fee.guestFee,
      gross: fee.gross,
      feePayer: connection.feePayer,
      feeRateId: rate.id,
      expiresAt: expiresAt.toISOString(),
      shiftId: shift.id,
      shiftNumber: shift.number,
      walkIn: input.walkIn,
      liveProperty: liveOf(money),
    },
  })
  return input.id
}

// Where Paystack sends the guest back: the booking's manage page, by its token only (never an
// amount or an id in the address).
// A link sent into a chat (Stage 6) has no manage page: the guest goes back to the hotel's booking
// site, or to our own address when the hotel has none; the chat says when the payment landed.
async function siteCallbackUrl(
  deps: PaystackDeps,
  request: { reservationId: string; propertyId: string; conversationId: string | null },
): Promise<string> {
  const [row] = await deps.db
    .select({ token: siteBookings.manageToken })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, request.reservationId))
  if (row) return `${deps.webOrigin}${manageBookingPath(row.token)}?paying=1`
  if (!request.conversationId) throw new Error('checkout request without a site booking')
  const [site] = await deps.db
    .select({ slug: bookingSites.slug, on: bookingSites.on })
    .from(bookingSites)
    .where(eq(bookingSites.propertyId, request.propertyId))
  return site?.on ? `${deps.webOrigin}${bookingSitePath(site.slug)}` : deps.webOrigin
}

// After the request commits: Paystack makes the account or the link. Asked once per request (a
// resend finds the account already there).
export async function askProvider(deps: PaystackDeps, requestId: string): Promise<void> {
  const [row] = await deps.db
    .select({ request: paymentRequests, connection: paymentProviderConnections })
    .from(paymentRequests)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .where(eq(paymentRequests.id, requestId))
  if (!row) return
  const { request, connection } = row
  if (request.status !== 'waiting' || request.accountNumber || request.checkoutUrl) return
  const provider = providerFor(deps.payments, connection)
  const ask = {
    reference: request.reference,
    gross: request.gross,
    email: `${request.reference}@${deps.payments.customerEmailDomain}`,
    expiresAt: request.expiresAt,
    metadata: {
      organizationId: request.organizationId,
      propertyId: request.propertyId,
      entityId: connection.entityId,
      requestId: request.id,
    },
  }
  try {
    if (request.kind === 'transfer') {
      const account = await provider.createTransferRequest(ask)
      await deps.db
        .update(paymentRequests)
        .set({
          accountNumber: account.accountNumber,
          bankName: account.bankName,
          accountName: account.accountName || connection.businessName,
          nextCheckAt: new Date(Date.now() + 60_000),
        })
        .where(eq(paymentRequests.id, request.id))
    } else if (request.kind === 'checkout') {
      // The booking site (Stage 4 brick 2): Paystack's own page, then back to the booking's page.
      const link = await provider.createCheckoutRequest({
        ...ask,
        callbackUrl: await siteCallbackUrl(deps, request),
      })
      await deps.db
        .update(paymentRequests)
        .set({ checkoutUrl: link.checkoutUrl, nextCheckAt: new Date(Date.now() + 60_000) })
        .where(eq(paymentRequests.id, request.id))
    } else {
      const link = await provider.createCardRequest(ask)
      await deps.db
        .update(paymentRequests)
        .set({ checkoutUrl: link.checkoutUrl, nextCheckAt: new Date(Date.now() + 60_000) })
        .where(eq(paymentRequests.id, request.id))
    }
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : 'unavailable'
    await deps.db.transaction(async (tx) => {
      await tx
        .update(paymentRequests)
        .set({ status: 'failed', failedCode: code, nextCheckAt: null })
        .where(and(eq(paymentRequests.id, request.id), eq(paymentRequests.status, 'waiting')))
      await recordSystemAudit(
        tx,
        request.organizationId,
        {
          action: 'payment_request.failed',
          entityType: 'payment_request',
          entityId: request.id,
          propertyId: request.propertyId,
          businessDate: request.businessDate,
          after: {
            code,
            detail: error instanceof ProviderError ? error.detail : 'error',
            requestedBy: request.memberName,
            walkIn: request.walkIn,
          },
        },
        'Paystack',
      )
      // Brick 13b: a stay checked in on a request Paystack never made is not covered.
      await paystackLapsed(tx, { ...request, status: 'failed' })
    })
    if (code === 'amount_too_large') throw tooLarge(request.applied)
    throw unavailable()
  }
}

export async function createPaymentRequest(
  deps: PaystackDeps,
  access: Access,
  raw: CreatePaymentRequestInput,
): Promise<PaymentRequestView> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const input = createPaymentRequestSchema.parse(raw)
  const result = await inMoneyTransaction(
    deps.db,
    access,
    { key: input.idempotencyKey, kind: 'paystack_request', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, input.stayId)
      requireOpenStay(money, input.letter)
      const id = await requestInTx(tx, access, money, input.letter, {
        id: input.id,
        kind: input.kind,
        applied: input.applied,
        idempotencyKey: input.idempotencyKey,
        walkIn: false,
      })
      return { propertyId: money.hotel.id, result: { requestId: id } }
    },
  )
  await askProvider(deps, result.requestId)
  return requestView(deps.db, result.requestId)
}

export async function stopRequest(
  deps: PaystackDeps,
  access: Access,
  input: { id: string },
): Promise<PaymentRequestView> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const found = await findRequest(deps.db, access, input.id)
  await deps.db.transaction(async (tx) => {
    const money = await holdStay(tx, access, found.stayId)
    const [row] = await tx
      .select()
      .from(paymentRequests)
      .where(eq(paymentRequests.id, found.id))
      .for('update')
    if (row?.status !== 'waiting') throw notWaiting()
    await tx
      .update(paymentRequests)
      .set({ status: 'stopped', stoppedByName: access.userName, stoppedAt: new Date() })
      .where(eq(paymentRequests.id, row.id))
    await recordAudit(tx, access, {
      action: 'payment_request.stopped',
      entityType: 'payment_request',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: money.hotel.businessDate,
      after: {
        kind: row.kind,
        gross: row.gross,
        applied: row.applied,
      },
    })
    await paystackLapsed(tx, { ...row, status: 'stopped' })
  })
  return requestView(deps.db, found.id)
}
