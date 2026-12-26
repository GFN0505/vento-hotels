// Availability, new reservations, the list and the detail; guest search (spec:
// docs/specs/stage-1-availability-and-reservations.md). Every procedure needs the front_desk
// feature. availability, quote, create and guests.search need reservation.manage; list and get
// also come with night_audit.run or leakage.view (read-only). No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { endReasonSchema, penaltyKindSchema, penaltyStatusSchema } from '../changes.ts'
import { reservationChannelSchema } from '../channel-bookings.ts'
import { calendarDateSchema } from '../dates.ts'
import {
  CONTACT_MESSAGE,
  chatGuestFieldsSchema,
  guestCorrectionsSchema,
  guestFieldsSchema,
  guestMatchSchema,
  guestSearchInputSchema,
} from '../guests.ts'
import { idSchema } from '../ids.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import { cancellationPolicySchema, depositRuleSchema, mealPlanSchema } from '../rates.ts'
import {
  deskSourceSchema,
  discountInputSchema,
  discountReasonSchema,
  MAX_STAYS,
  NOTES_MAX,
  reservationSourceSchema,
  reservationStatusSchema,
} from '../reservations.ts'
import { SITE_HOLD_STATUSES } from '../site-reserve.ts'
import { taxKindSchema } from '../taxes.ts'
import { agentReferenceSchema } from '../travel-agents.ts'
import { paymentLineSchema } from './folios.ts'

// `data.code` on errors from these procedures, so the web app can react. The message is always fit
// to show.
export const RESERVATION_ERROR_CODES = [
  'PROPERTY_NOT_FOUND',
  'PROPERTY_ARCHIVED',
  'FEATURE_OFF',
  'SOLD_OUT', // data: { roomTypeId, roomTypeName, date, left, alternatives }
  'PRICE_CHANGED', // data: { stayIndex, quote }
  'PAYMENT_DUE_AT_BOOKING', // data: { due }
  'DISCOUNT_OVER_LIMIT', // data: { requested, limit, canAsk }
  'APPROVAL_USED',
  'APPROVAL_EXPIRED',
  'APPROVAL_NOT_MATCHING',
  'APPROVAL_NO_LONGER_VALID',
  'DISCOUNT_ABOVE_PLAN',
  'DISCOUNT_ZERO',
  'DISCOUNT_BELOW_MEAL',
  'DISCOUNT_OVER_TOTAL',
  'RESTRICTION_REASON_REQUIRED', // data: { kind, date }
  'PLAN_CORPORATE_ONLY',
  // Brick 12: booking with a corporate account.
  'PLAN_NOT_LINKED',
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_ARCHIVED',
  // Stage 4 brick 10: booking for a travel agent.
  'AGENT_NOT_FOUND',
  'AGENT_ARCHIVED',
  'AGENT_AND_ACCOUNT',
  'AGENT_REFERENCE_TAKEN', // data: { reservationId, number }
  'TAXES_NOT_SET_UP',
  'PAST_DATE',
  'TOO_FAR_AHEAD',
  'STAY_TOO_LONG',
  'TOO_MANY_GUESTS',
  'PLAN_ARCHIVED',
  'ROOM_TYPE_NOT_FOUND',
  'IDEMPOTENCY_CONFLICT', // data: { id, number }
  'ROOMS_BOOKED', // room count changes (brick 1 paths): data: { date, booked, rooms }
  'BOOKING_PREFIX_LOCKED',
  // Modify, cancel and no-show (brick 6).
  'RESERVATION_CHANGED', // data: { byName, at }
  'NOT_CHANGEABLE',
  'ARRIVAL_PASSED',
  'NOT_ARRIVED_YET',
  'NOTHING_CHANGED',
  'PLAN_DOESNT_SELL_TYPE',
  'CANCEL_REASON_REQUIRED',
  'WAIVER_REASON_REQUIRED',
  'WAIVER_NEEDS_APPROVAL', // data: { canAsk }
  'PENALTY_NOT_OPEN',
] as const
export type ReservationErrorCode = (typeof RESERVATION_ERROR_CODES)[number]

const hotel = { propertyId: idSchema }

const party = {
  adults: z.number().int().min(1, 'At least 1 adult').max(20),
  children: z.number().int().min(0).max(20),
}

const stayDates = {
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
}

const afterArrival = (stay: { arrival: string; departure: string }) => stay.departure > stay.arrival
const departureIssue = { message: 'Departure must be after arrival', path: ['departure'] }

