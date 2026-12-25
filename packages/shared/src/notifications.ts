// Notifications (spec: docs/specs/stage-2-notifications.md): alerts other than approvals, in the
// bell and on #29. Every kind is registered here: what it carries (its subject), who gets it and
// whether it needs action. Fixed in code, no settings (plan row 6). Adding a kind is: the value
// below, its subject, one `notify()` call where the event happens, one copy entry in the web app.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import type { MemberRole } from './roles.ts'

export const NOTIFICATION_KINDS = [
  'night_audit_finished',
  'night_audit_stopped',
  // Brick 4 (inspections) sends it when a supervisor sends a room back.
  'room_sent_back',
  // Brick 7 (work orders): a fault reported, to the people who work the maintenance board.
  'work_order_reported',
  // Brick 8 (room checks): a difference found on a check, and a floor's check not done in time.
  'room_discrepancy_found',
  'room_check_late',
  // Brick 9 (quick turns and notes): the owner (or anyone) asked the hotel's GM about an exception.
  'exception_asked',
  // Stage 4 brick 1 (booking site): a guest booked on the hotel's own site.
  'site_booking_received',
  // Stage 4 brick 2: paid on the site; and money to refund (paid after release, or cancelled online).
  'site_payment_received',
  'site_refund_due',
  // Stage 4 brick 4: pushes to the channel manager keep failing (after 3 attempts in a row).
  'channels_failing',
  // Stage 4 brick 5: a booking from a channel; one the hotel had no room for; one Vento couldn't take.
  'channel_booking_received',
  'channel_overbooked',
  'channel_booking_needs_look',
  // Stage 4 brick 8: the booking assistant reached the hotel's daily limit; chats go to staff.
  'assistant_cap_reached',
  // Stage 4 brick 9: a site, OTA or chat booking for a blacklisted guest (taken, never refused).
  'blacklisted_guest_booked',
  // Decision 0055: a guest pressed "I've paid" on a booking awaiting a transfer.
  'transfer_said_paid',
] as const
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS)
export type NotificationKind = z.infer<typeof notificationKindSchema>

// Why a night audit run stopped, in words a GM can act on.
export const AUDIT_STOP_REASONS = ['not_balanced', 'failed'] as const

// The facts each kind shows, snapshotted when it was sent (names never re-read later).
export const notificationSubjectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('night_audit_finished'),
    businessDate: calendarDateSchema,
  }),
  z.object({
    kind: z.literal('night_audit_stopped'),
    businessDate: calendarDateSchema,
    reason: z.enum(AUDIT_STOP_REASONS),
  }),
  z.object({
    kind: z.literal('room_sent_back'),
    roomId: idSchema,
    roomNumber: z.string(),
    byName: z.string(),
    note: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('work_order_reported'),
    workOrderId: idSchema,
    // "WO-0013"
    number: z.string(),
    // A room's number, or the place for a public area, kitchen or plant fault.
    where: z.string().nullable(),
    title: z.string(),
    urgent: z.boolean(),
    byName: z.string(),
  }),
  z.object({
    kind: z.literal('room_discrepancy_found'),
    discrepancyId: idSchema,
    roomNumber: z.string(),
    // skipper: shown vacant, found used; sleeper: shown occupied, found empty.
    discrepancy: z.enum(['skipper', 'sleeper']),
    // The check time, "10:00".
    time: z.string(),
    checkedByName: z.string(),
  }),
  z.object({
    kind: z.literal('room_check_late'),
    date: calendarDateSchema,
    time: z.string(),
    floor: z.number().int(),
  }),
  z.object({
    kind: z.literal('exception_asked'),
    exceptionId: idSchema,
    // The owner's report date it is listed on.
    reportDate: calendarDateSchema,
    // "Room 304 · Quick turn"
    about: z.string(),
    byName: z.string(),
    // The note's first line.
    note: z.string(),
  }),
  z.object({
    kind: z.literal('site_booking_received'),
    reservationId: idSchema,
    number: z.string(),
    guestName: z.string(),
    arrival: calendarDateSchema,
    nights: z.number().int(),
  }),
  z.object({
    kind: z.literal('site_payment_received'),
    reservationId: idSchema,
    number: z.string(),
    guestName: z.string(),
    // What the hotel received (naira), "81000.00".
    amount: z.string(),
  }),
  z.object({
    kind: z.literal('site_refund_due'),
    reservationId: idSchema,
    number: z.string(),
    guestName: z.string(),
    amount: z.string(),
    // released: paid after the unpaid hold was released; cancelled: the guest cancelled online;
    // no_show: they never came and paid more than the hotel keeps.
    why: z.enum(['released', 'cancelled', 'no_show']),
  }),
  z.object({
    kind: z.literal('transfer_said_paid'),
    reservationId: idSchema,
    holdId: idSchema,
    number: z.string(),
    guestName: z.string(),
    amount: z.string(),
  }),
  z.object({
    kind: z.literal('channels_failing'),
    // When the first of the failed attempts was made.
    failedAt: z.string(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal('channel_booking_received'),
    reservationId: idSchema,
    number: z.string(),
    channelName: z.string(),
    guestName: z.string(),
    arrival: calendarDateSchema,
    departure: calendarDateSchema,
  }),
  z.object({
    kind: z.literal('channel_overbooked'),
    reservationId: idSchema,
    number: z.string(),
    channelName: z.string(),
    reference: z.string(),
    roomTypeName: z.string(),
    guestName: z.string(),
    // The guest's phone as the channel gave it, to call them (only to roles that see bookings).
    guestPhone: z.string().nullable(),
    arrival: calendarDateSchema,
    departure: calendarDateSchema,
  }),
  z.object({
    kind: z.literal('channel_booking_needs_look'),
    eventId: idSchema,
    channelName: z.string().nullable(),
    reference: z.string().nullable(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal('blacklisted_guest_booked'),
    reservationId: idSchema,
    number: z.string(),
    guestName: z.string(),
    arrival: calendarDateSchema,
    departure: calendarDateSchema,
    reason: z.string(),
  }),
  z.object({
    kind: z.literal('assistant_cap_reached'),
    businessDate: calendarDateSchema,
    cap: z.number().int(),
  }),
])
export type NotificationSubject = z.infer<typeof notificationSubjectSchema>

