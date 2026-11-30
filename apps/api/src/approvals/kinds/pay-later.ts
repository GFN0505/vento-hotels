// Brick 13b's approval kind `pay_later` (decision 0037): a check-in, walk-in or change to an in-house
// stay with an amount not covered, asked by someone without `stay.pay_later`. Evaluated from what is
// stored and priced now (the client sends the stay, booking or change and the reason): value = the
// amount not covered, a ceiling when it is used. Approvers in brick 12's credit order: GM, finance,
// group admin, owner; never the requester.

import { ORPCError } from '@orpc/server'
import {
  dec,
  type FolioApprovalSubject,
  type FxCurrency,
  folioLabel,
  formatMoney,
  type PayLaterTarget,
  type Permission,
  payLaterTargetSchema,
  type paymentLineSchema,
  rangeLabel,
  roleLabel,
  toAmount,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../../db/client.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { fxRateFor } from '../../finance/fx-rates.ts'
import { rulesByNight } from '../../finance/taxes.ts'
import { quoteStay, requireStayDates } from '../../rates/quote.ts'
import { stayHotel } from '../../reservations/assign/assign.ts'
import { loadForChange, requireVersion, reservationHotel } from '../../reservations/change/load.ts'
import { priceChange } from '../../reservations/change/price-change.ts'
import { groupRoom, requireAllowed, requireChange } from '../../reservations/change/rules.ts'
import { requireCheckIn } from '../../reservations/check-in/check-in.ts'
import { notCheckable } from '../../reservations/check-in/errors.ts'
import { checkInProblem } from '../../reservations/check-in/rules.ts'
import { type BookingHotel, loadBookingHotel } from '../../reservations/context.ts'
import { changeCover, type StayCover, stayCover } from '../../reservations/cover/cover.ts'
import { PAY_LATER, payLaterBinding, walkInTarget } from '../../reservations/cover/pay-later.ts'
import { priceStay } from '../../reservations/pricing.ts'
import { type Access, can } from '../../tenancy/access.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }
type Line = z.output<typeof paymentLineSchema>

export type EvaluatedPayLater = {
  kind: 'pay_later'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  // One open request per stay (a check-in or a change), or per walk-in booking.
  actionKey: string
  requesterLimit: null
  order: 'credit'
  // The requester: never asked (requireApprover also refuses self-approval).
  excluded: string
  // Covered already: asking is refused.
  covered: boolean
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const nightsWord = (n: number) => (n === 1 ? '1 night' : `${n} nights`)

const coverNote = (cover: Pick<StayCover, 'figures' | 'company'>) => {
  const parts: string[] = []
  if (dec(cover.figures.received).greaterThan(0))
    parts.push(`${naira(cover.figures.received)} received`)
  if (dec(cover.figures.paystackWaiting).greaterThan(0))
    parts.push(`Paystack ${naira(cover.figures.paystackWaiting)} waiting`)
  if (cover.company && dec(cover.company.amount).greaterThan(0))
    parts.push(`${cover.company.name} ${naira(cover.company.amount)}`)
  return parts
}

function subjectOf(
  access: Access,
  context: Context,
  about: {
    hotelName: string
    guestName: string
    reservationNumber: string
    roomNumber: string | null
    what: string
    detail: string
    amount: string
    reason: string
  },
): FolioApprovalSubject {
  return {
    folioAction: 'pay_later',
    hotelName: about.hotelName,
    guestName: about.guestName,
    reservationNumber: about.reservationNumber,
    roomNumber: about.roomNumber,
    folioLabel: folioLabel('A', null),
    amount: about.amount,
    what: about.what,
    detail: about.detail,
    correction: false,
    reason: about.reason,
    requesterName: access.userName,
    requesterRole: roleLabel(access.role).toLowerCase(),
    requesterLimit: null,
    deviceName: context.deviceName,
  }
}

async function aboutStay(db: Reader, stayId: string) {
  const [row] = await db
    .select({
      number: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(stays.id, stayId))
  if (!row) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that stay" })
  return row
}

const evaluated = (
  requester: string,
  hotel: BookingHotel,
  value: string,
  bindingHash: string,
  subject: FolioApprovalSubject,
  actionKey: string,
  covered: boolean,
): EvaluatedPayLater => ({
  kind: 'pay_later',
  permission: PAY_LATER.permission,
  hotel,
  value,
  bindingHash,
  subject,
  actionKey,
  requesterLimit: null,
  order: 'credit',
  excluded: requester,
  covered,
})

// What the walk-in's Payment card brings to Folio A: cash and POS at their naira value (foreign cash
// at the CBN rate), a Paystack request's amount; a typed transfer never counts.
async function walkInBrings(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  lines: readonly Line[],
  paystack: string | null,
) {
  let total = dec(paystack ?? '0')
  for (const line of lines) {
    if (line.method === 'bank_transfer') continue
    if (line.currency === 'NGN') {
      total = total.plus(line.amount)
      continue
    }
    const rate = await fxRateFor(
      db,
      access.organizationId,
      line.currency as FxCurrency,
      hotel.businessDate,
    )
    if (rate) total = total.plus(toAmount(dec(line.amount).times(rate.rate)))
  }
  return total
}

export async function evaluatePayLater(
  db: Reader,
  access: Access,
  raw: PayLaterTarget,
  context: Context,
): Promise<EvaluatedPayLater> {
  const target = payLaterTargetSchema.parse(raw)
  const reason = target.reason.trim()
  if (target.when === 'check_in') {
    requireCheckIn(access)
    const where = await stayHotel(db, access, target.stayId)
    const hotel = await loadBookingHotel(db, access, where.propertyId)
    const loaded = await loadForChange(db, access, where.reservationId)
    const stay = loaded.stays.find((s) => s.id === target.stayId)
    if (!stay) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that stay" })
    await requireVersion(db, loaded, target.version, stay.version, hotel.timeZone)
    const problem = checkInProblem(stay, loaded.reservation.status, hotel)
    if (problem) throw notCheckable(problem)
    const cover = await stayCover(db, access, hotel, stay, { now: context.now })
    const who = await aboutStay(db, stay.id)
    const nights = loaded.nights.filter((n) => n.stayId === stay.id).length
    const value = cover.figures.notCovered
    return evaluated(
      access.memberId,
      hotel,
      value,
      payLaterBinding({
        when: 'check_in',
        propertyId: hotel.id,
        target: stay.id,
        version: target.version,
        reason,
      }),
      subjectOf(access, context, {
        hotelName: hotel.name,
        guestName: `${who.firstName} ${who.lastName}`,
        reservationNumber: who.number,
        roomNumber: who.roomNumber,
        what: 'Check in',
        detail: [
          `${rangeLabel(stay.arrival, stay.departure, true)} · ${nightsWord(nights)}`,
          ...coverNote(cover),
        ].join(' · '),
        amount: value,
        reason,
      }),
      stay.id,
      cover.figures.covered,
    )
  }
  if (target.when === 'change') {
    requireChange(access, target.change)
    const propertyId = await reservationHotel(db, access, target.change.reservationId)
    const hotel = await loadBookingHotel(db, access, propertyId)
    const loaded = await loadForChange(db, access, target.change.reservationId)
    requireAllowed(loaded, hotel, 'modify', groupRoom(loaded, target.change.stayId))
    const stay = loaded.stays.find((s) => s.id === target.change.stayId)
    if (!stay) throw new ORPCError('NOT_FOUND', { message: "We couldn't find that stay" })
    await requireVersion(db, loaded, target.change.version, stay.version, hotel.timeZone)
    const priced = await priceChange(db, access, hotel, loaded, target.change, context.now)
    const cover = await changeCover(db, access, hotel, priced)
    const who = await aboutStay(db, stay.id)
    const value = cover?.figures.notCovered ?? '0.00'
    const more = dec(priced.totals.total).minus(priced.beforeTotal)
    return evaluated(
      access.memberId,
      hotel,
      value,
      payLaterBinding({
        when: 'change',
        propertyId: hotel.id,
        target: stay.id,
        version: target.change.version,
        reason,
      }),
      subjectOf(access, context, {
        hotelName: hotel.name,
        guestName: `${who.firstName} ${who.lastName}`,
        reservationNumber: who.number,
        roomNumber: who.roomNumber,
        what: 'Extend stay',
        detail: [
          `To ${rangeLabel(stay.arrival, target.change.departure, true)}`,
          `+${naira(toAmount(more.greaterThan(0) ? more : dec('0')))}`,
          ...(cover ? coverNote(cover) : []),
        ].join(' · '),
        amount: value,
        reason,
      }),
      stay.id,
      !cover || cover.figures.covered,
    )
  }
  // A walk-in: priced as Book will price it, less what the Payment card brings.
  requireCheckIn(access)
  const booking = target.booking
  const stay = booking.stays[0]
  if (!stay) throw new ORPCError('BAD_REQUEST', { message: 'A walk-in is one room.' })
  const hotel = await loadBookingHotel(db, access, booking.propertyId)
  requireStayDates(stay, hotel)
  const quote = await quoteStay(db, access, { propertyId: hotel.id, ...stay })
  const rules = await rulesByNight(
    db,
    access,
    hotel,
    quote.nights.map((night) => night.date),
  )
  const priced = priceStay(quote, stay.discount, rules, hotel, context.now)
  const brings = await walkInBrings(
    db,
    access,
    hotel,
    target.payment?.lines ?? [],
    target.paystack?.applied ?? null,
  )
  const left = dec(priced.totals.total).minus(brings)
  const value = toAmount(left.greaterThan(0) ? left : dec('0'))
  const guest =
    booking.guest.kind === 'new'
      ? `${booking.guest.fields.firstName} ${booking.guest.fields.lastName}`.trim()
      : 'Walk-in guest'
  return evaluated(
    access.memberId,
    hotel,
    value,
    payLaterBinding({
      when: 'walk_in',
      propertyId: hotel.id,
      target: walkInTarget(booking),
      version: null,
      reason,
    }),
    subjectOf(access, context, {
      hotelName: hotel.name,
      guestName: guest,
      reservationNumber: 'Walk-in',
      roomNumber: null,
      what: 'Walk-in',
      detail: [
        `${rangeLabel(stay.arrival, stay.departure, true)} · ${nightsWord(quote.nights.length)}`,
        `Stay ${naira(priced.totals.total)}`,
        ...(brings.greaterThan(0) ? [`${naira(toAmount(brings))} taken now`] : []),
      ].join(' · '),
      amount: value,
      reason,
    }),
    booking.idempotencyKey,
    left.lessThanOrEqualTo(0),
  )
}

// Asking makes sense only when not covered, for someone who can't say yes themselves.
export function payLaterNeeded(access: Access, evaluated: Pick<EvaluatedPayLater, 'covered'>) {
  if (evaluated.covered) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The stay is covered. Check in directly.',
      data: { code: 'APPROVAL_NOT_NEEDED' },
    })
  }
  if (can(access, PAY_LATER.permission)) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'You can give Pay later yourself, with a reason.',
      data: { code: 'APPROVAL_NOT_NEEDED' },
    })
  }
}
