// Brick 10's approval kinds (decision 0027): a refund over the requester's `refund` limit; a void
// (same business date) or correction (earlier) of a posting the requester can't reverse; and a desk
// transfer for a manager to confirm in the bank app. Evaluated from the stored rows (the client
// sends only the ids and the reason); bound by the hashes in folios/bindings.ts, checked again when
// the refund, void or confirmation uses the approval. A transfer can never be confirmed by the
// person who took it, so the taker is left out of the approvers.
import {
  dec,
  type FolioApprovalSubject,
  folioLabel,
  formatRateDate,
  maskReference,
  type Permission,
  type RefundTarget,
  roleLabel,
  toAmount,
  type VoidTarget,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { folios, paymentConfirmations } from '../../db/schema/folios.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { refundBinding, transferBinding, voidBinding } from '../../folios/bindings.ts'
import { balanceOf, requireFolioRead } from '../../folios/context.ts'
import { naira, refundOverCredit, transferAlreadyConfirmed } from '../../folios/errors.ts'
import { findPosting } from '../../folios/post.ts'
import { findTransfer } from '../../payments/confirm.ts'
import { findFolio, refundedToday, refundLimit } from '../../payments/refund.ts'
import { readBookingHotel } from '../../reservations/context.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { ownerSelfApproves } from '../owner-self-approval.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export type EvaluatedFolio = {
  kind: 'refund' | 'posting_void' | 'transfer_confirmation'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'limit' | 'role'
  // Who may never approve it (the transfer's taker).
  excluded: string | null
}

async function aboutFolio(db: Reader, folioId: string) {
  const [row] = await db
    .select({
      letter: folios.letter,
      payerName: folios.payerName,
      stayId: folios.stayId,
      number: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
    })
    .from(folios)
    .innerJoin(reservations, eq(reservations.id, folios.reservationId))
    .innerJoin(stays, eq(stays.id, folios.stayId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(folios.id, folioId))
  if (!row) throw new Error('folio vanished')
  return row
}

function requester(access: Access, context: Context, limit: string | null) {
  return {
    requesterName: access.userName,
    requesterRole: roleLabel(access.role).toLowerCase(),
    requesterLimit: limit,
    deviceName: context.deviceName,
  }
}

export async function evaluateRefund(
  db: Reader,
  access: Access,
  target: RefundTarget,
  context: Context,
): Promise<EvaluatedFolio> {
  requireFolioRead(access)
  const folio = await findFolio(db, access, target.folioId)
  const hotel = await readBookingHotel(db, access, folio.propertyId)
  const about = await aboutFolio(db, folio.id)
  const amount = toAmount(target.amount)
  const credit = dec(await balanceOf(db, folio.id)).negated()
  if (dec(amount).greaterThan(credit))
    throw refundOverCredit(toAmount(credit.greaterThan(0) ? credit : '0'))
  // The limit is per business date: the approver covers today's total with this refund.
  const today = await refundedToday(db, access, hotel)
  const total = toAmount(dec(today).plus(amount))
  return {
    kind: 'refund',
    permission: 'refund',
    hotel,
    value: total,
    bindingHash: refundBinding({
      ...target,
      amount,
      originalPaymentId: target.originalPaymentId,
      today,
    }),
    subject: {
      folioAction: 'refund',
      hotelName: hotel.name,
      guestName: `${about.firstName} ${about.lastName}`,
      reservationNumber: about.number,
      roomNumber: about.roomNumber,
      folioLabel: folioLabel(about.letter, about.payerName),
      amount,
      what: target.method === 'cash' ? 'Cash from the drawer' : 'Bank transfer to guest',
      detail:
        today === '0.00'
          ? `Credit ${naira(toAmount(credit))}`
          : `Credit ${naira(toAmount(credit))} · ${naira(today)} already refunded today`,
      correction: false,
      reason: target.reason.trim(),
      ...requester(access, context, refundLimit(access)),
    },
    actionKey: target.idempotencyKey,
    requesterLimit: refundLimit(access),
    order: 'limit',
    excluded: null,
  }
}

export async function evaluateVoid(
  db: Reader,
  access: Access,
  target: VoidTarget,
  context: Context,
): Promise<EvaluatedFolio> {
  requireFolioRead(access)
  const found = await findPosting(db, access, target.postingId)
  const hotel = await readBookingHotel(db, access, found.posting.propertyId)
  const about = await aboutFolio(db, found.posting.folioId)
  const correction =
    found.posting.businessDate !== hotel.businessDate || found.posting.source === 'room_night'
  const amount = toAmount(dec(found.posting.gross).abs())
  return {
    kind: 'posting_void',
    permission: correction ? 'folio.correct_after_audit' : 'folio.void_same_day',
    hotel,
    value: amount,
    bindingHash: voidBinding({
      postingId: found.posting.id,
      gross: found.posting.gross,
      reason: target.reason,
    }),
    subject: {
      folioAction: 'posting_void',
      hotelName: hotel.name,
      guestName: `${about.firstName} ${about.lastName}`,
      reservationNumber: about.number,
      roomNumber: about.roomNumber,
      folioLabel: folioLabel(about.letter, about.payerName),
      amount,
      what: found.posting.description ?? found.posting.chargeCode ?? 'Payment',
      detail: `Posted ${formatRateDate(found.posting.businessDate, true)} by ${found.posting.byName}`,
      correction,
      reason: target.reason.trim(),
      ...requester(access, context, null),
    },
    actionKey: found.posting.id,
    requesterLimit: null,
    order: 'role',
    excluded: null,
  }
}

const clock = (timeZone: string, at: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(at)

export async function evaluateTransfer(
  db: Reader,
  access: Access,
  target: { paymentId: string },
  context: Context,
): Promise<EvaluatedFolio> {
  requireFolioRead(access)
  const found = await findTransfer(db, access, target.paymentId)
  const p = found.payment
  const hotel = await readBookingHotel(db, access, p.propertyId)
  if (found.confirmed) {
    const [done] = await db
      .select({ name: paymentConfirmations.confirmedByName, at: paymentConfirmations.createdAt })
      .from(paymentConfirmations)
      .where(
        and(
          eq(paymentConfirmations.organizationId, access.organizationId),
          eq(paymentConfirmations.paymentId, p.id),
        ),
      )
    throw transferAlreadyConfirmed(
      done?.name ?? 'A manager',
      clock(hotel.timeZone, done?.at ?? new Date()),
    )
  }
  const about = await aboutFolio(db, found.folioId)
  return {
    kind: 'transfer_confirmation',
    permission: 'payment.confirm_transfer',
    hotel,
    value: p.amountNgn,
    bindingHash: transferBinding({ paymentId: p.id, amountNgn: p.amountNgn }),
    subject: {
      folioAction: 'transfer_confirmation',
      hotelName: hotel.name,
      guestName: `${about.firstName} ${about.lastName}`,
      reservationNumber: about.number,
      roomNumber: about.roomNumber,
      folioLabel: folioLabel(about.letter, about.payerName),
      amount: p.amountNgn,
      what: 'Bank transfer',
      detail: `${p.reference ? `Ref ${maskReference(p.reference)} · ` : ''}${formatRateDate(p.businessDate, false)} · taken by ${p.byName}`,
      correction: false,
      reason: null,
      ...requester(access, context, null),
    },
    actionKey: p.id,
    requesterLimit: null,
    order: 'role',
    excluded: p.byMemberId,
  }
}

// Asking makes sense only when the requester can't do it themselves.
export function folioApprovalNeeded(access: Access, evaluated: EvaluatedFolio): boolean {
  if (evaluated.kind === 'refund') {
    const limit = refundLimit(access)
    return limit !== null && dec(evaluated.value).greaterThan(limit)
  }
  if (evaluated.kind === 'transfer_confirmation') {
    return (
      !can(access, 'payment.confirm_transfer') ||
      (evaluated.excluded === access.memberId && !ownerSelfApproves(access))
    )
  }
  return !can(access, evaluated.permission)
}

export const isFolioKind = (kind: string): kind is EvaluatedFolio['kind'] =>
  kind === 'refund' || kind === 'posting_void' || kind === 'transfer_confirmation'