// Who gets a kind: members of these roles who can see the hotel, or the person the event names.
export type NotificationAudience = { roles: readonly MemberRole[] } | { named: string }

export type NotificationRule = {
  label: string
  audience: NotificationAudience
  // Shown under Needs action: someone has to do something about it.
  needsAction: boolean
  tone: 'pri' | 'em' | 'am' | 'ro'
}

export const NOTIFICATION_RULES: Record<NotificationKind, NotificationRule> = {
  night_audit_finished: {
    label: 'Night audit finished',
    audience: { roles: ['general_manager', 'owner'] },
    needsAction: false,
    tone: 'em',
  },
  night_audit_stopped: {
    label: 'Night audit stopped',
    audience: { roles: ['general_manager', 'owner'] },
    needsAction: true,
    tone: 'ro',
  },
  room_sent_back: {
    label: 'Room sent back after inspection',
    audience: { named: 'The attendant whose room it is' },
    needsAction: true,
    tone: 'am',
  },
  work_order_reported: {
    label: 'Fault reported',
    audience: { named: 'Maintenance and the GM (whoever works the maintenance board, not owners)' },
    needsAction: true,
    tone: 'am',
  },
  room_discrepancy_found: {
    label: 'Room check found a difference',
    audience: { roles: ['general_manager', 'owner'] },
    needsAction: true,
    tone: 'ro',
  },
  room_check_late: {
    label: 'Room check not done',
    audience: { roles: ['housekeeping_supervisor', 'general_manager'] },
    needsAction: true,
    tone: 'am',
  },
  exception_asked: {
    label: 'Asked about an exception',
    audience: { named: 'The GM a note asks (never the staff named on the exception)' },
    needsAction: true,
    tone: 'pri',
  },
  site_booking_received: {
    label: 'New booking on the site',
    audience: { roles: ['front_desk', 'general_manager'] },
    needsAction: false,
    tone: 'em',
  },
  site_payment_received: {
    label: 'Paid on the site',
    audience: { roles: ['front_desk', 'general_manager'] },
    needsAction: false,
    tone: 'em',
  },
  site_refund_due: {
    label: 'Site payment to refund or rebook',
    audience: { roles: ['front_desk', 'general_manager'] },
    needsAction: true,
    tone: 'am',
  },
  channels_failing: {
    label: "Channels aren't updating",
    audience: { roles: ['general_manager', 'revenue_manager'] },
    needsAction: true,
    tone: 'ro',
  },
  channel_booking_received: {
    label: 'New booking from a channel',
    audience: { roles: ['front_desk', 'general_manager'] },
    needsAction: false,
    tone: 'em',
  },
  channel_overbooked: {
    label: 'A channel sold a room you no longer have',
    audience: { roles: ['general_manager', 'front_desk'] },
    needsAction: true,
    tone: 'ro',
  },
  channel_booking_needs_look: {
    label: "A channel booking Vento couldn't take",
    audience: { roles: ['general_manager', 'revenue_manager'] },
    needsAction: true,
    tone: 'am',
  },
  assistant_cap_reached: {
    label: 'Assistant reached today’s limit',
    audience: { roles: ['general_manager'] },
    needsAction: false,
    tone: 'am',
  },
  blacklisted_guest_booked: {
    label: 'Blacklisted guest booked',
    audience: { roles: ['general_manager', 'front_desk'] },
    needsAction: true,
    tone: 'ro',
  },
  transfer_said_paid: {
    label: 'Guest says they paid by transfer',
    audience: { roles: ['front_desk', 'general_manager'] },
    needsAction: true,
    tone: 'am',
  },
}

export const notificationViewSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  subject: notificationSubjectSchema,
  needsAction: z.boolean(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
})
export type NotificationView = z.infer<typeof notificationViewSchema>
