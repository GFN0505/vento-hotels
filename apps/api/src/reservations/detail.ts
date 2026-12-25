// One reservation: its stays as sold (stored prices and terms), tax lines recomputed with the rules
// in force on each night, the guest, the hotel's guest transfer account for the copied confirmation,
// and the activity from the audit log.

import { ORPCError } from '@orpc/server'
import {
  allowedActions,
  type DiscountReason,
  dec,
  type EndReason,
  formatAccountNumber,
  formatMoney,
  formatPercent,
  formatRateDate,
  MAPPED_PAYMENT_METHOD_LABELS,
  type MappedPaymentMethod,
  maskEmail,
  maskPhone,
  nightLines,
  nightTaxes,
  type ReservationDetail,
  SITE_CANCEL_REASON,
  type StayTerms,
  stayTotals,
  type TaxRuleInForce,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import { freeHoldOf } from '../booking-site/free-hold.ts'
import type { Database } from '../db/client.ts'
import { approvals } from '../db/schema/approvals.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { guests, reservations, stayNights, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { rulesByNight } from '../finance/taxes.ts'
import { registrationsOf } from '../guests/registration/capture.ts'
import { type Access, can } from '../tenancy/access.ts'
import { hotelNotFound } from '../tenancy/errors.ts'
import { holdOf } from '../transfer-holds/guest.ts'
import { splitOf } from '../transfer-holds/terms.ts'
import { penaltiesOf } from './change/views.ts'
import { checkInProblem } from './check-in/rules.ts'
import {
  type BookingHotel,
  type Reader,
  readBookingHotel,
  requireReservationRead,
} from './context.ts'
import { reservationNotFound } from './errors.ts'
import { canShowGuestContact } from './guest-contact.ts'
import { segmentsForStays } from './in-house.ts'
import { paidSql } from './paid.ts'

type StoredTerms = StayTerms & { penaltyAmount: string }

const naira = (amount: unknown) => formatMoney({ amount: String(amount), currency: 'NGN' })

// "9–12 Dec 2026", "28 Nov – 2 Dec 2026", "30 Dec 2026 – 2 Jan 2027".
export function rangeLabel(arrival: string, departure: string): string {
  const [ay, am] = arrival.split('-')
  const [dy, dm] = departure.split('-')
  if (ay !== dy) return `${formatRateDate(arrival)} – ${formatRateDate(departure)}`
  if (am !== dm) return `${formatRateDate(arrival, false)} – ${formatRateDate(departure)}`
  return `${Number(arrival.slice(8))}–${formatRateDate(departure)}`
}

const guestsLabel = (adults: number, children: number) =>
  [
    `${adults} ${adults === 1 ? 'adult' : 'adults'}`,
    children ? `${children} ${children === 1 ? 'child' : 'children'}` : '',
  ]
    .filter(Boolean)
    .join(', ')

type StayShape = {
  arrival: string
  departure: string
  roomTypeName: string
  adults: number
  children: number
  total: string
}

// "9–12 Dec → 9–13 Dec 2026 · ₦617,400.00 → ₦823,200.00 · Room type Deluxe King → Executive King".
function changedLine(before: StayShape, after: StayShape): string {
  const parts: string[] = []
  if (before.arrival !== after.arrival || before.departure !== after.departure) {
    parts.push(
      `${rangeLabel(before.arrival, before.departure)} → ${rangeLabel(after.arrival, after.departure)}`,
    )
  }
  if (before.total !== after.total) parts.push(`${naira(before.total)} → ${naira(after.total)}`)
  if (before.roomTypeName !== after.roomTypeName) {
    parts.push(`Room type ${before.roomTypeName} → ${after.roomTypeName}`)
  }
  if (before.adults !== after.adults || before.children !== after.children) {
    parts.push(
      `Guests ${guestsLabel(before.adults, before.children)} → ${guestsLabel(after.adults, after.children)}`,
    )
  }
  return parts.join(' · ')
}

const approvedBy = (after: Record<string, unknown>) =>
  typeof after.approverName === 'string'
    ? `Approved by ${after.approverName} (${
        after.approvalMethod === 'pin_here'
          ? `PIN${typeof after.approvalDevice === 'string' ? ` on ${after.approvalDevice}` : ''}`
          : 'inbox'
      })`
    : null

// "Bank transfer", "POS terminal", "Paystack (bank transfer)".
function methodWords(after: Record<string, unknown>): string | null {
  const method = typeof after.method === 'string' ? after.method : null
  if (!method) return null
  const label =
    MAPPED_PAYMENT_METHOD_LABELS[method as MappedPaymentMethod] ?? method.replaceAll('_', ' ')
  const channel =
    method === 'paystack' && typeof after.channel === 'string'
      ? ` (${MAPPED_PAYMENT_METHOD_LABELS[after.channel as MappedPaymentMethod]?.toLowerCase() ?? after.channel.replaceAll('_', ' ')})`
      : ''
  return `${label}${channel}`
}

// The payment events on the booking's folios that its Activity shows (bug report P3-4).
const PAYMENT_ACTIONS = [
  'payment.taken',
  'payment.refunded',
  'payment.voided',
  'payment.transfer_confirmed',
]

// A payment event's line: "Deposit ₦50,000.00 · Bank transfer", ref and a foreign tender below.
function paymentLine(
  action: string,
  after: Record<string, unknown>,
  reason: string | null,
): { title: string; detail: string | null } {
  const ref = typeof after.reference === 'string' ? `Ref ${after.reference}` : null
  const how = methodWords(after)
  const join = (parts: (string | null)[]) => parts.filter(Boolean).join(' · ') || null
  if (action === 'payment.taken') {
    // Paystack records what reached the folio as applied (the guest's fee is never on it).
    const amount = after.applied ?? after.amountNgn ?? after.amount ?? '0'
    const foreign =
      typeof after.currency === 'string' &&
      after.currency !== 'NGN' &&
      typeof after.tender === 'string'
        ? `${after.tender} at ${String(after.fxRate ?? '')}`
        : null
    return {
      title: join([`${after.deposit ? 'Deposit' : 'Payment'} ${naira(amount)}`, how]) ?? '',
      detail: join([foreign, ref]),
    }
  }
  if (action === 'payment.refunded') {
    return {
      title: join([`Refund ${naira(after.amount ?? '0')}`, how]) ?? '',
      detail: join([ref, reason ? `“${reason}”` : null]),
    }
  }
  if (action === 'payment.voided') {
    const gross = String(after.gross ?? '0').replace(/^-/, '')
    return {
      title: join([`Payment ${naira(gross)} voided`, how]) ?? '',
      detail: reason ? `“${reason}”` : null,
    }
  }
  return {
    title: `Transfer ${naira(after.amount ?? '0')} confirmed in the bank`,
    detail: join([ref, typeof after.confirmedBy === 'string' ? `By ${after.confirmedBy}` : null]),
  }
}

// One line per event for the Activity card.
export function activityLine(
  event: {
    action: string
    reason: string | null
    before?: unknown
    after: unknown
  },
  // Ask Vento leaves out the note typed on a cancel or no-show (it can name anyone).
  withNotes = true,
): {
  title: string
  detail: string | null
} {
  const after = (event.after ?? {}) as Record<string, unknown>
  if (PAYMENT_ACTIONS.includes(event.action)) return paymentLine(event.action, after, event.reason)
  const room = (after.room ?? null) as { number?: string } | null
  switch (event.action) {
    case 'stay.checked_in':
      return {
        title: room?.number ? `Checked in to Room ${room.number}` : 'Checked in',
        detail: after.walkIn ? 'Walk-in' : null,
      }
    case 'stay.check_in_reversed':
    case 'stay.check_in_undone':
      return { title: 'Check-in reversed', detail: event.reason ? `“${event.reason}”` : null }
    case 'stay.checked_out':
      return {
        title: room?.number ? `Checked out of Room ${room.number}` : 'Checked out',
        detail: after.early ? 'Early check-out' : null,
      }
    case 'stay.check_out_reversed':
      return { title: 'Check-out reversed', detail: event.reason ? `“${event.reason}”` : null }
    case 'stay.pay_later_used':
      return {
        title: `Pay later · ${naira(after.amount ?? '0')}`,
        detail: event.reason ? `“${event.reason}”` : null,
      }
    case 'stay.not_covered':
      return { title: 'Checked in without the stay covered', detail: null }
    case 'stay.guest_named':
    case 'stay.guest_changed':
      return {
        title:
          typeof after.guestName === 'string' ? `Guest named: ${after.guestName}` : 'Guest named',
        detail: null,
      }
    case 'guest.registration_captured':
      return {
        title: 'Registration recorded',
        detail: after.lead === false ? 'Another guest in the room' : null,
      }
    case 'guest.id_document_captured':
    case 'guest.id_document_uploaded':
      return { title: 'ID photo added', detail: null }
    case 'guest.id_document_skipped':
      return { title: 'ID photo skipped', detail: event.reason ? `“${event.reason}”` : null }
    case 'guest.id_document_viewed':
      return { title: 'ID photo viewed', detail: event.reason ? `“${event.reason}”` : null }
    case 'guest.id_revealed':
      return { title: 'ID number shown', detail: event.reason ? `“${event.reason}”` : null }
    case 'guest.expired_passport_accepted':
      return {
        title: 'Expired passport accepted',
        detail: event.reason ? `“${event.reason}”` : null,
      }
    case 'registration_card.printed':
      return {
        title:
          after.copy === 'original' ? 'Registration card printed' : 'Registration card reprinted',
        detail: typeof after.cardNumber === 'string' ? after.cardNumber : null,
      }
    case 'folio.routing_set':
      return { title: 'Billing changed', detail: event.reason ? `“${event.reason}”` : null }
    case 'folio.room_nights_posted': {
      const nights = Array.isArray(after.nights) ? after.nights.length : 0
      return {
        title: `${nights === 1 ? 'Room night' : `${nights} room nights`} posted · ${naira(after.gross ?? '0')}`,
        detail: null,
      }
    }
    case 'reservation.overbooked':
      return { title: 'Booked over the room count', detail: null }
    case 'reservation.overbooking_cleared':
      return { title: 'No longer over the room count', detail: null }
    case 'reservation.created':
      return { title: 'Reservation created', detail: null }
    case 'reservation.modified': {
      const before = (event.before ?? {}) as StayShape
      return { title: 'Changed', detail: changedLine(before, after as StayShape) || null }
    }
    case 'reservation.cancelled':
    case 'reservation.no_show': {
      const penalty = (after.penalty ?? {}) as { amount?: string; waived?: boolean }
      const cost = penalty.amount ? `Penalty ${naira(penalty.amount)}` : 'No penalty'
      return {
        title: event.action === 'reservation.cancelled' ? 'Cancelled' : 'Marked no-show',
        detail: [
          typeof after.reasonLabel === 'string' ? after.reasonLabel : null,
          cost,
          withNotes && typeof after.note === 'string' && after.note ? `“${after.note}”` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      }
    }
    case 'reservation.penalty_waived':
      return {
        title: `Penalty waived · ${naira(after.amount ?? '0')}`,
        detail:
          [event.reason ? `“${event.reason}”` : null, approvedBy(after)]
            .filter(Boolean)
            .join(' · ') || null,
      }
    case 'approval.requested':
      return {
        title: `Waiver asked of ${String(after.approverName ?? 'a manager')}`,
        detail: null,
      }
    case 'approval.declined':
      return {
        title: `${String(after.approverName ?? 'The manager')} declined the waiver`,
        detail: event.reason ? `“${event.reason}”` : null,
      }
    case 'approval.expired':
      return { title: 'Waiver request expired', detail: null }
    case 'stay.discount_applied': {
      const nights = (after.nights as { planPrice: string; soldPrice: string }[] | undefined) ?? []
      const first = nights[0]
      const approver =
        typeof after.approverName === 'string'
          ? `Approved by ${after.approverName} (${
              after.approvalMethod === 'pin_here'
                ? `PIN${typeof after.approvalDevice === 'string' ? ` on ${after.approvalDevice}` : ''}`
                : 'inbox'
            })`
          : null
      const parts = [
        first ? `${naira(first.planPrice)} → ${naira(first.soldPrice)}` : null,
        event.reason ? `“${event.reason}”` : null,
        approver,
      ]
      const onNew = after.changeId
        ? after.scope === 'new_nights'
          ? nights.length === 1
            ? ' on the new night'
            : ' on the new nights'
          : ' on every night'
        : ''
      const percent = `${formatPercent(String(after.percent ?? '0'))}%`
      return {
        title:
          typeof after.amountOff === 'string'
            ? `${naira(after.amountOff)} off the stay (${percent})${onNew}`
            : `Discount ${percent}${onNew}`,
        detail: parts.filter(Boolean).join(' · ') || null,
      }
    }
    case 'stay.restriction_overridden':
      return {
        title:
          after.kind === 'min_stay'
            ? 'Booked through min stay'
            : after.kind === 'closed_to_arrival'
              ? 'Booked through closed to arrival'
              : 'Booked through a closed night',
        detail: event.reason ? `“${event.reason}”` : null,
      }
    case 'stay.room_assigned':
    case 'stay.room_moved':
    case 'stay.room_unassigned': {
      const before = ((event.before ?? {}) as { room?: { number?: string } | null }).room
      const title =
        event.action === 'stay.room_assigned'
          ? `Room ${room?.number ?? ''} assigned`
          : event.action === 'stay.room_moved'
            ? `Room ${before?.number ?? ''} → ${room?.number ?? ''}`
            : 'Room removed'
      const approver =
        typeof after.approverName === 'string' && after.approverName
          ? `Approved by ${after.approverName}`
          : null
      return {
        title,
        detail: [event.reason, approver].filter(Boolean).join(' · ') || null,
      }
    }
    case 'guest.created':
      return { title: 'Guest added', detail: null }
    case 'guest.contact_viewed':
      return { title: "Guest's phone and email shown", detail: null }
    case 'guest.changed':
      return {
        title: 'Guest details corrected',
        detail: Object.keys(after)
          .filter((key) => key !== 'reservationId')
          .join(', '),
      }
    default:
      // Never a raw code on screen: "stay.extra_thing" reads "Extra thing".
      return { title: plainAction(event.action), detail: null }
  }
}

const plainAction = (action: string) => {
  const words = (action.split('.').at(-1) ?? action).replaceAll('_', ' ')
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

// The reservation page's Activity (also Ask Vento's "who changed this?", brick 1g): newest first,
// up to 50. The caller has checked the reservation is in the person's group and hotels.
export const ACTIVITY_CAP = 50

export async function reservationActivity(
  db: Reader,
  access: Access,
  id: string,
  options: { withNotes?: boolean } = {},
) {
  const rows = await db
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      actorName: auditEvents.actorName,
      reason: auditEvents.reason,
      before: auditEvents.before,
      after: auditEvents.after,
      at: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        // The penalty's own record is in the audit trail; the activity names it on the cancel.
        ne(auditEvents.action, 'penalty.recorded'),
        or(
          and(eq(auditEvents.entityType, 'reservation'), eq(auditEvents.entityId, id)),
          // Waiver requests for this reservation's penalties (asked, declined, expired).
          and(
            eq(auditEvents.entityType, 'approval'),
            inArray(auditEvents.action, [
              'approval.requested',
              'approval.declined',
              'approval.expired',
            ]),
            sql`${auditEvents.entityId} in (select a.id from ${approvals} a where a.organization_id = ${access.organizationId} and a.kind = 'penalty_waiver' and a.subject->>'reservationId' = ${id})`,
          ),
          and(
            eq(auditEvents.entityType, 'guest'),
            sql`${auditEvents.after}->>'reservationId' = ${id}`,
          ),
          // Payments, deposits and refunds on the booking's folios (bug report P3-4).
          and(
            eq(auditEvents.entityType, 'folio'),
            inArray(auditEvents.action, PAYMENT_ACTIONS),
            sql`${auditEvents.entityId} in (select f.id from ${folios} f where f.organization_id = ${access.organizationId} and f.reservation_id = ${id})`,
          ),
        ),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(ACTIVITY_CAP)
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    ...activityLine(row, options.withNotes ?? true),
    actorName: row.actorName,
    at: row.at.toISOString(),
  }))
}

