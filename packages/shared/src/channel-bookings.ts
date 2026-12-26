// Channel manager: OTA reservations come in (Stage 4 brick 5, spec:
// docs/specs/stage-4-ota-bookings.md). Each booking revision the provider sends (new, modified,
// cancelled) is stored raw first (card data dropped), then worked into a reservation by the desk's
// own booking, modify and cancel services. Channels › Incoming lists them with their result.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const CHANNEL_EVENT_KINDS = ['new', 'modified', 'cancelled'] as const
export type ChannelEventKind = (typeof CHANNEL_EVENT_KINDS)[number]
export const CHANNEL_EVENT_KIND_LABELS: Record<ChannelEventKind, string> = {
  new: 'New',
  modified: 'Modified',
  cancelled: 'Cancelled',
}

// pending: stored, not worked yet; waiting: a change or cancellation that came before its booking
// (worked when the booking arrives, else "Needs a look" after an hour).
export const CHANNEL_EVENT_RESULTS = [
  'pending',
  'waiting',
  'taken',
  'overbooked',
  'ignored_older',
  'ignored_unknown',
  'needs_look',
] as const
export type ChannelEventResult = (typeof CHANNEL_EVENT_RESULTS)[number]
export const CHANNEL_EVENT_RESULT_LABELS: Record<ChannelEventResult, string> = {
  pending: 'Working on it',
  waiting: 'Waiting for its booking',
  taken: 'Taken',
  overbooked: 'Overbooked',
  ignored_older: 'Ignored as older',
  ignored_unknown: 'Ignored · not in Vento',
  needs_look: 'Needs a look',
}

export function channelEventTone(
  result: ChannelEventResult,
): 'emerald' | 'amber' | 'rose' | 'slate' {
  if (result === 'taken') return 'emerald'
  if (result === 'overbooked' || result === 'needs_look') return 'rose'
  if (result === 'pending' || result === 'waiting') return 'amber'
  return 'slate'
}

// How the stay is paid, as the channel says: the OTA collected it, or the guest pays at the hotel.
export const CHANNEL_PAID_BY = ['ota', 'hotel'] as const
export type ChannelPaidBy = (typeof CHANNEL_PAID_BY)[number]
export const CHANNEL_PAID_BY_LABELS: Record<ChannelPaidBy, string> = {
  ota: 'Paid by OTA',
  hotel: 'Pay at hotel',
}

// A modification waits this long for its booking before it needs a look. Under Channex's 30 minutes,
// after which it emails the hotel about a revision nobody acknowledged.
export const CHANNEL_WAIT_MINUTES = 20
// channels.ingest's own retries when our side failed (not the payload): 1, 5 and 15 minutes.
export const CHANNEL_INGEST_RETRY_MINUTES = [1, 5, 15] as const

export const channelIncomingInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  result: z.enum(CHANNEL_EVENT_RESULTS).optional(),
})
export type ChannelIncomingInput = z.input<typeof channelIncomingInputSchema>

export const channelEventRowSchema = z.object({
  id: idSchema,
  receivedAt: z.string(),
  channelName: z.string().nullable(),
  reference: z.string().nullable(),
  kind: z.enum(CHANNEL_EVENT_KINDS).nullable(),
  result: z.enum(CHANNEL_EVENT_RESULTS),
  // Why it needs a look, in words a GM can act on ("Room type not mapped: Channex 4f1e…").
  message: z.string().nullable(),
  attempts: z.number().int(),
  reservation: z.object({ id: idSchema, number: z.string() }).nullable(),
  guestName: z.string().nullable(),
  arrival: calendarDateSchema.nullable(),
  departure: calendarDateSchema.nullable(),
  // Try again: needs a look, and the reader has rates.edit.
  canRetry: z.boolean(),
  retriedByName: z.string().nullable(),
})
export type ChannelEventRow = z.infer<typeof channelEventRowSchema>

export const channelIncomingSchema = pageSchema(channelEventRowSchema).extend({
  timeZone: z.string(),
})
export type ChannelIncoming = z.infer<typeof channelIncomingSchema>

export const channelEventRetrySchema = z.object({ propertyId: idSchema, eventId: idSchema })

// "Send a demo booking" (Demo channels on local and test servers only): a new booking, a change or
// cancellation of the last demo booking, or a booking for a room type with nothing left.
export const DEMO_BOOKING_KINDS = ['new', 'modify', 'cancel', 'overbooked'] as const
export type DemoBookingKind = (typeof DEMO_BOOKING_KINDS)[number]
export const DEMO_BOOKING_LABELS: Record<DemoBookingKind, string> = {
  new: 'New booking',
  modify: 'Change the last one',
  cancel: 'Cancel the last one',
  overbooked: 'A room you no longer have',
}
export const demoBookingInputSchema = z.object({
  propertyId: idSchema,
  kind: z.enum(DEMO_BOOKING_KINDS),
})
export type DemoBookingInput = z.input<typeof demoBookingInputSchema>
export const demoBookingResultSchema = z.object({ eventId: idSchema, reference: z.string() })

// What a reservation shows of its channel: the booking site's name for it, its reference there,
// how it is paid and whether the OTA sold a room the hotel didn't have.
export const reservationChannelSchema = z.object({
  name: z.string(),
  reference: z.string(),
  paidBy: z.enum(CHANNEL_PAID_BY).nullable(),
  overbooked: z.boolean(),
})
export type ReservationChannel = z.infer<typeof reservationChannelSchema>
