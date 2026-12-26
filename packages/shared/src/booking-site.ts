// The booking site (Stage 4 brick 1, spec: docs/specs/stage-4-booking-site.md): one public page per
// hotel at /book/<slug> where a guest picks dates, sees what is free at the all-in price and books,
// paying at the hotel. The settings are on Rates & channels › Booking site. Amounts leave the server
// as decimal strings with their ₦ words made there, so the guest's page needs no money library.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { emailField, phoneField } from './guests.ts'
import { idSchema } from './ids.ts'
import { dec, toAmount } from './money.ts'
import { type FeePayer, type FeeRate, grossUp, PAYSTACK_RULES } from './paystack.ts'
import { formatNaira } from './rates.ts'
import {
  reserveSettingsInput,
  reserveSettingsSchema,
  SITE_RESERVE_CHOICES,
  siteFreeHoldSchema,
  siteRefundSchema,
  siteReserveSchema,
} from './site-reserve.ts'
import {
  holdLengthWords,
  siteTransferSchema,
  transferSettingsInput,
  transferSettingsSchema,
} from './transfer-holds.ts'

// Lowercase letters, digits and hyphens, 3–60, starting and ending with a letter or digit.
export const BOOKING_SITE_SLUG = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/
// Words the site's own pages use, so no hotel can take them.
export const RESERVED_SITE_SLUGS = ['manage', 'photos', 'api', 'assets'] as const
// The manage link's token: 12 random bytes as base64url, 16 characters. Never the reservation id.
export const MANAGE_TOKEN = /^[A-Za-z0-9_-]{16}$/
// A photo's public name: 16 random characters and its extension, never an id.
export const SITE_PHOTO_NAME = /^[A-Za-z0-9_-]{16}\.(jpg|png|webp)$/
// A chat's reference in an assistant's booking link (brick 8): 9 random bytes as base64url. Never
// the conversation's id.
export const SITE_CHAT_REF = /^[A-Za-z0-9_-]{12}$/

export const SITE_MAX_ROOMS = 4
export const SITE_MAX_NIGHTS = 30
export const SITE_MAX_DAYS_AHEAD = 365
export const SITE_NOTE_MAX = 300
export const SITE_DESCRIPTION_MAX = 160
export const SITE_CANCELLATION_MAX = 300
export const SITE_PHOTO_MAX_BYTES = 5 * 1024 * 1024
// Photos per room type; the first is the one shown on the card.
export const SITE_ROOM_PHOTOS_MAX = 6
export const SITE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

// --- Paying on the site (Stage 4 brick 2, decision 0039) ------------------------------------------

export const SITE_PAYMENTS = ['hotel', 'deposit', 'full'] as const
export type SitePayment = (typeof SITE_PAYMENTS)[number]
export const SITE_DEPOSIT_RULES = ['first_night', 'percent'] as const
export type SiteDepositRule = (typeof SITE_DEPOSIT_RULES)[number]
export const SITE_PAYMENT_STATUSES = ['awaiting', 'paid', 'released'] as const
export type SitePaymentStatus = (typeof SITE_PAYMENT_STATUSES)[number]
// Configuration: how long an unpaid booking holds its rooms, and how often the guest's page asks.
// retryGapSeconds: Try again opens at most one Paystack transaction per booking in this time.
export const SITE_PAYMENT_RULES = {
  holdMinutes: 30,
  pollSeconds: 3,
  checkEverySeconds: 5,
  retryGapSeconds: 10,
} as const
export const SITE_RELEASE_REASON = 'Payment not completed'
export const SITE_HOLD_HELP = 'Unpaid bookings are released after 30 minutes.'

export type SitePaymentSetting =
  | { payment: 'hotel' }
  | { payment: 'full' }
  | { payment: 'deposit'; depositRule: 'first_night' }
  | { payment: 'deposit'; depositRule: 'percent'; depositPercent: string }

