// How a payment request reads on the waiting sheet and the folio's waiting card: the amounts, the
// one-time account or the card QR (an SVG made here, so the web bundle carries no QR library), the
// countdown's end, who asked, and the payment once Paystack verified it.
import { dec, PAYSTACK_RULES, type PaymentRequestView, toAmount } from '@vento/shared'
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { renderSVG } from 'uqr'
import { folios, payments } from '../db/schema/folios.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { balanceOf, requireFolioRead } from '../folios/context.ts'
import { paidSql } from '../reservations/paid.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import type { Reader } from './context.ts'
import { requestNotFound } from './errors.ts'

const checkFrom = (row: { createdAt: Date; lastCheckAt: Date | null }) => {
  const first = row.createdAt.getTime() + PAYSTACK_RULES.checkNowAfterSeconds * 1000
  const again = (row.lastCheckAt?.getTime() ?? 0) + PAYSTACK_RULES.checkNowEverySeconds * 1000
  return new Date(Math.max(first, again)).toISOString()
}

export async function requestViews(db: Reader, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, PaymentRequestView>()
  const rows = await db
    .select({
      request: paymentRequests,
      letter: folios.letter,
      provider: paymentProviderConnections.provider,
      hotelName: properties.name,
      timeZone: properties.timeZone,
      roomNumber: rooms.number,
      quotedTotal: reservations.quotedTotal,
      paid: paidSql,
      payment: {
        id: payments.id,
        applied: payments.amountNgn,
        received: payments.grossPaid,
        differed: payments.amountDiffered,
        late: payments.late,
      },
    })
    .from(paymentRequests)
    .innerJoin(folios, eq(folios.id, paymentRequests.folioId))
    .innerJoin(
      paymentProviderConnections,
      eq(paymentProviderConnections.id, paymentRequests.connectionId),
    )
    .innerJoin(properties, eq(properties.id, paymentRequests.propertyId))
    .innerJoin(stays, eq(stays.id, paymentRequests.stayId))
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .leftJoin(payments, eq(payments.id, paymentRequests.paymentId))
    .where(inArray(paymentRequests.id, [...ids]))
  const out = new Map<string, PaymentRequestView>()
  for (const row of rows) {
    const r = row.request
    out.set(r.id, {
      id: r.id,
      propertyId: r.propertyId,
      folioId: r.folioId,
      stayId: r.stayId,
      letter: row.letter,
      kind: r.kind,
      status: r.status,
      applied: r.applied,
      guestFee: r.guestFee,
      gross: r.gross,
      feePayer: r.feePayer,
      expiresAt: r.expiresAt.toISOString(),
      account:
        r.accountNumber && r.bankName
          ? { number: r.accountNumber, bank: r.bankName, name: r.accountName ?? '' }
          : null,
      checkoutUrl: r.checkoutUrl,
      qrSvg: r.checkoutUrl ? renderSVG(r.checkoutUrl, { border: 1 }) : null,
      askedByName: r.memberName,
      askedAt: r.createdAt.toISOString(),
      stoppedByName: r.stoppedByName,
      stoppedAt: r.stoppedAt?.toISOString() ?? null,
      payment:
        row.payment?.id && row.payment.received
          ? {
              id: row.payment.id,
              applied: row.payment.applied,
              received: row.payment.received,
              differed: row.payment.differed,
              late: row.payment.late,
            }
          : null,
      checkFrom: checkFrom(r),
      demo: row.provider === 'demo',
      hotelName: row.hotelName,
      roomNumber: row.roomNumber ?? null,
      timeZone: row.timeZone,
      balance: await balanceOf(db, r.folioId),
      stayLeft: toAmount(dec(row.quotedTotal).minus(row.paid)),
    })
  }
  return out
}

export async function requestView(db: Reader, id: string): Promise<PaymentRequestView> {
  const view = (await requestViews(db, [id])).get(id)
  if (!view) throw requestNotFound()
  return view
}

// A request in the caller's group and hotels, else "not found" (another group's id never shows).
export async function findRequest(db: Reader, access: Access, id: string) {
  const [row] = await db
    .select()
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.id, id),
        eq(paymentRequests.organizationId, access.organizationId),
        scopeToProperties(access, paymentRequests.propertyId),
      ),
    )
  if (!row) throw requestNotFound()
  return row
}

// The folio's waiting request, or the latest that ended without a payment on this business date.
export async function folioRequest(db: Reader, folioId: string, businessDate: string) {
  const [row] = await db
    .select({ id: paymentRequests.id })
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.folioId, folioId),
        sql`(${paymentRequests.status} = 'waiting' or (${paymentRequests.status} in ('expired', 'stopped', 'failed') and ${paymentRequests.businessDate} = ${businessDate}))`,
      ),
    )
    .orderBy(sql`(${paymentRequests.status} = 'waiting') desc`, desc(paymentRequests.createdAt))
    .limit(1)
  return row ? requestView(db, row.id) : null
}

export async function getPaymentRequest(db: Reader, access: Access, input: { id: string }) {
  requireFolioRead(access)
  const row = await findRequest(db, access, input.id)
  return requestView(db, row.id)
}

// The stay's waiting request, if any (check-out waits for it).
export async function waitingOnStay(db: Reader, stayId: string) {
  const [row] = await db
    .select({ id: paymentRequests.id, gross: paymentRequests.gross, kind: paymentRequests.kind })
    .from(paymentRequests)
    .innerJoin(folios, eq(folios.id, paymentRequests.folioId))
    .where(
      and(
        eq(paymentRequests.stayId, stayId),
        eq(paymentRequests.status, 'waiting'),
        // A group's master folio, on its first stay, isn't that guest's to wait for (brick 14).
        ne(folios.letter, 'M'),
      ),
    )
    .limit(1)
  return row
}