// --- Availability -----------------------------------------------------------------------------------

// Booking for a corporate account (brick 12) or a travel agent (Stage 4 brick 10): its linked
// plans join the list, first. One or the other, never both.
const corporate = { corporateAccountId: idSchema.optional(), travelAgentId: idSchema.optional() }
const oneHolder = (input: {
  corporateAccountId?: string | undefined
  travelAgentId?: string | undefined
}) => !(input.corporateAccountId && input.travelAgentId)
const oneHolderIssue = {
  message: 'Pick a travel agent or a corporate account, not both',
  path: ['travelAgentId'],
}

export const availabilityInputSchema = z
  .object({ ...hotel, ...stayDates, ...party, ...corporate })
  .refine(afterArrival, departureIssue)
  .refine(oneHolder, oneHolderIssue)
export type AvailabilityInput = z.infer<typeof availabilityInputSchema>

export const stayTermsSchema = z.object({
  planName: z.string(),
  planCode: z.string(),
  mealPlan: mealPlanSchema,
  mealAllocation: z.string().nullable(),
  cancellation: cancellationPolicySchema,
  deposit: depositRuleSchema,
  pricesIncludeTaxes: z.boolean(),
})
export type StayTerms = z.infer<typeof stayTermsSchema>

const restrictionBreakSchema = z.object({
  kind: z.enum(['closed', 'closed_to_arrival', 'min_stay']),
  date: calendarDateSchema,
  message: z.string(),
})

export const bookablePlanSchema = z.object({
  ratePlanId: idSchema,
  name: z.string(),
  code: z.string(),
  mealPlan: mealPlanSchema,
  // "BAR + ₦18,000" for derived plans.
  derivedLabel: z.string().nullable(),
  terms: stayTermsSchema,
  // The average a night before taxes (net and rounding) and all-in, whatever the plan's basis.
  perNightExcl: z.string(),
  perNightIncl: z.string(),
  // Nightly prices differ across the stay: the card shows "avg".
  varies: z.boolean(),
  totalIncl: z.string(),
  // The first night all-in (the booking site's first-night deposit, Stage 4 brick 2).
  firstNightIncl: z.string(),
  breaks: z.array(restrictionBreakSchema),
  // One of the picked corporate account's negotiated plans (listed first, "Acme Energy Ltd's rates").
  negotiated: z.boolean(),
})
export type BookablePlan = z.infer<typeof bookablePlanSchema>

export const availabilityRoomTypeSchema = z.object({
  id: idSchema,
  name: z.string(),
  code: z.string(),
  maxAdults: z.number().int(),
  maxChildren: z.number().int(),
  // Rooms left per night, never below 0 (up to 14 nights; longer stays: `lowest` only).
  nights: z.array(z.object({ date: calendarDateSchema, left: z.number().int() })),
  lowest: z.object({ date: calendarDateSchema, left: z.number().int() }),
  // Nights with nothing bookable (rooms left + overbooking limit < 1).
  soldOut: z.array(calendarDateSchema),
  sellable: z.boolean(),
  reason: z.enum(['sold_out', 'too_many_guests', 'not_priced']).nullable(),
  // Lowest all-in price a night across the plans, taxes included whatever the plan's basis
  // ("from ₦120,000.00 incl. taxes", decision 0032).
  from: z.string().nullable(),
  plans: z.array(bookablePlanSchema),
})
export type AvailabilityRoomType = z.infer<typeof availabilityRoomTypeSchema>

export const availabilitySchema = z.object({
  property: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    checkInTime: z.string(),
    timeZone: z.string(),
  }),
  // ready, or why Room & rate shows one message instead.
  setup: z.enum(['ready', 'no_rooms', 'no_rates']),
  roomTypes: z.array(availabilityRoomTypeSchema),
  // Every type sold out on some night: the first such night and the free nights around it.
  fullyBooked: z
    .object({
      date: calendarDateSchema,
      freeBefore: calendarDateSchema.nullable(),
      freeFrom: calendarDateSchema.nullable(),
    })
    .nullable(),
  // The member's discount limit in % (null = no limit); canDiscount false = no discounts at all.
  canDiscount: z.boolean(),
  discountLimit: z.string().nullable(),
})
export type Availability = z.infer<typeof availabilitySchema>

// --- Quote --------------------------------------------------------------------------------------------