// What the guest pays now for a stay (the hotel receives it; Paystack's fee is added on top), or
// null to pay at the hotel. A non-refundable plan is paid in full whatever the setting. Never below
// Paystack's minimum, never above the stay. Rounded once, half-up, to the kobo.
export function sitePayNow(
  setting: SitePaymentSetting,
  stay: { total: string; firstNight: string; nonRefundable: boolean },
): { kind: 'deposit' | 'full'; amount: string } | null {
  const total = dec(stay.total)
  if (stay.nonRefundable || setting.payment === 'full') {
    return { kind: 'full', amount: toAmount(total) }
  }
  if (setting.payment === 'hotel') return null
  const asked =
    setting.depositRule === 'first_night'
      ? dec(stay.firstNight)
      : total.times(setting.depositPercent).dividedBy(100)
  const floored = asked.lessThan(PAYSTACK_RULES.minimum) ? dec(PAYSTACK_RULES.minimum) : asked
  const amount = floored.greaterThan(total) ? total : floored
  return { kind: amount.equals(total) ? 'full' : 'deposit', amount: toAmount(amount) }
}

// How the guest pays now: Paystack's checkout, or a bank transfer to the hotel's account (decision
// 0055: only when the owning company has no usable Paystack).
export const SITE_PAY_RAILS = ['paystack', 'transfer'] as const
export type SitePayRail = (typeof SITE_PAY_RAILS)[number]

export const sitePaySchema = z.object({
  rail: z.enum(SITE_PAY_RAILS),
  kind: z.enum(['deposit', 'full']),
  // What the hotel receives now, the fee added for the guest, what Paystack charges, and the rest.
  now: z.string(),
  nowText: z.string(),
  fee: z.string(),
  feeText: z.string(),
  charge: z.string(),
  chargeText: z.string(),
  later: z.string(),
  laterText: z.string(),
  // A transfer: how long the booking is held unpaid ("2 hours"); null with Paystack.
  holdText: z.string().nullable(),
})
export type SitePay = z.infer<typeof sitePaySchema>

// The guest's lines: "Pay ₦81,000 now (deposit) · ₦189,000 at the hotel", the fee and the button.
// A transfer (no fee) charges exactly what the hotel receives.
export function sitePayView(
  total: string,
  now: { kind: 'deposit' | 'full'; amount: string },
  fee: { rate: FeeRate; feePayer: FeePayer } | null,
  holdMinutes: number | null = null,
): SitePay {
  const up = fee
    ? grossUp({ applied: now.amount, rate: fee.rate, feePayer: fee.feePayer })
    : { guestFee: '0.00', gross: toAmount(now.amount) }
  const later = toAmount(dec(total).minus(now.amount))
  return {
    rail: fee ? 'paystack' : 'transfer',
    kind: now.kind,
    now: now.amount,
    nowText: formatNaira(now.amount),
    fee: up.guestFee,
    feeText: formatNaira(up.guestFee),
    charge: up.gross,
    chargeText: formatNaira(up.gross),
    later,
    laterText: formatNaira(later),
    holdText: !fee && holdMinutes ? holdLengthWords(holdMinutes) : null,
  }
}

export const bookingSitePath = (slug: string) => `/book/${slug}`
export const manageBookingPath = (token: string) => `/book/manage/${token}`

export const siteSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Use 3 characters or more')
  .max(60, 'Use 60 characters or fewer')
  .regex(BOOKING_SITE_SLUG, 'Use lowercase letters, digits and hyphens')
  .refine((slug) => !(RESERVED_SITE_SLUGS as readonly string[]).includes(slug), {
    message: 'That link is taken. Try another.',
  })

// --- Settings (staff) -----------------------------------------------------------------------------

