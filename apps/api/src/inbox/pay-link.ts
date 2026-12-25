// Payment links sent into a chat with a booking (Stage 6, spec: docs/specs/stage-6-book-from-chat.md).
// A link is a Paystack request of the booking site's kind `checkout`: no cashier shift, no person
// taking money, so night audit's waiting checks and the desk's cover leave it out until it's paid.
// It carries the chat's id, waits 24 hours, and lands on the first stay's Folio A through the same
// recordProviderPayment as every Paystack payment. Sending a booking again stops the chat's earlier
// link; a desk request already waiting on the folio is refused with its own message.

import { ORPCError } from '@orpc/server'
import {
  dec,
  formatNaira,
  grossUp,
  INBOX_RULES,
  newId,
  nightsBetween,
  PAYSTACK_RULES,
  requestReference,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { companyConnection, connectionProblem } from '../booking-site/pay.ts'
import type { Database } from '../db/client.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { ensureFolio, type MoneyStay, type Tx } from '../folios/context.ts'
import { rateInForce, rateOf } from '../paystack/context.ts'
import { alreadyWaiting } from '../paystack/errors.ts'
import type { Access } from '../tenancy/access.ts'

type Reader = Pick<Database, 'select'>

// The hotel's company can take a link now: an active connection, not a test key on a live hotel.
export async function payLinksAt(
  db: Reader,
  organizationId: string,
  hotel: { entityId: string; liveSince: string | null },
): Promise<boolean> {
  const connection = await companyConnection(db, organizationId, hotel.entityId)
  return connection !== undefined && connectionProblem(connection, hotel) === null
}

// The chat's waiting link, if any (the newest), with its provider (Demo Paystack on local servers).
export async function waitingPayLink(
  db: Reader,
  conversationId: string,
): Promise<{ id: string; provider: 'paystack' | 'demo' } | null> {
  const [row] = await db
    .select({ id: paymentRequests.id, provider: paymentProviderConnections.provider })
    .from(paymentRequests)
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .where(
      and(
        eq(paymentRequests.conversationId, conversationId),
        eq(paymentRequests.status, 'waiting'),
      ),
    )
    .orderBy(sql`${paymentRequests.createdAt} desc`)
    .limit(1)
  return row ?? null
}

// What a link can ask: the whole stay, or the booking's deposit due (the plan's deposit rule), else
// the first night of each stay. At least Paystack's minimum, at most the total.
export function payAmounts(money: MoneyStay): { total: string; deposit: string } {
  const { reservation, stays } = money.loaded
  const live = stays.filter((s) => s.status !== 'cancelled' && s.status !== 'no_show')
  const total = dec(reservation.quotedTotal)
  const firstNights = live.reduce(
    (sum, stay) =>
      sum.plus(dec(stay.quotedTotal).dividedBy(nightsBetween(stay.arrival, stay.departure))),
    dec('0'),
  )
  const asked = reservation.depositDue ? dec(reservation.depositDue) : firstNights
  const floored = asked.lessThan(PAYSTACK_RULES.minimum) ? dec(PAYSTACK_RULES.minimum) : asked
  const deposit = floored.greaterThan(total) ? total : floored
  return { total: toAmount(total), deposit: toAmount(deposit) }
}

export type ChatLink = { id: string; applied: string; gross: string; guestFee: string }

// The link's request, in the caller's transaction, which holds the stay (holdStay: the hotel and the
// reservation). The chat's earlier waiting links stop first; the connection is held FOR SHARE so a
// disconnect waits, as for every Paystack request.
export async function chatLinkInTx(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  input: { conversationId: string; applied: string },
): Promise<ChatLink> {
  const { hotel } = money
  const folio = await ensureFolio(
    tx,
    access,
    { stay: money.stay, number: money.loaded.reservation.number },
    'A',
  )
  const stopped = await tx
    .update(paymentRequests)
    .set({ status: 'stopped', stoppedByName: access.userName, stoppedAt: new Date() })
    .where(
      and(
        eq(paymentRequests.organizationId, access.organizationId),
        eq(paymentRequests.conversationId, input.conversationId),
        eq(paymentRequests.status, 'waiting'),
      ),
    )
    .returning()
  for (const row of stopped) {
    await recordAudit(tx, access, {
      action: 'payment_request.stopped',
      entityType: 'payment_request',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      reason: 'A new link was sent in the chat',
      after: { kind: row.kind, gross: row.gross, applied: row.applied },
    })
  }
  const [waiting] = await tx
    .select()
    .from(paymentRequests)
    .where(and(eq(paymentRequests.folioId, folio.id), eq(paymentRequests.status, 'waiting')))
  if (waiting) throw alreadyWaiting(waiting.gross, waiting.kind, waiting.id)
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
  if (!connection || connectionProblem(connection, hotel)) throw noPayLinks()
  const rate = await rateInForce(tx, connection.id, hotel.businessDate)
  const fee = grossUp({ applied: input.applied, rate: rateOf(rate), feePayer: connection.feePayer })
  const id = newId()
  const expiresAt = new Date(Date.now() + INBOX_RULES.payLinkHours * 60 * 60 * 1000)
  await tx.insert(paymentRequests).values({
    id,
    organizationId: access.organizationId,
    propertyId: hotel.id,
    folioId: folio.id,
    reservationId: money.loaded.reservation.id,
    stayId: money.stay.id,
    // A link asks no one at the desk to take money: no shift and no member (kind `checkout`).
    shiftId: null,
    memberId: null,
    memberName: access.userName,
    deviceId: access.deviceId,
    connectionId: connection.id,
    kind: 'checkout',
    reference: requestReference(id),
    applied: toAmount(input.applied),
    guestFee: fee.guestFee,
    gross: fee.gross,
    feePayer: connection.feePayer,
    feeRateId: rate.id,
    businessDate: hotel.businessDate,
    expiresAt,
    conversationId: input.conversationId,
    idempotencyKey: newId(),
  })
  await recordAudit(tx, access, {
    action: 'payment_request.created',
    entityType: 'payment_request',
    entityId: id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      folioId: folio.id,
      folio: folio.letter,
      reservationNumber: money.loaded.reservation.number,
      kind: 'checkout',
      channel: 'Guest inbox',
      conversationId: input.conversationId,
      reference: requestReference(id),
      applied: toAmount(input.applied),
      guestFee: fee.guestFee,
      gross: fee.gross,
      feePayer: connection.feePayer,
      feeRateId: rate.id,
      expiresAt: expiresAt.toISOString(),
      liveProperty: hotel.liveSince !== null,
    },
  })
  return { id, applied: toAmount(input.applied), gross: fee.gross, guestFee: fee.guestFee }
}

