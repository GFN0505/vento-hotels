// Pay by transfer (spec: docs/specs/stage-6-pay-by-transfer.md, decision 0055): a booking held
// "Awaiting transfer" until someone with Take payment sees the money in the hotel's bank account and
// confirms it, or released when its hold time passes. The hold is its own record beside the
// reservation, so the booking site uses it today and a booking made from a chat can use it later.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { normalizePhone } from './guests.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatNaira, formatRateDate } from './rates.ts'

export const TRANSFER_HOLD_STATUSES = ['awaiting', 'confirmed', 'released', 'ended'] as const
export type TransferHoldStatus = (typeof TRANSFER_HOLD_STATUSES)[number]
export const TRANSFER_HOLD_STATUS_LABELS: Record<TransferHoldStatus, string> = {
  awaiting: 'Awaiting transfer',
  confirmed: 'Transfer confirmed',
  released: 'Released · transfer not received',
  // The booking was cancelled, checked in, or paid another way while it was held.
  ended: 'Ended',
}

// Where the hold came from: the booking site today; a booking made from a chat later.
export const TRANSFER_HOLD_SOURCES = ['booking_site', 'chat'] as const
export type TransferHoldSource = (typeof TRANSFER_HOLD_SOURCES)[number]

// Configuration: the hold times a hotel can pick (minutes), its default, how long "I've paid" keeps
// a booking past its time so the desk can check the bank, and how often a guest can press it.
export const TRANSFER_HOLD_RULES = {
  holdChoices: [60, 120, 240, 360, 720, 1440],
  defaultHoldMinutes: 120,
  saidPaidGraceMinutes: 60,
  saidPaidGapSeconds: 120,
  saidPaidPerHour: 5,
} as const

export const TRANSFER_RELEASE_REASON = 'Transfer not received in time'
export const TRANSFER_SEEN_WORDS = "Confirm payment — I've seen this in the bank account"
export const TRANSFER_NEVER_SCREENSHOT =
  'Check the bank account or app. A screenshot or a forwarded alert is not proof.'

export function holdLengthWords(minutes: number): string {
  if (minutes % 60 !== 0) return `${minutes} minutes`
  const hours = minutes / 60
  return hours === 1 ? '1 hour' : `${hours} hours`
}

export const transferHelp = (minutes: number) =>
  `Unpaid transfer bookings are released after ${holdLengthWords(minutes)}.`

// The account a guest transfers to, shown in full: it's the hotel's own, printed on its invoices.
export const transferAccountSchema = z.object({
  bankName: z.string(),
  accountNumber: z.string(),
  accountName: z.string(),
})
export type TransferAccount = z.infer<typeof transferAccountSchema>

export const transferAccountLine = (account: TransferAccount) =>
  `${account.bankName} · ${account.accountNumber} · ${account.accountName}`