export const bookingSiteSettingsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  on: z.boolean(),
  slug: z.string(),
  cancellationText: z.string(),
  phone: z.string().nullable(),
  whatsapp: z.string().nullable(),
  // From the hotel's own settings, shown here; changed in Settings › Hotels.
  checkInTime: z.string(),
  checkOutTime: z.string(),
  coverPhotoUrl: z.string().nullable(),
  // Stage 4 brick 2: what the site asks for, and whether the owning company can take it online.
  payment: z.enum(SITE_PAYMENTS),
  depositRule: z.enum(SITE_DEPOSIT_RULES).nullable(),
  depositPercent: z.string().nullable(),
  // Null when Paystack can take Deposit and Full payment; else why not, in the GM's words.
  paystackBlocked: z.string().nullable(),
  // Decision 0055: pay by transfer to the hotel's account, used when Paystack can't take it.
  transfer: transferSettingsSchema,
  // Paystack is switched off for this whole server (decision 0056): the page doesn't mention it.
  paystackOff: z.boolean(),
  // Without taxes no night has a price: the site can't be switched on until they're set up.
  taxesSetUp: z.boolean(),
  // Decision 0056: Reserve free, its cut-off, and what a guarantee costs to cancel.
  reserve: reserveSettingsSchema,
  roomTypes: z.array(
    z.object({
      roomTypeId: idSchema,
      name: z.string(),
      description: z.string(),
      // In the order guests see them.
      photos: z.array(z.object({ name: z.string(), url: z.string() })),
    }),
  ),
  plans: z.array(
    z.object({
      ratePlanId: idSchema,
      name: z.string(),
      code: z.string(),
      corporateOnly: z.boolean(),
      onSite: z.boolean(),
    }),
  ),
})
export type BookingSiteSettings = z.infer<typeof bookingSiteSettingsSchema>

export const bookingSiteInputSchema = z.object({ propertyId: idSchema })

export const saveBookingSiteInputSchema = z
  .object({
    propertyId: idSchema,
    on: z.boolean(),
    slug: siteSlugSchema,
    cancellationText: z
      .string()
      .trim()
      .max(SITE_CANCELLATION_MAX, `Use ${SITE_CANCELLATION_MAX} characters or fewer`),
    phone: phoneField.optional(),
    whatsapp: phoneField.optional(),
    roomTypes: z
      .array(
        z.object({
          roomTypeId: idSchema,
          description: z
            .string()
            .trim()
            .max(SITE_DESCRIPTION_MAX, `Use ${SITE_DESCRIPTION_MAX} characters or fewer`),
        }),
      )
      .max(100),
  })
  // Guests are told to call when nothing is free, so a site that's on needs the hotel's phone.
  .refine((site) => !site.on || Boolean(site.phone), {
    message: 'Add the phone number guests can call',
    path: ['phone'],
  })
export type SaveBookingSiteInput = z.input<typeof saveBookingSiteInputSchema>
export type SaveBookingSite = z.output<typeof saveBookingSiteInputSchema>

export const setSitePaymentInputSchema = z
  .object({
    propertyId: idSchema,
    payment: z.enum(SITE_PAYMENTS),
    depositRule: z.enum(SITE_DEPOSIT_RULES).optional(),
    depositPercent: z.coerce
      .number()
      .int('Use a whole percentage')
      .min(10, 'Use 10% to 100%')
      .max(100, 'Use 10% to 100%')
      .optional(),
    ...transferSettingsInput,
    ...reserveSettingsInput,
  })
  .refine((v) => v.payment !== 'deposit' || Boolean(v.depositRule), {
    message: 'Choose the first night or a percentage',
    path: ['depositRule'],
  })
  .refine((v) => v.depositRule !== 'percent' || v.depositPercent !== undefined, {
    message: 'Enter a percentage from 10% to 100%',
    path: ['depositPercent'],
  })
  .refine((v) => v.payment !== 'hotel' || v.guaranteeDates.length === 0, {
    message: 'Ask for a deposit or full payment before requiring it on busy dates',
    path: ['guaranteeDates'],
  })
export type SetSitePaymentInput = z.input<typeof setSitePaymentInputSchema>

export const setPlanOnSiteInputSchema = z.object({
  propertyId: idSchema,
  ratePlanId: idSchema,
  on: z.boolean(),
})
export type SetPlanOnSiteInput = z.infer<typeof setPlanOnSiteInputSchema>

// A photo, resized in the browser first (phones never download a 12 MB original). No room type: the
// cover photo (it replaces the one there); a room type's joins the end of its photos.
export const sitePhotoInputSchema = z.object({
  propertyId: idSchema,
  roomTypeId: idSchema.optional(),
  contentType: z.enum(SITE_PHOTO_TYPES),
  // Base64, at most 5 MB decoded.
  data: z.string().max(Math.ceil((SITE_PHOTO_MAX_BYTES * 4) / 3) + 4, 'That photo is over 5 MB.'),
})
export type SitePhotoInput = z.infer<typeof sitePhotoInputSchema>

