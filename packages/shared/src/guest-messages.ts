// Guest messages (Stage 4 brick 3, spec: docs/specs/stage-4-guest-messages.md): three messages per
// hotel (the confirmation, a pre-arrival reminder and a review request), each sent on WhatsApp
// (SMS when WhatsApp can't) and by email, with a log of what went. Texts are plain with
// {placeholders}; a line whose placeholder has no value (no manage link on a desk booking, no
// phone set) is left out rather than sent half-empty.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { emailField } from './guests.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

// Decision 0055 adds two for pay by transfer: how to pay (the account, the amount, the booking
// number as the description and the time it's held until) and the booking released unpaid.
export const GUEST_MESSAGE_KINDS = [
  'confirmation',
  'pre_arrival',
  'review_request',
  'transfer_instructions',
  'transfer_released',
  // Decision 0056: a room reserved free, on the arrival day and when it's released.
  'arrival_check',
  'room_released',
] as const
export type GuestMessageKind = (typeof GUEST_MESSAGE_KINDS)[number]
export const GUEST_MESSAGE_KIND_LABELS: Record<GuestMessageKind, string> = {
  confirmation: 'Confirmation',
  pre_arrival: 'Pre-arrival',
  review_request: 'Review request',
  transfer_instructions: 'How to pay by transfer',
  transfer_released: 'Booking released',
  arrival_check: 'Still coming today?',
  room_released: 'Room released',
}
export const GUEST_MESSAGE_WHEN: Record<GuestMessageKind, string> = {
  confirmation: 'Within a minute of booking',
  pre_arrival: '2 days before arrival, 10:00',
  review_request: 'Day after check-out, 11:00',
  transfer_instructions: 'Within a minute of a booking that asks for a transfer',
  transfer_released: 'When a transfer booking is released unpaid',
  arrival_check: 'Arrival day, 10:00, when the room was reserved free',
  room_released: 'When a free reservation passes its cut-off',
}
// On until the hotel turns them off: a guest asked to transfer must be told where, and told when the
// booking is released. The others start off until the hotel saves them.
export const GUEST_MESSAGE_ON_BY_DEFAULT: ReadonlySet<GuestMessageKind> = new Set([
  'confirmation',
  'transfer_instructions',
  'transfer_released',
  'arrival_check',
  'room_released',
])

export const GUEST_MESSAGE_CHANNELS = ['whatsapp', 'sms', 'email'] as const
export type GuestMessageChannel = (typeof GUEST_MESSAGE_CHANNELS)[number]
export const GUEST_MESSAGE_CHANNEL_LABELS: Record<GuestMessageChannel, string> = {
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  email: 'Email',
}

export const GUEST_MESSAGE_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'skipped',
] as const
export type GuestMessageStatus = (typeof GUEST_MESSAGE_STATUSES)[number]
export const GUEST_MESSAGE_STATUS_LABELS: Record<GuestMessageStatus, string> = {
  queued: 'Queued',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
  skipped: 'Skipped',
}

export const WHATSAPP_TEMPLATE_STATUSES = ['not_set_up', 'pending', 'approved', 'rejected'] as const
export type WhatsAppTemplateStatus = (typeof WHATSAPP_TEMPLATE_STATUSES)[number]
export const WHATSAPP_TEMPLATE_STATUS_LABELS: Record<WhatsAppTemplateStatus, string> = {
  not_set_up: 'Not set up',
  pending: 'Waiting for approval',
  approved: 'Approved by Meta',
  rejected: 'Rejected by Meta',
}

export const WHATSAPP_CONNECTION_STATUSES = ['not_set_up', 'connected', 'failed'] as const
export type WhatsAppConnectionStatus = (typeof WHATSAPP_CONNECTION_STATUSES)[number]

// Configuration (the spec's "a configuration value"): when the scheduled messages go, in the
// hotel's time zone, how long the log keeps texts and recipients, and when SMS gets a warning.
export const GUEST_MESSAGE_RULES = {
  preArrivalDaysBefore: 2,
  preArrivalAt: '10:00',
  // A booking made inside the window gets the reminder only if arrival is further away than this.
  preArrivalMinHours: 12,
  arrivalCheckAt: '10:00',
  // Not sent to someone who has less than this left before the cut-off.
  arrivalCheckMinMinutes: 60,
  reviewDaysAfter: 1,
  reviewAt: '11:00',
  // A review request is never sent for a check-out older than this (a job that was down for days).
  reviewMaxDaysLate: 3,
  retentionMonths: 12,
  smsWarnParts: 3,
  // A provider that keeps failing to answer: tried this many times, then Failed.
  maxAttempts: 5,
} as const