async function transferAccount(db: Reader, hotel: BookingHotel) {
  const settings = await methodSettings(db, hotel.id)
  const accountId = settings.bank_transfer.enabled
    ? settings.bank_transfer.guestTransferAccountId
    : null
  if (!accountId) return null
  const [account] = await db
    .select({
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      accountName: bankAccounts.accountName,
    })
    .from(bankAccounts)
    .where(eq(bankAccounts.id, accountId))
  return account ?? null
}

// The rules for every night, or null when the hotel's taxes aren't set up (any more).
async function rulesFor(db: Reader, access: Access, hotel: BookingHotel, dates: string[]) {
  try {
    return await rulesByNight(db, access, hotel, dates)
  } catch (error) {
    if (
      error instanceof ORPCError &&
      (error.data as { code?: string })?.code === 'TAXES_NOT_SET_UP'
    ) {
      return null
    }
    throw error
  }
}

// A booking from the site that asked for money now (Stage 4 brick 2).
async function paidOf(db: Reader, reservationId: string) {
  const [row] = await db
    .select({ paid: paidSql })
    .from(reservations)
    .where(eq(reservations.id, reservationId))
  return row?.paid ?? '0.00'
}

// The guest pressed "I've paid" and nothing has been received: what to expect, or what to do with it
// after they cancelled online.
async function saidPaidOf(
  db: Pick<Database, 'select'>,
  reservation: typeof reservations.$inferSelect,
  stayRows: readonly (typeof stays.$inferSelect)[],
): Promise<ReservationDetail['saidPaid']> {
  const hold = await holdOf(db, reservation.id)
  if (!hold?.saidPaidAt || hold.status === 'confirmed') return null
  const over = reservation.status === 'cancelled' || reservation.status === 'no_show'
  if (!over && hold.status !== 'awaiting') return null
  // Money recorded on the folio, refunded since or not, is the transfer dealt with.
  const [received] = await db
    .select({ id: payments.id })
    .from(payments)
    .innerJoin(folios, eq(folios.id, payments.folioId))
    .where(
      and(
        eq(folios.organizationId, reservation.organizationId),
        eq(folios.reservationId, reservation.id),
      ),
    )
    .limit(1)
  if (received) return null
  const byGuest =
    reservation.status === 'cancelled' && reservation.endReasonText === SITE_CANCEL_REASON
  return {
    amount: hold.amount,
    at: hold.saidPaidAt.toISOString(),
    split: byGuest
      ? splitOf(
          hold,
          stayRows.map((stay) => ({
            terms: stay.terms as StoredTerms,
            cancellationDeadline: stay.cancellationDeadline,
          })),
        )
      : null,
  }
}