// A room type's photo by its name, or (no room type) the cover.
export const removeSitePhotoInputSchema = z.object({
  propertyId: idSchema,
  roomTypeId: idSchema.optional(),
  photo: z.string().regex(SITE_PHOTO_NAME).optional(),
})

export type RemoveSitePhotoInput = z.infer<typeof removeSitePhotoInputSchema>

// Which of a room type's photos guests see first.
export const firstSitePhotoInputSchema = z.object({
  propertyId: idSchema,
  roomTypeId: idSchema,
  photo: z.string().regex(SITE_PHOTO_NAME),
})
export type FirstSitePhotoInput = z.infer<typeof firstSitePhotoInputSchema>

// --- The public site ------------------------------------------------------------------------------

export const siteHotelSchema = z.object({
  name: z.string(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  whatsapp: z.string().nullable(),
  checkInTime: z.string(),
  checkOutTime: z.string(),
  cancellationText: z.string(),
  coverPhoto: z.string().nullable(),
  // The first arrival the site takes (the later of the business date and today at the hotel) and
  // the last.
  firstArrival: calendarDateSchema,
  lastArrival: calendarDateSchema,
  // False while the hotel can't price a night (its taxes aren't set up): the page gives the phone
  // and WhatsApp instead of the calendar.
  open: z.boolean(),
})
export type SiteHotel = z.infer<typeof siteHotelSchema>

// Guests per room: every room booked takes this party.
const party = {
  adults: z.coerce.number().int().min(1, 'At least 1 adult').max(10),
  children: z.coerce.number().int().min(0).max(10).default(0),
}

export const siteSearchSchema = z.object({
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  ...party,
})
export type SiteSearch = z.infer<typeof siteSearchSchema>

// --- The price calendar ---------------------------------------------------------------------------

export const siteMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')

export const siteCalendarQuerySchema = z.object({
  // Left out: the month of the first arrival.
  month: siteMonthSchema.optional(),
  adults: party.adults.default(2),
  children: party.children,
})

// One month: each night the site can still sell, with its lowest all-in price, and every room type
// with its lowest price that month (what the page shows before the guest picks dates).
export const siteCalendarSchema = z.object({
  month: siteMonthSchema,
  days: z.array(
    z.object({
      date: calendarDateSchema,
      // Something is free that night; otherwise it can only be the day the guest leaves.
      open: z.boolean(),
      // Free, but no stay may start that night.
      noArrival: z.boolean(),
      // "₦120,000" and, for the small square, "120k". Null when nothing is free.
      priceText: z.string().nullable(),
      shortText: z.string().nullable(),
      // The month's lowest price.
      lowest: z.boolean(),
      // The fewest nights a stay from this date can have, on any room.
      minStay: z.number().int(),
    }),
  ),
  // The month's lowest price, for the page's first line.
  fromText: z.string().nullable(),
  // Some room on the site takes this party; when none does, no night is "Full".
  roomForParty: z.boolean(),
  // Guests may reserve now and pay at the hotel (outside the dates that need a guarantee).
  payOnArrival: z.boolean(),
  roomTypes: z.array(
    z.object({
      roomTypeId: idSchema,
      name: z.string(),
      description: z.string(),
      photos: z.array(z.string()),
      sleeps: z.string(),
      fromText: z.string().nullable(),
    }),
  ),
})
export type SiteCalendar = z.infer<typeof siteCalendarSchema>

// "120k", "132.5k", "1.2m": a night's price in a calendar square.
export function shortNaira(amount: string): string {
  const value = dec(amount)
  if (value.lessThan(1000)) return value.toFixed(0)
  // 999,960 is 1m, not 1000k.
  const thousands = value.dividedBy(1000).toDecimalPlaces(1)
  if (thousands.lessThan(1000))
    return `${thousands.toDecimalPlaces(value.lessThan(100_000) ? 1 : 0)}k`
  return `${value.dividedBy(1_000_000).toDecimalPlaces(2)}m`
}

export const sitePlanSchema = z.object({
  ratePlanId: idSchema,
  name: z.string(),
  // "Breakfast included", or null for room only.
  meals: z.string().nullable(),
  // All-in for one room for the stay, and for 1 to 4 rooms (as many as are left).
  total: z.string(),
  totalText: z.string(),
  byRooms: z.array(
    z.object({
      rooms: z.number().int(),
      total: z.string(),
      totalText: z.string(),
      // Paid now on the site (Stage 4 brick 2), or null to pay at the hotel.
      pay: sitePaySchema.nullable(),
    }),
  ),
  // "Free cancellation until Tue 1 Dec, 14:00" or "Non-refundable".
  cancellation: z.string(),
  nonRefundable: z.boolean(),
  // Null when bookable; else why not ("Minimum 2 nights", "No arrivals on this date").
  blocked: z.string().nullable(),
  // The nights this plan needs, when that's what blocks it.
  needsNights: z.number().int().nullable(),
  // One room's price a night, when every night costs the same.
  nightText: z.string().nullable(),
})
export type SitePlan = z.infer<typeof sitePlanSchema>

export const siteRoomTypeSchema = z.object({
  roomTypeId: idSchema,
  name: z.string(),
  description: z.string(),
  photos: z.array(z.string()),
  sleeps: z.string(),
  // The fewest rooms left on any night of the stay (never counting the overbooking limit).
  left: z.number().int(),
  // Why it can't be booked: sold out on a night, or the party doesn't fit.
  unavailable: z.enum(['sold_out', 'too_many_guests']).nullable(),
  soldOutOn: calendarDateSchema.nullable(),
  plans: z.array(sitePlanSchema),
})
export type SiteRoomType = z.infer<typeof siteRoomTypeSchema>

export const siteRoomsSchema = z.object({
  search: siteSearchSchema,
  nights: z.number().int(),
  // Decision 0056: Reserve free, Guarantee my room, or both.
  reserve: siteReserveSchema,
  roomTypes: z.array(siteRoomTypeSchema),
})
export type SiteRooms = z.infer<typeof siteRoomsSchema>

// "Tue 1 Dec" for a calendar date (the server writes every date the guest's page shows).
export function siteDayWords(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const at = new Date(Date.UTC(y, m - 1, d))
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getUTCDay()]
  const month = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ][m - 1]
  return `${day} ${d} ${month}`
}

