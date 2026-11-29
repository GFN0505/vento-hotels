// paymentRequests.create / stop (spec: "Payment request"). Show account or Show QR makes a request
// in one transaction (brick 10's locks: the hotel, the reservation, the taker's own open shift FOR
// SHARE, the folio; then the connection FOR SHARE so a disconnect waits), one waiting per folio.
// After it commits, Paystack is asked for the one-time account or card link (8 seconds, one retry);
// a provider error marks the request failed and the desk falls back to brick 10's forms.
import {
  type CreatePaymentRequestInput,
  createPaymentRequestSchema,
  dec,
  type FolioLetter,
  grossUp,
  PAYSTACK_RULES,
  type PaymentRequestKind,
  type PaymentRequestView,
  requestReference,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { properties } from '../db/schema/tenancy.ts'
import {
  balanceOf,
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
  if (!connection) throw notConnected()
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
            // A walk-in checked in on a request Paystack never made: walk-in not paid.
            ...(await walkInUnpaid(tx, request, await isLive(tx, request.propertyId))),
          },
        },
        'Paystack',
      )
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
      requireOpenStay(money)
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

const isLive = async (db: Pick<Tx, 'select'>, propertyId: string) => {
  const [row] = await db
    .select({ liveSince: properties.liveSince })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return Boolean(row?.liveSince)
}

// The walk-in-not-paid exception (brick 10) when a walk-in's request ends without a payment and
// Folio A still owes.
export async function walkInUnpaid(
  db: Pick<Tx, 'select' | 'execute'>,
  request: { walkIn: boolean; folioId: string },
  live: boolean,
) {
  if (!request.walkIn) return {}
  const owed = dec(await balanceOf(db, request.folioId))
  return owed.greaterThan(0) ? { exception: 'walk_in_unpaid', liveProperty: live } : {}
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
        ...(await walkInUnpaid(tx, row, liveOf(money))),
      },
    })
  })
  return requestView(deps.db, found.id)
}