export const noPayLinks = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Connect Paystack in Settings › Payments to send a payment link.',
    data: { code: 'NO_PAY_LINKS' },
  })

// A chat link paid: a line in its chat, in the payment's transaction ("Paid ₦150,000 · confirmed
// by Paystack"). A chat deleted since (NDPA) has no line to add.
export async function paidLineInChat(
  tx: Tx,
  request: { conversationId: string | null; reservationId: string },
  applied: string,
): Promise<void> {
  if (!request.conversationId) return
  const [chat] = await tx
    .select({
      organizationId: conversations.organizationId,
      propertyId: conversations.propertyId,
      channel: conversations.channel,
    })
    .from(conversations)
    .where(eq(conversations.id, request.conversationId))
  if (!chat) return
  const line = `Paid ${formatNaira(applied)} · confirmed by Paystack`
  // The chat rises in the list, so the desk sees the payment.
  await tx
    .update(conversations)
    .set({ lastMessageAt: new Date(), lastPreview: line, updatedAt: new Date() })
    .where(eq(conversations.id, request.conversationId))
  await tx.insert(conversationMessages).values({
    ...chat,
    conversationId: request.conversationId,
    direction: 'system',
    kind: 'system',
    body: line,
    status: 'received',
    sentByName: 'Paystack',
    reservationId: request.reservationId,
  })
}