// "14:30", optional.
const arrivalTime = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 15:00')
  .or(z.literal(''))
  .optional()

export const siteConfirmInputSchema = z.object({
  // Made when the details form opened: a double tap or a retry returns the same booking.
  idempotencyKey: z.uuidv7(),
  roomTypeId: idSchema,
  ratePlanId: idSchema,
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  ...party,
  rooms: z.coerce.number().int().min(1).max(SITE_MAX_ROOMS).default(1),
  firstName: z.string().trim().min(1, 'Enter your first name').max(60),
  lastName: z.string().trim().min(1, 'Enter your last name').max(60),
  phone: phoneField.refine((value) => Boolean(value), 'Enter your phone number'),
  email: emailField.optional(),
  arrivalTime,
  // Decision 0056. Left out: the guarantee when the site takes money, else free.
  reserve: z.enum(SITE_RESERVE_CHOICES).optional(),
  note: z.string().trim().max(SITE_NOTE_MAX, `Use ${SITE_NOTE_MAX} characters or fewer`).optional(),
  // The honeypot: hidden from people, filled in by bots. Anything here and nothing is booked.
  website: z.string().max(200).optional(),
  // Stage 4 brick 8: a link the booking assistant sent in a chat. The chat's channel becomes the
  // reservation's source, and its reference puts "Booked VI-…" in that chat.
  channel: z.enum(['whatsapp', 'instagram']).optional().catch(undefined),
  chat: z.string().regex(SITE_CHAT_REF).optional().catch(undefined),
  // The guest was told they already have a booking for these nights and wants another room.
  another: z.boolean().optional(),
  // The manage tokens of bookings this browser made: only these may be named back to it.
  mine: z.array(z.string().max(40)).max(10).optional().catch(undefined),
})
export type SiteConfirmInput = z.input<typeof siteConfirmInputSchema>