export const GUEST_MESSAGE_PLACEHOLDERS = {
  guest_first_name: 'Guest first name',
  hotel_name: 'Hotel name',
  arrival_date: 'Arrival date',
  departure_date: 'Departure date',
  nights: 'Nights',
  room_type: 'Room type',
  reservation_number: 'Reservation number',
  total: 'Total',
  amount_paid: 'Amount paid',
  balance: 'Balance',
  manage_link: 'Manage link',
  hotel_address: 'Hotel address',
  hotel_phone: 'Hotel phone',
  check_in_time: 'Check-in time',
  review_link: 'Review link',
  pay_amount: 'Amount to transfer',
  transfer_account: 'Account to transfer to',
  pay_by: 'Transfer by',
  held_until: 'Room held until',
} as const
export type Placeholder = keyof typeof GUEST_MESSAGE_PLACEHOLDERS
export const PLACEHOLDER_KEYS = Object.keys(GUEST_MESSAGE_PLACEHOLDERS) as Placeholder[]
export type PlaceholderValues = Partial<Record<Placeholder, string | null>>

const PLACEHOLDER = /\{([a-z_]+)\}/g

export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '')
}

export function unknownPlaceholders(text: string): string[] {
  const known = new Set<string>(PLACEHOLDER_KEYS)
  return [...new Set(placeholdersIn(text).filter((name) => !known.has(name)))]
}