// The guest's prefilled WhatsApp message to the hotel: who, which booking and how much, so the desk
// can find it; the receipt is attached by the guest. wa.me needs the number's digits only.
export function whatsAppPaidLink(
  hotelWhatsApp: string | null,
  booking: {
    number: string
    guestName: string
    arrival: string
    departure: string
    amount: string
  },
): string | null {
  const e164 = hotelWhatsApp ? normalizePhone(hotelWhatsApp) : null
  if (!e164) return null
  const text = [
    `Hello, I've paid by transfer for booking ${booking.number}.`,
    `Name: ${booking.guestName}`,
    `Dates: ${formatRateDate(booking.arrival)} to ${formatRateDate(booking.departure)}`,
    `Amount: ${formatNaira(booking.amount)}`,
    'My receipt is attached.',
  ].join('\n')
  return `https://wa.me/${e164.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

// --- The guest's view (booking site done page and Manage booking) -------------------------------

export const siteTransferSchema = z.object({
  status: z.enum(TRANSFER_HOLD_STATUSES),
  kind: z.enum(['deposit', 'full']),
  amount: z.string(),
  amountText: z.string(),
  // What is left to pay at the hotel after this transfer.
  laterText: z.string(),
  account: transferAccountSchema,
  // The transfer's description: the booking number.
  reference: z.string(),
  holdUntil: z.iso.datetime(),
  // "16:30" or "16:30, Thu 3 Dec" when it isn't today at the hotel.
  holdUntilText: z.string(),
  saidPaidAt: z.iso.datetime().nullable(),
  // The hotel's WhatsApp with the message filled in, or null when the hotel has no WhatsApp.
  whatsAppUrl: z.string().nullable(),
  // Cancelled before the hotel confirmed the money (B10): what it keeps and sends back of a transfer
  // already on its way, by the terms the guest booked on. Null keptText: all of it goes back.
  ifSent: z.object({
    kept: z.string(),
    keptText: z.string().nullable(),
    backText: z.string().nullable(),
  }),
  // Book again after a release: the hotel's site, or null when it's off.
  bookAgain: z.string().nullable(),
})
export type SiteTransfer = z.infer<typeof siteTransferSchema>

// --- Settings -------------------------------------------------------------------------------------

export const transferSettingsSchema = z.object({
  on: z.boolean(),
  // The account guests are shown: null means the hotel's guest transfer account.
  accountId: idSchema.nullable(),
  holdMinutes: z.number().int(),
  // The company's naira accounts the GM can pick from.
  accounts: z.array(z.object({ id: idSchema, label: z.string(), guestTransfer: z.boolean() })),
  // What guests see now ("Zenith Bank · 0123454471 · Kora Hospitality Ltd"), or null with none.
  shown: z.string().nullable(),
  // Null when transfers can be turned on; else why not.
  blocked: z.string().nullable(),
})
export type TransferSettings = z.infer<typeof transferSettingsSchema>

export const transferSettingsInput = {
  transferOn: z.boolean().default(false),
  transferAccountId: idSchema.nullable().optional(),
  transferHoldMinutes: z.coerce
    .number()
    .int()
    .refine(
      (v) => (TRANSFER_HOLD_RULES.holdChoices as readonly number[]).includes(v),
      'Pick a hold time from the list',
    )
    .default(TRANSFER_HOLD_RULES.defaultHoldMinutes),
}

// --- Front desk › Transfers to confirm -------------------------------------------------------------

export const transfersInputSchema = pageQuerySchema.extend({ propertyId: idSchema })
export type TransfersInput = z.input<typeof transfersInputSchema>

export const heldTransferSchema = z.object({
  holdId: idSchema,
  reservationId: idSchema,
  // Folio A's stay, for the reservation link.
  stayId: idSchema,
  number: z.string(),
  guestName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  nights: z.number().int(),
  kind: z.enum(['deposit', 'full']),
  amount: z.string(),
  account: z.string(),
  source: z.enum(TRANSFER_HOLD_SOURCES),
  holdUntil: z.iso.datetime(),
  // The guest pressed "I've paid" (first time).
  saidPaidAt: z.iso.datetime().nullable(),
})
export type HeldTransfer = z.infer<typeof heldTransferSchema>

export const transfersSchema = pageSchema(heldTransferSchema).extend({
  timeZone: z.string(),
  // Whether this person can confirm (Take payment at this hotel).
  canConfirm: z.boolean(),
})
export type Transfers = z.infer<typeof transfersSchema>

export const transferCountSchema = z.object({
  awaiting: z.number().int(),
  saidPaid: z.number().int(),
})
export type TransferCount = z.infer<typeof transferCountSchema>

export const confirmTransferInputSchema = z.object({
  holdId: idSchema,
  idempotencyKey: z.uuidv7(),
  // The session reference from the bank's alert or statement: unique per method in the group, so one
  // credit can't confirm two bookings.
  reference: z.string().trim().min(1, "Enter the transfer's session reference.").max(60),
  senderName: z.string().trim().max(80).optional(),
  // The person ticks that they saw the money in the account itself.
  seenInBank: z.literal(true, { error: 'Tick that you saw the money in the bank account' }),
})
export type ConfirmTransferInput = z.input<typeof confirmTransferInputSchema>

export const confirmedTransferSchema = z.object({
  holdId: idSchema,
  reservationId: idSchema,
  number: z.string(),
  paymentId: idSchema,
  amount: z.string(),
})
export type ConfirmedTransfer = z.infer<typeof confirmedTransferSchema>

// `data.code` on errors from transfers.confirm, so the web app can react.
export const TRANSFER_ERROR_CODES = [
  'TRANSFER_RELEASED',
  'TRANSFER_CONFIRMED',
  'TRANSFER_ENDED',
] as const