export const quoteInputSchema = z
  .object({
    ...hotel,
    roomTypeId: idSchema,
    ratePlanId: idSchema,
    ...stayDates,
    ...party,
    discount: discountInputSchema.optional(),
    nationality: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    guestId: idSchema.optional(),
    ...corporate,
  })
  .refine(afterArrival, departureIssue)
  .refine(oneHolder, oneHolderIssue)
export type StayQuoteInput = z.input<typeof quoteInputSchema>

export const summedLineSchema = z.object({
  key: z.string(),
  taxId: idSchema,
  kind: taxKindSchema,
  name: z.string(),
  ratePercent: z.string(),
  amount: z.string(),
})

export const quotedNightSchema = z.object({
  date: calendarDateSchema,
  planPrice: z.string(),
  soldPrice: z.string(),
  extraAdult: z.string(),
  mealAllocation: z.string(),
  net: z.string(),
  lines: z.array(summedLineSchema),
  rounding: z.string(),
  gross: z.string(),
})
export type QuotedNight = z.infer<typeof quotedNightSchema>

const cancellationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('non_refundable'), penalty: z.string() }),
  z.object({
    kind: z.literal('free_until'),
    deadline: z.iso.datetime(),
    penalty: z.string(),
    penaltyKind: z.enum(['first_night', 'full_stay', 'percent_of_stay']),
    percent: z.string().nullable(),
  }),
])

export const totalsSchema = z.object({
  net: z.string(),
  lines: z.array(summedLineSchema),
  rounding: z.string(),
  total: z.string(),
})

export const stayQuoteSchema = z.object({
  quoteHash: z.string(),
  roomTypeId: idSchema,
  roomTypeName: z.string(),
  ratePlanId: idSchema,
  terms: stayTermsSchema,
  nights: z.array(quotedNightSchema),
  totals: totalsSchema,
  deposit: z.object({ amount: z.string(), dueAt: z.iso.datetime() }).nullable(),
  cancellation: cancellationSchema,
  discount: z
    .object({
      percent: z.string(),
      // The amount off the whole stay, when the discount is given as one (stage 6).
      amountOff: z.string().nullable().optional(),
      limit: z.string().nullable(),
      within: z.boolean(),
    })
    .nullable(),
  breaks: z.array(restrictionBreakSchema),
  fx: z.object({ amount: z.string(), currency: z.string(), text: z.string() }).nullable(),
  // The same guest's other confirmed reservations at this hotel overlapping these nights.
  overlaps: z.array(
    z.object({
      id: idSchema,
      number: z.string(),
      arrival: calendarDateSchema,
      departure: calendarDateSchema,
    }),
  ),
})
export type StayQuote = z.infer<typeof stayQuoteSchema>

// --- Create ---------------------------------------------------------------------------------------------

export const guestChoiceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('existing'),
    id: idSchema,
    // The details as confirmed with the guest; a difference updates the record (audited).
    corrections: guestCorrectionsSchema.optional(),
  }),
  z.object({ kind: z.literal('new'), fields: guestFieldsSchema }),
])

// A booking's guest: a picked or new one, or the guest of the chat it is booked from, whose phone
// the server takes from the conversation (fix brief D45: the chat's number never reaches the
// device in full).
export const bookingGuestSchema = z.discriminatedUnion('kind', [
  ...guestChoiceSchema.options,
  z.object({ kind: z.literal('chat'), fields: chatGuestFieldsSchema }),
])