// Fills the placeholders; a line naming one with no value is left out, and blank lines left
// doubled by that are closed up.
export function renderTemplate(text: string, values: PlaceholderValues): string {
  const lines = text.split('\n').flatMap((line) => {
    let missing = false
    const filled = line.replace(PLACEHOLDER, (_, name: string) => {
      const value = values[name as Placeholder]
      if (value === undefined || value === null || value === '') missing = true
      return value ?? ''
    })
    return missing ? [] : [filled]
  })
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// The GSM 7-bit alphabet (one SMS holds 160 of these); anything else makes a Unicode SMS (70).
const GSM =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXTENDED = '^{}\\[~]|€'

export function smsParts(text: string): { characters: number; parts: number; unicode: boolean } {
  let units = 0
  let unicode = false
  for (const ch of text) {
    if (GSM.includes(ch)) units += 1
    else if (GSM_EXTENDED.includes(ch)) units += 2
    else unicode = true
  }
  const characters = unicode ? [...text].length : units
  const [single, multi] = unicode ? [70, 67] : [160, 153]
  const parts = characters === 0 ? 0 : characters <= single ? 1 : Math.ceil(characters / multi)
  return { characters, parts, unicode }
}

// What the templates page previews with, and what "Send me a test" fills in.
export const SAMPLE_VALUES: Record<Placeholder, string> = {
  guest_first_name: 'Ada',
  hotel_name: 'Kora Victoria Island',
  arrival_date: '25 Nov 2026',
  departure_date: '28 Nov 2026',
  nights: '3 nights',
  room_type: 'Deluxe King',
  reservation_number: 'VI-2611-0482',
  total: '₦484,000',
  amount_paid: '₦150,000',
  balance: '₦334,000',
  manage_link: 'https://vento.ng/book/manage/7QX2abcdEFGH1234',
  hotel_address: '14 Adeola Odeku St, Victoria Island, Lagos',
  hotel_phone: '+234 801 234 5678',
  check_in_time: '14:00',
  review_link: 'https://g.page/r/kora-victoria-island/review',
  pay_amount: '₦145,200',
  transfer_account: 'Zenith Bank · 0123454471 · Kora Hospitality Ltd',
  pay_by: '16:30, Thu 26 Nov',
  held_until: '18:00, Wed 25 Nov',
}

// The wording approved in Meta for each kind (WhatsApp templates can't be edited here): the
// placeholders become the template's body parameters {{1}}, {{2}}… in this order.
export const WHATSAPP_TEMPLATES: Record<GuestMessageKind, { name: string; text: string }> = {
  confirmation: {
    name: 'vento_booking_confirmation',
    text: '{hotel_name}: Hello {guest_first_name}, your booking is confirmed. {room_type}, {arrival_date} to {departure_date}, {total} incl. taxes. Confirmation {reservation_number}.',
  },
  pre_arrival: {
    name: 'vento_pre_arrival',
    text: '{hotel_name}: Hello {guest_first_name}, we look forward to welcoming you on {arrival_date}. Check-in is from {check_in_time} at {hotel_address}. Questions? Call or WhatsApp us on {hotel_phone}.',
  },
  review_request: {
    name: 'vento_review_request',
    text: "{hotel_name}: Thank you for staying with us, {guest_first_name}. We'd love to hear how we did: {review_link}",
  },
  transfer_instructions: {
    name: 'vento_transfer_instructions',
    text: '{hotel_name}: Hello {guest_first_name}, to keep booking {reservation_number}, transfer {pay_amount} by {pay_by} to {transfer_account}. Use {reservation_number} as your transfer description.',
  },
  transfer_released: {
    name: 'vento_booking_released',
    text: "{hotel_name}: Hello {guest_first_name}, booking {reservation_number} was released because we didn't receive your transfer in time. Its rooms are back on sale. Questions? Call {hotel_phone}.",
  },
  arrival_check: {
    name: 'vento_arrival_check',
    text: '{hotel_name}: Hello {guest_first_name}, we look forward to seeing you today. Your room is held until {held_until}. Arriving later, or plans changed? Tell us here: {manage_link}',
  },
  room_released: {
    name: 'vento_room_released',
    text: '{hotel_name}: Hello {guest_first_name}, we held your room for booking {reservation_number} until {held_until} and it is now back on sale. There is nothing to pay. Still coming? Call {hotel_phone}.',
  },
}

export type TemplateTexts = { emailSubject: string; emailText: string; smsText: string }

// Written to the ux-writing guide, in Kora's voice: who it's from first, one purpose, the dates and
// amount up top, a clear next step.
export const DEFAULT_TEMPLATES: Record<GuestMessageKind, TemplateTexts> = {
  confirmation: {
    emailSubject: '{hotel_name}: your booking {reservation_number} is confirmed',
    emailText: [
      'Hello {guest_first_name},',
      '',
      'Your booking at {hotel_name} is confirmed.',
      '',
      '{room_type}, {arrival_date} to {departure_date} · {nights}',
      'Total {total} incl. taxes',
      'Paid {amount_paid} · balance {balance}',
      'Confirmation {reservation_number}',
      '',
      'Check-in is from {check_in_time}.',
      'Your room is held until {held_until}.',
      '{hotel_address}',
      'Manage your booking: {manage_link}',
      'Questions? Call or WhatsApp us on {hotel_phone}.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText: [
      '{hotel_name}: Hello {guest_first_name}, your booking is confirmed. {room_type}, {arrival_date} · {nights}, {total} incl. taxes. Confirmation {reservation_number}.',
      'Your room is held until {held_until}.',
      '{manage_link}',
    ].join('\n'),
  },
  pre_arrival: {
    emailSubject: '{hotel_name}: see you on {arrival_date}',
    emailText: [
      'Hello {guest_first_name},',
      '',
      'We look forward to welcoming you on {arrival_date}.',
      '',
      '{room_type}, {arrival_date} to {departure_date} · {nights}',
      'Total {total} incl. taxes',
      'Paid {amount_paid} · balance {balance}',
      'Confirmation {reservation_number}',
      '',
      'Check-in is from {check_in_time}.',
      '{hotel_address}',
      'Manage your booking: {manage_link}',
      'Questions? Call or WhatsApp us on {hotel_phone}.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText: [
      '{hotel_name}: Hello {guest_first_name}, see you on {arrival_date}. Check-in is from {check_in_time}.',
      '{hotel_address}',
      'Questions? Call {hotel_phone}',
    ].join('\n'),
  },
  review_request: {
    emailSubject: '{hotel_name}: how was your stay?',
    emailText: [
      'Hello {guest_first_name},',
      '',
      "Thank you for staying with us. We'd love to hear how we did: {review_link}",
      '',
      'It takes a minute and helps other guests choose.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText:
      "{hotel_name}: Thank you for staying with us, {guest_first_name}. We'd love to hear how we did: {review_link} Reply STOP to stop these.",
  },
  transfer_instructions: {
    emailSubject: '{hotel_name}: pay {pay_amount} by transfer to keep booking {reservation_number}',
    emailText: [
      'Hello {guest_first_name},',
      '',
      "We're holding your booking at {hotel_name} until {pay_by}. It's confirmed once we receive your transfer.",
      '',
      'Transfer {pay_amount} to:',
      '{transfer_account}',
      'Use {reservation_number} as your transfer description.',
      '',
      '{room_type}, {arrival_date} to {departure_date} · {nights}',
      'Total {total} incl. taxes',
      '',
      "Paid already? Tell us on your booking page and we'll check: {manage_link}",
      'Questions? Call or WhatsApp us on {hotel_phone}.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText: [
      '{hotel_name}: Hello {guest_first_name}, to keep booking {reservation_number} transfer {pay_amount} by {pay_by} to {transfer_account}. Use {reservation_number} as the description.',
      '{manage_link}',
    ].join('\n'),
  },
  transfer_released: {
    emailSubject: '{hotel_name}: booking {reservation_number} was released',
    emailText: [
      'Hello {guest_first_name},',
      '',
      "Your booking {reservation_number} at {hotel_name} was released because we didn't receive your transfer in time. Its rooms are back on sale.",
      '',
      'If you have already paid, call or WhatsApp us on {hotel_phone} and we will sort it out.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText:
      "{hotel_name}: Booking {reservation_number} was released because we didn't receive your transfer in time. Paid already? Call {hotel_phone}.",
  },
  arrival_check: {
    emailSubject: '{hotel_name}: still coming today?',
    emailText: [
      'Hello {guest_first_name},',
      '',
      'We look forward to seeing you today. Your room is held until {held_until}.',
      '',
      '{room_type}, {arrival_date} to {departure_date} · {nights}',
      'Confirmation {reservation_number}',
      '',
      'Arriving later, or plans changed? Tell us here: {manage_link}',
      '{hotel_address}',
      'Questions? Call or WhatsApp us on {hotel_phone}.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText: [
      '{hotel_name}: Hello {guest_first_name}, your room is held until {held_until}. Arriving later, or plans changed? Tell us here:',
      '{manage_link}',
    ].join('\n'),
  },
  room_released: {
    emailSubject: '{hotel_name}: your room was released',
    emailText: [
      'Hello {guest_first_name},',
      '',
      'We held your room for booking {reservation_number} until {held_until}, and it is now back on sale. There is nothing to pay.',
      '',
      'Still coming? Call or WhatsApp us on {hotel_phone} and we will find you a room if we have one.',
      '',
      '{hotel_name}',
    ].join('\n'),
    smsText:
      '{hotel_name}: We held your room ({reservation_number}) until {held_until} and it is now back on sale. Nothing to pay. Still coming? Call {hotel_phone}.',
  },
}

// Added under every review request email, never editable (NDPA: an easy way out).
export const REVIEW_OPT_OUT_LINE = "Don't send me review requests:"

export const EMAIL_SUBJECT_MAX = 150
export const EMAIL_TEXT_MAX = 3000
export const SMS_TEXT_MAX = 800

function noUnknown(text: string, ctx: z.RefinementCtx, path: string) {
  const unknown = unknownPlaceholders(text)
  if (unknown.length > 0) {
    ctx.addIssue({
      code: 'custom',
      path: [path],
      message: `{${unknown[0]}} isn't a placeholder we know. Use the chips below the text.`,
    })
  }
}

const textField = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `Write the ${label}`)
    .max(max, `Use ${max.toLocaleString('en-NG')} characters or fewer`)

export const saveGuestMessageTemplateSchema = z
  .object({
    propertyId: idSchema,
    kind: z.enum(GUEST_MESSAGE_KINDS),
    on: z.boolean(),
    emailSubject: textField(EMAIL_SUBJECT_MAX, 'subject'),
    emailText: textField(EMAIL_TEXT_MAX, 'email'),
    smsText: textField(SMS_TEXT_MAX, 'SMS'),
  })
  .superRefine((value, ctx) => {
    noUnknown(value.emailSubject, ctx, 'emailSubject')
    noUnknown(value.emailText, ctx, 'emailText')
    noUnknown(value.smsText, ctx, 'smsText')
  })
export type SaveGuestMessageTemplateInput = z.input<typeof saveGuestMessageTemplateSchema>

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? undefined : value))