async function sitePaymentOf(db: Pick<Database, 'select'>, reservationId: string) {
  const [row] = await db
    .select({
      kind: siteBookings.payKind,
      status: siteBookings.paymentStatus,
      holdUntil: siteBookings.paymentHoldUntil,
    })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, reservationId))
  if (!row?.status || !row.holdUntil || !row.kind || row.kind === 'hotel') return null
  return { kind: row.kind, status: row.status, holdUntil: row.holdUntil.toISOString() }
}

export async function getReservation(
  db: Database,
  access: Access,
  id: string,
): Promise<ReservationDetail> {
  requireReservationRead(access)
  const [reservation] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.organizationId, access.organizationId)))
  if (!reservation) throw reservationNotFound()
  // Another hotel of the group the member can't see answers as the hotel switch does.
  if (!access.allProperties && !access.propertyIds.includes(reservation.propertyId)) {
    throw hotelNotFound()
  }
  const hotel = await readBookingHotel(db, access, reservation.propertyId)
  const [guest] = await db.select().from(guests).where(eq(guests.id, reservation.guestId))
  if (!guest) throw reservationNotFound()
  const [account] = reservation.corporateAccountId
    ? await db
        .select({
          id: corporateAccounts.id,
          number: corporateAccounts.number,
          name: corporateAccounts.name,
        })
        .from(corporateAccounts)
        .where(eq(corporateAccounts.id, reservation.corporateAccountId))
    : []
  const [agent] = reservation.travelAgentId
    ? await db
        .select({ id: travelAgents.id, name: travelAgents.name })
        .from(travelAgents)
        .where(eq(travelAgents.id, reservation.travelAgentId))
    : []
  const stayRows = await db
    .select({ stay: stays, roomTypeName: roomTypes.name, roomNumber: rooms.number })
    .from(stays)
    .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(stays.reservationId, reservation.id))
    .orderBy(asc(stays.arrival), asc(stays.id))
  // Who approved a discount over the limit: the approval used for each stay (brick 5).
  const approvers = new Map(
    (
      await db
        .select({ stayId: approvals.usedEntityId, name: approvals.approverName })
        .from(approvals)
        .where(
          and(
            eq(approvals.organizationId, access.organizationId),
            eq(approvals.usedEntityType, 'stay'),
            inArray(
              approvals.usedEntityId,
              stayRows.map((row) => row.stay.id),
            ),
          ),
        )
    ).map((row) => [row.stayId, row.name]),
  )
  const nightRows = await db
    .select()
    .from(stayNights)
    .where(
      inArray(
        stayNights.stayId,
        stayRows.map((row) => row.stay.id),
      ),
    )
    .orderBy(asc(stayNights.date))
  const rules = await rulesFor(
    db,
    access,
    hotel,
    nightRows.map((night) => night.date),
  )
  // In-house stays (brick 8): earlier rooms after a move, and an ID photo still to add.
  const stayIds = stayRows.map((row) => row.stay.id)
  const segments = await segmentsForStays(
    db,
    { organizationId: access.organizationId, propertyId: hotel.id },
    stayIds,
  )
  const segmentRooms = new Map(
    segments.length
      ? (
          await db
            .select({ id: rooms.id, number: rooms.number })
            .from(rooms)
            .where(
              inArray(
                rooms.id,
                segments.map((segment) => segment.roomId),
              ),
            )
        ).map((room) => [room.id, room.number])
      : [],
  )
  const photoMissing = new Set(
    (await registrationsOf(db, access, stayIds))
      .filter(({ row }) => row.lead && row.idDocumentRequired && !row.idDocumentId)
      .map(({ row }) => row.stayId),
  )
  const empty: TaxRuleInForce[] = []
  const staysView = stayRows.map(({ stay, roomTypeName, roomNumber }) => {
    const terms = stay.terms as StoredTerms
    const nights = nightRows.filter((night) => night.stayId === stay.id)
    const taxes = nights.map((night) =>
      nightTaxes(night, rules?.get(night.date) ?? empty, terms.pricesIncludeTaxes),
    )
    const { penaltyAmount, ...snapshot } = terms
    return {
      id: stay.id,
      version: stay.version,
      roomTypeId: stay.roomTypeId,
      roomTypeName,
      arrival: stay.arrival,
      departure: stay.departure,
      adults: stay.adults,
      children: stay.children,
      terms: snapshot,
      cancellation:
        terms.cancellation.kind === 'free_until' && stay.cancellationDeadline
          ? {
              kind: 'free_until' as const,
              deadline: stay.cancellationDeadline.toISOString(),
              penalty: penaltyAmount,
              penaltyKind: terms.cancellation.penalty.kind,
              percent:
                terms.cancellation.penalty.kind === 'percent_of_stay'
                  ? terms.cancellation.penalty.percent
                  : null,
            }
          : { kind: 'non_refundable' as const, penalty: penaltyAmount },
      discount:
        stay.discountPercent && stay.discountReason
          ? {
              percent: formatPercent(stay.discountPercent),
              amountOff: stay.discountAmount,
              reason: stay.discountReason as DiscountReason,
              reasonText: stay.discountReasonText,
              note: stay.discountNote,
              byName: stay.discountByName ?? '',
              approverName: approvers.get(stay.id) ?? null,
            }
          : null,
      restrictionOverride: stay.restrictionOverride as {
        kind: string
        date: string
        reason: string
      } | null,
      room: stay.roomId && roomNumber ? { id: stay.roomId, number: roomNumber } : null,
      status: stay.status,
      checkIn:
        stay.status === 'checked_in' && stay.checkedInAt
          ? {
              at: stay.checkedInAt.toISOString(),
              byName: stay.checkedInByName ?? '',
              businessDate: stay.checkedInBusinessDate ?? stay.arrival,
              cardPrinted: stay.cardPrintedAt !== null,
              idPhotoMissing: photoMissing.has(stay.id),
              registrationUnfinished: stay.registrationUnfinishedAt !== null,
            }
          : null,
      earlierRooms: segments
        .filter((segment) => segment.stayId === stay.id)
        .map((segment) => ({
          number: segmentRooms.get(segment.roomId) ?? '',
          from: segment.fromDate,
          to: segment.toDate,
        })),
      nights: nights.map((night, index) => {
        const tax = taxes[index]
        return {
          date: night.date,
          planPrice: night.planPrice,
          soldPrice: night.soldPrice,
          extraAdult: night.extraAdult,
          mealAllocation: night.mealAllocation,
          net: tax?.net ?? night.soldPrice,
          lines: tax ? nightLines(tax) : [],
          rounding: tax?.rounding ?? '0.00',
          gross: tax?.gross ?? night.soldPrice,
        }
      }),
      totals: stayTotals(taxes),
    }
  })
  const paid = await paidOf(db, reservation.id)
  const allowed = allowedActions(reservation.status, reservation.arrival, hotel.businessDate)
  const manage = can(access, 'reservation.manage') && !hotel.archived
  // Check in, reverse and print act on the first stay (one stay per reservation in Stage 1 screens).
  const firstStay = stayRows[0]?.stay
  const checkInWhy = firstStay
    ? checkInProblem(firstStay, reservation.status, hotel)
    : { code: 'NONE', message: 'No stay to check in.' }
  const checkInAllowed = can(access, 'stay.check_in') && !hotel.archived
  return {
    id: reservation.id,
    number: reservation.number,
    group: reservation.groupName,
    status: reservation.status,
    version: stayRows.reduce((sum, row) => sum + row.stay.version, 0),
    end:
      (reservation.status === 'cancelled' || reservation.status === 'no_show') &&
      reservation.endedAt
        ? {
            kind:
              reservation.status === 'cancelled' ? ('cancelled' as const) : ('no_show' as const),
            at: reservation.endedAt.toISOString(),
            businessDate: reservation.endedOnBusinessDate ?? reservation.bookedOnBusinessDate,
            byName: reservation.endedByName ?? '',
            reason: (reservation.endReason as EndReason | null) ?? null,
            reasonText: reservation.endReasonText,
            note: reservation.endNote,
          }
        : null,
    penalties: await penaltiesOf(db, access, reservation.id),
    actions: {
      modify: manage && allowed.modify,
      cancel: manage && allowed.cancel,
      noShow: manage && allowed.noShow,
      blocked: allowed.blocked,
      canManage: manage,
      canWaive: manage && can(access, 'penalty.waive'),
      roomMove:
        can(access, 'room.move') &&
        !hotel.archived &&
        ((reservation.status === 'confirmed' && reservation.arrival >= hotel.businessDate) ||
          (reservation.status === 'checked_in' && reservation.departure > hotel.businessDate)),
      checkIn: checkInAllowed && checkInWhy === null,
      checkInBlocked:
        firstStay?.status === 'confirmed' && checkInAllowed ? (checkInWhy?.message ?? null) : null,
      reverseCheckIn:
        can(access, 'stay.check_in_reverse') &&
        !hotel.archived &&
        firstStay?.status === 'checked_in' &&
        firstStay.checkedInBusinessDate === hotel.businessDate &&
        firstStay.checkedInByMemberId !== access.memberId,
      printCard: checkInAllowed && firstStay?.status === 'checked_in',
    },
    source: reservation.source,
    guarantee: reservation.guarantee,
    corporate: account
      ? { id: account.id, number: formatAccountNumber(account.number), name: account.name }
      : null,
    travelAgent: agent
      ? {
          id: agent.id,
          name: agent.name,
          reference: reservation.agentReference,
          commissionPercent: reservation.agentCommissionPercent,
        }
      : null,
    notes: reservation.notes,
    quotedTotal: reservation.quotedTotal,
    paid,
    depositDue:
      reservation.depositDue && reservation.depositDueAt
        ? { amount: reservation.depositDue, dueAt: reservation.depositDueAt.toISOString() }
        : null,
    sitePayment: await sitePaymentOf(db, reservation.id),
    saidPaid: await saidPaidOf(
      db,
      reservation,
      stayRows.map((row) => row.stay),
    ),
    freeHold: reservation.status === 'confirmed' ? await freeHoldOf(db, reservation.id) : null,
    channel:
      reservation.channelName && reservation.channelReference
        ? {
            name: reservation.channelName,
            reference: reservation.channelReference,
            paidBy:
              reservation.channelPaidBy === 'ota' || reservation.channelPaidBy === 'hotel'
                ? reservation.channelPaidBy
                : null,
            overbooked: reservation.overbooked,
          }
        : null,
    bookedAt: reservation.bookedAt.toISOString(),
    bookedOnBusinessDate: reservation.bookedOnBusinessDate,
    bookedByName: reservation.bookedByName,
    property: {
      id: hotel.id,
      name: hotel.name,
      address: hotel.address,
      checkInTime: hotel.checkInTime,
      timeZone: hotel.timeZone,
      businessDate: hotel.businessDate,
      archived: hotel.archived,
    },
    guest: {
      id: guest.id,
      title: guest.title,
      firstName: guest.firstName,
      lastName: guest.lastName,
      maskedPhone: guest.phone ? maskPhone(guest.phone) : null,
      maskedEmail: guest.email ? maskEmail(guest.email) : null,
      canShowContact: canShowGuestContact(access),
      nationality: guest.nationality,
      vip: guest.vip,
      blacklistReason: guest.blacklisted ? guest.blacklistReason : null,
    },
    blacklistedGuestBooked: reservation.blacklistedGuestBooked,
    stays: staysView,
    taxesSetUp: rules !== null,
    transferAccount: await transferAccount(db, hotel),
    activity: await reservationActivity(db, access, reservation.id),
    canAudit: can(access, 'audit.view'),
  }
}