export const createReservationSchema = z
  .object({
    // Made when the sheet opened: pressing twice, or a retry after a timeout, returns the same booking.
    idempotencyKey: z.uuidv7(),
    ...hotel,
    guest: bookingGuestSchema,
    source: deskSourceSchema,
    notes: z.string().trim().max(NOTES_MAX, 'Use 500 characters or fewer').optional(),
    // Booked from a guest inbox chat (Stage 4 brick 6): source WhatsApp; the chat gets a "Booked"
    // line and, if it had no profile, the booking's guest.
    conversationId: idSchema.optional(),
    // The corporate account the booking is for (brick 12): its plans, guarantee Company when it has
    // credit, and each stay's routing from its Pays for. Or the travel agent it is for (Stage 4
    // brick 10): source Travel agent, its linked plans, its reference and commission % kept on it.
    ...corporate,
    agentReference: agentReferenceSchema.optional(),
    stays: z
      .array(
        z
          .object({
            roomTypeId: idSchema,
            ratePlanId: idSchema,
            ...stayDates,
            ...party,
            quoteHash: z.string().min(1),
            discount: discountInputSchema.optional(),
            restrictionReason: z
              .string()
              .trim()
              .min(3, 'Say why, in a few words')
              .max(300)
              .optional(),
            // An approval for a discount over the member's limit (spec: stage-1-approvals.md).
            approvalId: idSchema.optional(),
            // Booked from a tape chart cell: the room, assigned in the booking's transaction.
            roomId: idSchema.optional(),
          })
          .refine(afterArrival, departureIssue),
      )
      .min(1)
      .max(MAX_STAYS)
      // An approval covers one stay (spec: stage-1-approvals.md).
      .refine(
        (list) => {
          const ids = list.flatMap((stay) => (stay.approvalId ? [stay.approvalId] : []))
          return new Set(ids).size === ids.length
        },
        { message: 'An approval covers one stay. Ask for each stay.' },
      ),

    // Decision 0053: a plan whose deposit is due at booking is booked only with it paid, in the
    // booking's transaction, on the taker's open shift (cash or POS; a typed transfer isn't seen).
    payment: z.object({ lines: z.array(paymentLineSchema).min(1).max(3) }).optional(),
  })
  .refine(oneHolder, oneHolderIssue)
  .refine((input) => !input.agentReference || input.travelAgentId, {
    message: 'Pick the travel agent this reference is from',
    path: ['agentReference'],
  })
  .refine((input) => input.guest.kind !== 'chat' || Boolean(input.conversationId), {
    message: CONTACT_MESSAGE,
    path: ['guest', 'fields', 'phone'],
  })
export type CreateReservationInput = z.input<typeof createReservationSchema>

export const createdReservationSchema = z.object({
  id: idSchema,
  number: z.string(),
  // A picked guest's typed phone or email that was kept as on file, for lack of guest.edit
  // (privacy gaps), so the sheet can say so.
  contactKept: z.array(z.enum(['phone', 'email'])).optional(),
})

// --- List -------------------------------------------------------------------------------------------

export const RESERVATION_VIEWS = ['upcoming', 'booked_today', 'all'] as const
export type ReservationView = (typeof RESERVATION_VIEWS)[number]

// By arrival (soonest or latest first) or by when it was booked (newest or oldest first).
export const RESERVATION_SORTS = ['arrival', 'arrival_desc', 'booked_desc', 'booked'] as const
export type ReservationSort = (typeof RESERVATION_SORTS)[number]

// Upcoming opens on who arrives next (the desk works from it); the other views on the newest booking.
export const defaultReservationSort = (view: ReservationView): ReservationSort =>
  view === 'upcoming' ? 'arrival' : 'booked_desc'

export const listReservationsSchema = pageQuerySchema.extend({
  propertyId: idSchema.optional(),
  view: z.enum(RESERVATION_VIEWS).default('upcoming'),
  // Left out: the view's own order (defaultReservationSort).
  sort: z.enum(RESERVATION_SORTS).optional(),
  q: z.string().trim().max(120).optional(),
  status: reservationStatusSchema.optional(),
  roomTypeId: idSchema.optional(),
  source: reservationSourceSchema.optional(),
  arrivalFrom: calendarDateSchema.optional(),
  arrivalTo: calendarDateSchema.optional(),
  depositDue: z.boolean().optional(),
})
export type ListReservationsInput = z.input<typeof listReservationsSchema>