export const SMS_SENDER_ID = /^[A-Za-z0-9 ]{3,11}$/
export const DEFAULT_SMS_SENDER = 'Vento'

// Personal mailboxes: a hotel can't verify these in ZeptoMail, so every email from them would fail.
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'ymail.com',
  'rocketmail.com',
  'outlook.com',
  'hotmail.com',
  'hotmail.co.uk',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'yandex.com',
])
export const emailDomain = (address: string) => address.trim().toLowerCase().split('@')[1] ?? ''
export const isFreeMail = (address: string) => FREE_MAIL.has(emailDomain(address))
export const FREE_MAIL_MESSAGE =
  "Use an address on the hotel's own domain. Personal mail domains can't send for a hotel."

// Domains ZeptoMail has verified, as the Vento team lists them (EMAIL_VERIFIED_DOMAINS):
// comma-separated, any capitals.
export const parseDomains = (text: string | undefined): ReadonlySet<string> =>
  new Set(
    (text ?? '')
      .split(',')
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean),
  )

// The SMS sender ID isn't here: the Vento team sets it once Termii has registered it
// (`pnpm features sms-sender`); the page shows it.
export const saveGuestMessageChannelsSchema = z.object({
  propertyId: idSchema,
  replyTo: emailField.optional(),
  reviewLink: optionalText(500)
    .pipe(
      z.url({ protocol: /^https$/, message: 'Paste the full link, starting https://' }).optional(),
    )
    // The service parses again what oRPC already parsed: a blank field is undefined by then.
    .optional(),
  // Blank number id: WhatsApp off. A blank token keeps the one saved.
  whatsappPhoneNumberId: optionalText(30)
    .pipe(
      z
        .string()
        .regex(/^\d{5,30}$/, 'Digits only, from WhatsApp Manager')
        .optional(),
    )
    .optional(),
  whatsappBusinessAccountId: optionalText(30)
    .pipe(
      z
        .string()
        .regex(/^\d{5,30}$/, 'Digits only, from WhatsApp Manager')
        .optional(),
    )
    .optional(),
  whatsappToken: optionalText(1000).optional(),
  // Stage 4 brick 6: the guest inbox's follow-up template as named in WhatsApp Manager, and its
  // language code. Blank keeps the default (vento_follow_up, en).
  whatsappFollowUpTemplate: optionalText(512)
    .pipe(
      z
        .string()
        .regex(/^[a-z0-9_]+$/, 'Lower-case letters, digits and _ only, as in WhatsApp Manager')
        .optional(),
    )
    .optional(),
  whatsappFollowUpLanguage: optionalText(10)
    .pipe(
      z
        .string()
        .regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'A language code such as en or en_GB')
        .optional(),
    )
    .optional(),
})
// Stage 4 brick 7: the hotel's Instagram professional account for the guest inbox. A blank account
// id turns Instagram off; a blank token keeps the one saved.
export const saveInstagramSchema = z.object({
  propertyId: idSchema,
  instagramAccountId: optionalText(30)
    .pipe(
      z
        .string()
        .regex(/^\d{5,30}$/, 'Digits only: the account id from Meta’s Instagram settings')
        .optional(),
    )
    .optional(),
  instagramToken: optionalText(1000).optional(),
})
export type SaveInstagramInput =
  | z.input<typeof saveInstagramSchema>
  | z.output<typeof saveInstagramSchema>

