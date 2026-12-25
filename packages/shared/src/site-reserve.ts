// How a guest reserves on the booking site (decision 0056, spec: docs/specs/stage-6-booking-rules.md):
// Reserve free (nothing to pay; the room is held until the hotel's cut-off on the arrival day) or
// Guarantee my room (the deposit now; held all night; a full refund until N hours before check-in,
// then the deposit is kept). The hotel can require the guarantee on busy dates.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { formatNaira } from './rates.ts'

// Configuration: the choices a hotel has, and the defaults the owner agreed (18:00 and 48 hours).
export const SITE_RESERVE_RULES = {
  releaseChoices: ['15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'],
  defaultReleaseAt: '18:00',
  freeHoursChoices: [24, 48, 72, 168],
  defaultFreeHours: 48,
  // Booked on the arrival day close to (or after) the cut-off: held at least this long.
  minHoldMinutes: 120,
  // "I'm still coming" at 21:00 holds the room this long past it; the latest time a guest can say.
  lateGraceMinutes: 60,
  lastLateHour: 23,
  maxGuaranteeDates: 12,
} as const

export const SITE_RESERVE_CHOICES = ['free', 'guarantee'] as const
export type SiteReserveChoice = (typeof SITE_RESERVE_CHOICES)[number]

export const freeHoursWords = (hours: number) =>
  hours === 168 ? '7 days' : hours === 72 ? '3 days' : `${hours} hours`

// --- Settings -------------------------------------------------------------------------------------

export const guaranteeDatesSchema = z
  .object({ from: calendarDateSchema, to: calendarDateSchema })
  .refine((range) => range.from <= range.to, {
    message: 'The last night must be on or after the first',
    path: ['to'],
  })
export type GuaranteeDates = z.infer<typeof guaranteeDatesSchema>

export const reserveSettingsSchema = z.object({
  freeReserve: z.boolean(),
  releaseAt: z.string(),
  guaranteeFreeHours: z.number().int(),
  // Nights (first to last) that can't be reserved free.
  guaranteeDates: z.array(guaranteeDatesSchema),
})
export type ReserveSettings = z.infer<typeof reserveSettingsSchema>

export const reserveSettingsInput = {
  freeReserve: z.boolean().default(true),
  releaseAt: z
    .string()
    .refine(
      (v) => (SITE_RESERVE_RULES.releaseChoices as readonly string[]).includes(v),
      'Pick a time from the list',
    )
    .default(SITE_RESERVE_RULES.defaultReleaseAt),
  guaranteeFreeHours: z.coerce
    .number()
    .int()
    .refine(
      (v) => (SITE_RESERVE_RULES.freeHoursChoices as readonly number[]).includes(v),
      'Pick a time from the list',
    )
    .default(SITE_RESERVE_RULES.defaultFreeHours),
  guaranteeDates: z
    .array(guaranteeDatesSchema)
    .max(SITE_RESERVE_RULES.maxGuaranteeDates, 'Use 12 date ranges or fewer')
    .default([]),
}

// The first range holding a night of the stay (the departure day isn't a night).
export function guaranteeNeededFor(
  ranges: readonly GuaranteeDates[],
  stay: { arrival: string; departure: string },
): GuaranteeDates | null {
  return ranges.find((r) => r.from < stay.departure && r.to >= stay.arrival) ?? null
}

// --- The guest's view -----------------------------------------------------------------------------

// What a search can choose between, in the guest's words. At least one is there.
export const siteReserveSchema = z.object({
  free: z.object({ heldUntilText: z.string(), words: z.string() }).nullable(),
  guarantee: z
    .object({
      words: z.string(),
      // Until when it's refunded in full ("14:00, Sun 13 Dec"); null when arrival is too close.
      refundUntilText: z.string().nullable(),
      // Why Reserve free isn't offered, or null when it is (or the hotel never offers it).
      requiredText: z.string().nullable(),
    })
    .nullable(),
})
export type SiteReserve = z.infer<typeof siteReserveSchema>

export const SITE_HOLD_STATUSES = ['holding', 'kept', 'released', 'ended'] as const
export type SiteHoldStatus = (typeof SITE_HOLD_STATUSES)[number]

// A room reserved free, on Manage booking.
export const siteFreeHoldSchema = z.object({
  status: z.enum(SITE_HOLD_STATUSES),
  // "18:00, Thu 3 Dec", or "18:00 today".
  untilText: z.string(),
  // On the arrival day while it's held: the times the guest can say they'll arrive ("20:00").
  lateChoices: z.array(z.string()),
  bookAgain: z.string().nullable(),
})
export type SiteFreeHold = z.infer<typeof siteFreeHoldSchema>

// Money going back to the guest after a cancellation or a no-show.
export const siteRefundSchema = z.object({
  status: z.enum(['due', 'sent']),
  amountText: z.string(),
  // The hotel's WhatsApp, asking for the account to refund; null once sent or with no WhatsApp.
  whatsAppUrl: z.string().nullable(),
})
export type SiteRefund = z.infer<typeof siteRefundSchema>

// The charge the page showed before the guest pressed Cancel (left out: free).
export const siteCancelInputSchema = z.object({
  // What the hotel keeps of a transfer not confirmed yet, as the guest just read (B10).
  keeps: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/)
    .optional(),
  charge: z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/)
    .optional(),
})

export const siteComingInputSchema = z.object({
  time: z.string().regex(/^([01]\d|2[0-3]):00$/, 'Pick a time from the list'),
})

export const FREE_RELEASE_REASON = 'Guest not arrived by the cut-off time'

export const refundRequestText = (number: string, amount: string) =>
  [
    `Hello, booking ${number} was cancelled. Please refund ${formatNaira(amount)} to:`,
    'Bank: ',
    'Account number: ',
    'Account name: ',
  ].join('\n')