export const reservationRowSchema = z.object({
  id: idSchema,
  number: z.string(),
  propertyId: idSchema,
  propertyName: z.string(),
  guestName: z.string(),
  foreign: z.boolean(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  roomTypeName: z.string(),
  source: reservationSourceSchema,
  status: reservationStatusSchema,
  // What is still to pay of the deposit (null once paid or when none was asked).
  depositDue: z.object({ amount: z.string(), dueAt: z.iso.datetime() }).nullable(),
  depositPaid: z.boolean(),
  // Payments less refunds on the booking's folios.
  paid: z.string(),
  total: z.string(),
  // Cancelled and no-show rows: the penalty to charge, waived, or none.
  penalty: z.object({ amount: z.string(), waived: z.boolean() }).nullable(),
  bookedAt: z.iso.datetime(),
  // The hotel's, so the booked time reads the same on every device.
  timeZone: z.string(),
})
export type ReservationRow = z.infer<typeof reservationRowSchema>

// --- Detail -------------------------------------------------------------------------------------------

export const activityEntrySchema = z.object({
  id: idSchema,
  action: z.string(),
  title: z.string(),
  detail: z.string().nullable(),
  actorName: z.string().nullable(),
  at: z.iso.datetime(),
})

// A penalty on the detail's Penalty card (brick 6), with the latest waiver request when one was asked.
export const penaltyViewSchema = z.object({
  id: idSchema,
  kind: penaltyKindSchema,
  amount: z.string(),
  basisLabel: z.string(),
  status: penaltyStatusSchema,
  businessDate: calendarDateSchema,
  waived: z
    .object({
      byName: z.string(),
      at: z.iso.datetime(),
      reason: z.string(),
      approverName: z.string().nullable(),
      method: z.enum(['pin_here', 'inbox']).nullable(),
    })
    .nullable(),
  request: z
    .object({
      approvalId: idSchema,
      status: z.enum(['pending', 'approved', 'declined', 'expired', 'cancelled']),
      approverName: z.string(),
      expiresAt: z.iso.datetime(),
      comment: z.string().nullable(),
      // Asked by the reader (they can ask again or wait).
      mine: z.boolean(),
    })
    .nullable(),
})
export type PenaltyView = z.infer<typeof penaltyViewSchema>

export const reservationDetailSchema = z.object({
  id: idSchema,
  number: z.string(),
  // A group booking's name (brick 14): the page is the group's (#32).
  group: z.string().nullable(),
  status: reservationStatusSchema,
  source: reservationSourceSchema,
  guarantee: z.enum(['none', 'deposit', 'company']),
  corporate: z.object({ id: idSchema, number: z.string(), name: z.string() }).nullable(),
  // Stage 4 brick 10: the travel agent it was booked for, its reference and the commission % as
  // it was at booking (for the record; not tracked).
  travelAgent: z
    .object({
      id: idSchema,
      name: z.string(),
      reference: z.string().nullable(),
      commissionPercent: z.string().nullable(),
    })
    .nullable(),
  notes: z.string().nullable(),
  quotedTotal: z.string(),
  // Payments less refunds over every folio of the booking, so the page says paid in full or part.
  paid: z.string(),
  depositDue: z.object({ amount: z.string(), dueAt: z.iso.datetime() }).nullable(),
  // Booked on the site asking for money now (Stage 4 brick 2): held unpaid until a time, or paid.
  sitePayment: z
    .object({
      kind: z.enum(['deposit', 'full']),
      status: z.enum(['awaiting', 'paid', 'released']),
      holdUntil: z.iso.datetime(),
    })
    .nullable(),
  // Held for a bank transfer (decision 0055) whose guest pressed "I've paid", not confirmed by the
  // hotel. `split`: cancelled online by the guest, what the hotel keeps of it and sends back if it
  // still arrives, by the terms booked on (B10).
  saidPaid: z
    .object({
      amount: z.string(),
      at: z.iso.datetime(),
      split: z.object({ kept: z.string(), back: z.string() }).nullable(),
    })
    .nullable(),
  // Decision 0056: reserved free on the booking site, held until the cut-off unless the desk keeps it.
  freeHold: z.object({ status: z.enum(SITE_HOLD_STATUSES), until: z.iso.datetime() }).nullable(),
  // Stage 4 brick 5: booked on an OTA through the channel manager.
  channel: reservationChannelSchema.nullable(),
  bookedAt: z.iso.datetime(),
  bookedOnBusinessDate: calendarDateSchema,
  bookedByName: z.string(),
  property: z.object({
    id: idSchema,
    name: z.string(),
    address: z.string().nullable(),
    checkInTime: z.string(),
    timeZone: z.string(),
    businessDate: calendarDateSchema,
    archived: z.boolean(),
  }),
  guest: z.object({
    id: idSchema,
    title: z.string().nullable(),
    firstName: z.string(),
    lastName: z.string(),
    // Masked (NDPA 2023, D45): the full values leave the server only through
    // reservations.guestContact, a click that is checked and audited.
    maskedPhone: z.string().nullable(),
    maskedEmail: z.string().nullable(),
    // reservation.manage (the people who correct a guest's details), as on the guest's profile.
    canShowContact: z.boolean(),
    nationality: z.string().nullable(),
    // Stage 4 brick 9: VIP, and the blacklist's reason (a warning; null when not blacklisted).
    vip: z.boolean(),
    blacklistReason: z.string().nullable(),
  }),
  // Stage 4 brick 9: a site, OTA or chat booking taken for a blacklisted guest.
  blacklistedGuestBooked: z.boolean(),
  // Sum of the stays' versions, for cancel and no-show.
  version: z.number().int(),
  // Cancelled or marked no-show: when, by whom, why.
  end: z
    .object({
      kind: z.enum(['cancelled', 'no_show']),
      at: z.iso.datetime(),
      businessDate: calendarDateSchema,
      byName: z.string(),
      reason: endReasonSchema.nullable(),
      reasonText: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  penalties: z.array(penaltyViewSchema),
  // What the reader may do now (the server checks again).
  actions: z.object({
    modify: z.boolean(),
    cancel: z.boolean(),
    noShow: z.boolean(),
    blocked: z.enum(['ended', 'arrival_passed', 'not_arrived', 'in_house']).nullable(),
    canManage: z.boolean(),
    canWaive: z.boolean(),
    // Room move / Assign room (brick 7): room.move and a confirmed stay arriving from today on, or
    // an in-house stay with a night left (brick 8).
    roomMove: z.boolean(),
    // Check in (brick 8): stay.check_in, a confirmed stay arriving on the business date; or why not.
    checkIn: z.boolean(),
    checkInBlocked: z.string().nullable(),
    // Reverse check-in: stay.check_in_reverse, checked in on the business date by someone else.
    reverseCheckIn: z.boolean(),
    printCard: z.boolean(),
  }),
  stays: z.array(
    z.object({
      id: idSchema,
      version: z.number().int(),
      roomTypeId: idSchema,
      roomTypeName: z.string(),
      arrival: calendarDateSchema,
      departure: calendarDateSchema,
      adults: z.number().int(),
      children: z.number().int(),
      terms: stayTermsSchema,
      cancellation: cancellationSchema,
      discount: z
        .object({
          percent: z.string(),
          // The amount off the whole stay, when it was given as one (stage 6).
          amountOff: z.string().nullable().optional(),
          reason: discountReasonSchema,
          reasonText: z.string().nullable(),
          note: z.string().nullable(),
          byName: z.string(),
          // Who approved a discount over the limit (brick 5), with how.
          approverName: z.string().nullable(),
        })
        .nullable(),
      restrictionOverride: z
        .object({ kind: z.string(), date: calendarDateSchema, reason: z.string() })
        .nullable(),
      // The assigned room, or null (Not assigned).
      room: z.object({ id: idSchema, number: z.string() }).nullable(),
      status: z.enum(['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']),
      // Checked in (brick 8): when, by whom, on which business date; earlier rooms of an in-house
      // stay that moved (decision 0030); the ID photo still to add; the card printed.
      checkIn: z
        .object({
          at: z.iso.datetime(),
          byName: z.string(),
          businessDate: calendarDateSchema,
          cardPrinted: z.boolean(),
          idPhotoMissing: z.boolean(),
          // Finish details later: the registration is still to finish.
          registrationUnfinished: z.boolean(),
        })
        .nullable(),
      earlierRooms: z.array(
        z.object({ number: z.string(), from: calendarDateSchema, to: calendarDateSchema }),
      ),
      // Tax lines recomputed with the rules in force on each night; null lines when the hotel's
      // taxes aren't set up any more.
      nights: z.array(quotedNightSchema),
      totals: totalsSchema,
    }),
  ),
  taxesSetUp: z.boolean(),
  // The hotel's guest transfer account, for the copied confirmation.
  transferAccount: z
    .object({ bankName: z.string(), accountNumber: z.string(), accountName: z.string() })
    .nullable(),
  activity: z.array(activityEntrySchema),
  canAudit: z.boolean(),
})
export type ReservationDetail = z.infer<typeof reservationDetailSchema>

export const reservationsContract = {
  reservations: {
    availability: oc.input(availabilityInputSchema).output(availabilitySchema),
    quote: oc.input(quoteInputSchema).output(stayQuoteSchema),
    create: oc.input(createReservationSchema).output(createdReservationSchema),
    list: oc.input(listReservationsSchema).output(pageSchema(reservationRowSchema)),
    get: oc.input(z.object({ id: idSchema })).output(reservationDetailSchema),
    // Show: the booked guest's full phone and email (D45), audited as guest.contact_viewed.
    guestContact: oc
      .input(z.object({ id: idSchema }))
      .output(z.object({ phone: z.string().nullable(), email: z.string().nullable() })),
  },
  guests: {
    search: oc.input(guestSearchInputSchema).output(z.array(guestMatchSchema)),
  },
}