export type SaveGuestMessageChannelsInput =
  | z.input<typeof saveGuestMessageChannelsSchema>
  | z.output<typeof saveGuestMessageChannelsSchema>

export const guestMessagesHotelSchema = z.object({ propertyId: idSchema })

// Send me a test goes only to the signed-in person's own email on file: never to an address typed
// in (it could message anyone in the hotel's name). At most TEST_SENDS_PER_HOUR per person per hotel.
export const TEST_SENDS_PER_HOUR = 5
export const sendTestMessageSchema = z.object({
  propertyId: idSchema,
  kind: z.enum(GUEST_MESSAGE_KINDS),
})
export type SendTestMessageInput =
  | z.input<typeof sendTestMessageSchema>
  | z.output<typeof sendTestMessageSchema>

export const guestMessageTemplateViewSchema = z.object({
  kind: z.enum(GUEST_MESSAGE_KINDS),
  on: z.boolean(),
  emailSubject: z.string(),
  emailText: z.string(),
  smsText: z.string(),
  whatsapp: z.object({
    name: z.string(),
    text: z.string(),
    status: z.enum(WHATSAPP_TEMPLATE_STATUSES),
  }),
})
export type GuestMessageTemplateView = z.infer<typeof guestMessageTemplateViewSchema>

export const guestMessageSettingsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  templates: z.array(guestMessageTemplateViewSchema),
  channels: z.object({
    emailFrom: z.string(),
    replyTo: z.string().nullable(),
    smsSenderId: z.string(),
    reviewLink: z.string().nullable(),
    whatsapp: z.object({
      status: z.enum(WHATSAPP_CONNECTION_STATUSES),
      demo: z.boolean(),
      phoneNumberId: z.string().nullable(),
      businessAccountId: z.string().nullable(),
      // "••••3f9a": never the token.
      tokenHint: z.string().nullable(),
      displayPhone: z.string().nullable(),
      checkedAt: z.string().nullable(),
      problem: z.string().nullable(),
      // The guest inbox's follow-up template (Stage 4 brick 6) and its status in Meta.
      followUp: z.object({
        name: z.string(),
        language: z.string(),
        status: z.enum(WHATSAPP_TEMPLATE_STATUSES),
      }),
    }),
    // Stage 4 brick 7: Instagram DMs in the guest inbox.
    instagram: z.object({
      status: z.enum(WHATSAPP_CONNECTION_STATUSES),
      demo: z.boolean(),
      accountId: z.string().nullable(),
      // "••••3f9a": never the token.
      tokenHint: z.string().nullable(),
      // "korahotels_vi", from Meta's profile call (shown with an @).
      username: z.string().nullable(),
      checkedAt: z.string().nullable(),
      problem: z.string().nullable(),
    }),
  }),
  // What isn't set up yet, in words ("WhatsApp isn't connected: messages go by SMS and email.").
  missing: z.array(z.string()),
  // Demo WhatsApp is offered on local servers only.
  demoAllowed: z.boolean(),
})
export type GuestMessageSettings = z.infer<typeof guestMessageSettingsSchema>