export const siteBookingSchema = z.object({
  number: z.string(),
  manageToken: z.string(),
  status: z.enum(['tentative', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']),
  firstName: z.string(),
  hotel: siteHotelSchema.pick({
    name: true,
    address: true,
    phone: true,
    whatsapp: true,
    checkInTime: true,
    coverPhoto: true,
  }),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  nights: z.number().int(),
  rooms: z.number().int(),
  adults: z.number().int(),
  children: z.number().int(),
  roomTypeName: z.string(),
  // The room type's first photo.
  roomPhoto: z.string().nullable(),
  planName: z.string(),
  total: z.string(),
  totalText: z.string(),
  cancellation: z.string(),
  // Cancel online: any booking not yet due, except a non-refundable one.
  canCancel: z.boolean(),
  // What cancelling now costs, taken from what was paid (decision 0056); null: free.
  cancelCharge: z
    .object({ amount: z.string(), amountText: z.string(), refundText: z.string().nullable() })
    .nullable(),
  // Reserved free: held until the cut-off; null for a guaranteed booking.
  freeHold: siteFreeHoldSchema.nullable(),
  refund: siteRefundSchema.nullable(),
  // Stage 4 brick 2: what the site asked to pay, and where it stands. Null: pay at the hotel.
  payment: z
    .object({
      kind: z.enum(['deposit', 'full']),
      status: z.enum(SITE_PAYMENT_STATUSES),
      // Asked now (the hotel's part), with the fee and what Paystack charges; left for the hotel.
      now: z.string(),
      nowText: z.string(),
      chargeText: z.string(),
      feeText: z.string(),
      laterText: z.string(),
      // Received so far (the hotel's part).
      paidText: z.string(),
      holdUntil: z.iso.datetime(),
      // "14:32" at the hotel.
      holdUntilText: z.string(),
      // The latest checkout: waiting on Paystack, or it failed (Try again).
      checkout: z.enum(['waiting', 'failed']).nullable(),
      // Demo Paystack (local servers only): the page plays Paystack's checkout itself.
      demo: z.boolean(),
      // Book again after a release: the hotel's site, or null when it's off.
      bookAgain: z.string().nullable(),
    })
    .nullable(),
  // Decision 0055: a booking held awaiting a bank transfer to the hotel, or null.
  transfer: siteTransferSchema.nullable(),
})
export type SiteBooking = z.infer<typeof siteBookingSchema>

// Confirm and Try again: the booking, and Paystack's checkout when the site asks for money now.
export const siteConfirmedSchema = siteBookingSchema.extend({ checkoutUrl: z.string().nullable() })
export type SiteConfirmed = z.infer<typeof siteConfirmedSchema>

export const SITE_OFF = "This hotel isn't taking online bookings right now."
export const SITE_SOLD_OUT = 'Someone just booked the last room. Pick another room or other dates.'
// Refused as a duplicate (ALREADY_BOOKED): in the browser that made the booking, and in any other.
export const SITE_ALREADY_BOOKED_HERE = (number: string) =>
  `You already have booking ${number} for these nights.`
export const SITE_ALREADY_BOOKED =
  'There is already a booking with this phone or email for these nights. Check your messages for it, or call the hotel.'
export const SITE_PRIVACY =
  'We use your details only for this booking. See how we handle your data.'
export const SITE_PRIVACY_TEXT =
  'The hotel uses your name, phone and email only to hold and manage this booking and to contact you about it, under the Nigeria Data Protection Act 2023. They are kept with your booking, never sold or shared for marketing, and you can ask the hotel to see or correct them. If you message the hotel on WhatsApp or Instagram, its booking assistant (an AI) may answer from the hotel’s own information; the hotel’s team can read the chat, and it is kept for 12 months or deleted when you ask.'
export const SITE_CANCEL_REASON = 'Cancelled by the guest online'