export const guestMessageLogInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  kind: z.enum(GUEST_MESSAGE_KINDS).optional(),
  channel: z.enum(GUEST_MESSAGE_CHANNELS).optional(),
  status: z.enum(GUEST_MESSAGE_STATUSES).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  search: z.string().trim().max(60).optional(),
  // The reservation detail's activity: that booking's messages only.
  reservationId: idSchema.optional(),
})
export type GuestMessageLogInput = z.input<typeof guestMessageLogInputSchema>

export const guestMessageRowSchema = z.object({
  id: idSchema,
  at: z.string(),
  reservationId: idSchema,
  reservationNumber: z.string(),
  guestName: z.string(),
  // Masked: "+234 803 ••• 4567", "a•••@gmail.com"; null once past the 12 months.
  recipient: z.string().nullable(),
  kind: z.enum(GUEST_MESSAGE_KINDS),
  channel: z.enum(GUEST_MESSAGE_CHANNELS).nullable(),
  status: z.enum(GUEST_MESSAGE_STATUSES),
  reason: z.string().nullable(),
  canResend: z.boolean(),
})
export type GuestMessageRow = z.infer<typeof guestMessageRowSchema>

export const guestMessageLogSchema = pageSchema(guestMessageRowSchema).extend({
  timeZone: z.string(),
})
export type GuestMessageLog = z.infer<typeof guestMessageLogSchema>

export const resendGuestMessageSchema = z.object({ propertyId: idSchema, id: idSchema })

export function guestMessageTone(
  status: GuestMessageStatus,
): 'emerald' | 'rose' | 'amber' | 'slate' | 'blue' {
  if (status === 'delivered' || status === 'read') return 'emerald'
  if (status === 'failed') return 'rose'
  if (status === 'queued') return 'amber'
  if (status === 'sent') return 'blue'
  return 'slate'
}

export const sendTestResultSchema = z.object({
  sent: z.array(z.enum(GUEST_MESSAGE_CHANNELS)),
  // A channel that didn't send, in words ("SMS: Number not reachable").
  problems: z.array(z.string()),
})
export type SendTestResult = z.infer<typeof sendTestResultSchema>
