// Channex booking revisions <-> ours, as Channex's API v1 docs describe them (docs.channex.io,
// "Bookings collection" and "Webhook collection", read 8 Dec 2026):
// - GET /booking_revisions/feed?filter[property_id]=&order[inserted_at]=asc: the revisions not yet
//   acknowledged, { data: [{ type: 'booking_revision', id, attributes }], meta: { total, page,
//   limit } } (10 a page by default). Unacknowledged ones keep coming back for 30 minutes, then
//   Channex emails the property.
// - POST /booking_revisions/:id/ack: { meta: { message: 'Success' } }; 404 for an unknown id.
// - attributes: id, booking_id, property_id, unique_id, system_id, ota_reservation_code (the same
//   across revisions), ota_name, status (new | modified | cancelled), arrival_date, departure_date,
//   currency, amount, payment_collect (property | ota | null), customer { name, surname, mail,
//   phone, … }, rooms[] { room_type_id, rate_plan_id (null when unmapped), checkin_date,
//   checkout_date, days { 'YYYY-MM-DD': '200.00' }, occupancy { adults, children, infants } },
//   guarantee (card fields), notes, inserted_at ('2019-04-23T10:03:29.335485', UTC).
// - Guest contact details are removed from Channex's responses once a revision is acknowledged, so
//   the payload is stored before the ack.
// - The `booking` webhook event: { event: 'booking', payload: { booking_id, property_id,
//   revision_id }, property_id, timestamp }: a cue to pull, not the booking itself.
// Card data (guarantee, raw_message and any card-looking key) is dropped before anything is
// stored: Vento never keeps OTA virtual cards (decision 0010).
import { normalizePhone } from '@vento/shared'
import { z } from 'zod'
import {
  type BookingRevision,
  type FetchedRevision,
  type RevisionSummary,
  RevisionUnreadable,
  type WebhookNotice,
} from '../provider.ts'

const CARD_KEYS = new Set([
  'guarantee',
  'raw_message',
  'card_number',
  'card_type',
  'cardholder_name',
  'cvv',
  'cvc',
  'expiration_date',
  'virtual_card',
])

// A copy of the payload with every card field removed, at any depth. Says whether one was there.
export function withoutCard(value: unknown): { value: unknown; removed: boolean } {
  if (Array.isArray(value)) {
    let removed = false
    const out = value.map((item) => {
      const next = withoutCard(item)
      removed ||= next.removed
      return next.value
    })
    return { value: out, removed }
  }
  if (value && typeof value === 'object') {
    let removed = false
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (CARD_KEYS.has(key)) {
        if (item !== null && item !== undefined) removed = true
        continue
      }
      const next = withoutCard(item)
      removed ||= next.removed
      out[key] = next.value
    }
    return { value: out, removed }
  }
  return { value, removed: false }
}

const text = z.string().trim().min(1)
const optionalText = z.string().nullish()

const looseRevisionSchema = z.object({
  id: z.string().optional(),
  booking_id: z.string().nullish(),
  status: z.string().nullish(),
  ota_name: optionalText,
  ota_reservation_code: optionalText,
  inserted_at: optionalText,
})

export const feedSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      type: z.string().optional(),
      attributes: z.record(z.string(), z.unknown()),
    }),
  ),
  meta: z.object({ total: z.number().optional() }).partial().optional(),
})

// "2019-04-23T10:03:29.335485" → the same, microseconds padded to 6, so text sorts as time.
export function revisionTime(value: string | null | undefined): string | null {
  if (!value) return null
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?/.exec(value)
  if (!match) return null
  return `${match[1]}T${match[2]}.${(match[3] ?? '').padEnd(6, '0')}`
}

const KINDS = new Set(['new', 'modified', 'cancelled'])

function summaryOf(id: string, attributes: Record<string, unknown>): RevisionSummary {
  const loose = looseRevisionSchema.safeParse(attributes)
  const a = loose.success ? loose.data : {}
  const status = 'status' in a && a.status && KINDS.has(a.status) ? a.status : null
  return {
    providerRevisionId: id,
    providerBookingId: ('booking_id' in a && a.booking_id) || null,
    kind: status as RevisionSummary['kind'],
    channelName: ('ota_name' in a && a.ota_name?.trim()) || null,
    channelReference: ('ota_reservation_code' in a && a.ota_reservation_code?.trim()) || null,
    revisionAt: revisionTime('inserted_at' in a ? a.inserted_at : null),
  }
}

// One feed page's revisions, ready to store: card data removed, summary read.
export function revisionsOf(body: unknown): FetchedRevision[] {
  const parsed = feedSchema.parse(body)
  return parsed.data.map((item) => {
    const { value, removed } = withoutCard({ ...item.attributes, id: item.id })
    const raw = value as Record<string, unknown>
    if (removed) raw.card_removed = true
    return { summary: summaryOf(item.id, raw), raw }
  })
}

const money = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const asText = typeof value === 'number' ? value.toFixed(2) : value.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(asText)) {
    ctx.addIssue({ code: 'custom', message: 'price' })
    return z.NEVER
  }
  return asText
})

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const roomSchema = z.object({
  room_type_id: z.string().nullish(),
  rate_plan_id: z.string().nullish(),
  checkin_date: day,
  checkout_date: day,
  days: z.record(day, money),
  occupancy: z
    .object({ adults: z.number().int().min(0), children: z.number().int().min(0).nullish() })
    .partial()
    .nullish(),
})

const revisionSchema = z.object({
  id: text,
  booking_id: z.string().nullish(),
  status: z.enum(['new', 'modified', 'cancelled']),
  ota_name: text,
  ota_reservation_code: text,
  arrival_date: day,
  departure_date: day,
  currency: z.string().trim().length(3),
  amount: money.nullish(),
  payment_collect: z.string().nullish(),
  customer: z
    .object({
      name: z.string().nullish(),
      surname: z.string().nullish(),
      mail: z.string().nullish(),
      phone: z.string().nullish(),
    })
    .nullish(),
  notes: z.string().nullish(),
  rooms: z.array(roomSchema),
  inserted_at: text,
})

const clip = (value: string, max: number) => value.trim().slice(0, max)
const email = (value: string | null | undefined) =>
  value && z.email().safeParse(value.trim()).success ? value.trim().toLowerCase() : null

// A stored payload in Vento's terms, or RevisionUnreadable with what is wrong.
export function parseChannexRevision(raw: unknown): BookingRevision {
  const parsed = revisionSchema.safeParse(raw)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') || 'payload'
    throw new RevisionUnreadable(`The booking couldn't be read (${field}).`)
  }
  const r = parsed.data
  const revisionAt = revisionTime(r.inserted_at)
  if (!revisionAt) throw new RevisionUnreadable("The booking couldn't be read (inserted_at).")
  // The guest's names: the customer's, split from one field when the OTA sends one.
  const first = clip(r.customer?.name ?? '', 60)
  const last = clip(r.customer?.surname ?? '', 60)
  const [given = '', ...rest] = first.split(/\s+/)
  const firstName = last ? first : given
  const lastName = last || rest.join(' ')
  if (r.status !== 'cancelled' && (!firstName || !lastName)) {
    throw new RevisionUnreadable('The booking has no guest name.')
  }
  const phone = r.customer?.phone ? normalizePhone(r.customer.phone) : null
  return {
    providerRevisionId: r.id,
    providerBookingId: r.booking_id ?? null,
    kind: r.status,
    channelName: clip(r.ota_name, 60),
    channelReference: clip(r.ota_reservation_code, 80),
    revisionAt,
    arrival: r.arrival_date,
    departure: r.departure_date,
    currency: r.currency.toUpperCase(),
    total: r.amount ?? null,
    paidBy: r.payment_collect === 'ota' ? 'ota' : r.payment_collect === 'property' ? 'hotel' : null,
    guest: {
      firstName: firstName || 'Guest',
      lastName: lastName || 'Guest',
      email: email(r.customer?.mail),
      phone,
    },
    notes: r.notes?.trim() ? clip(r.notes, 400) : null,
    rooms: r.rooms.map((room) => ({
      providerRoomTypeId: room.room_type_id ?? null,
      providerRatePlanId: room.rate_plan_id ?? null,
      arrival: room.checkin_date,
      departure: room.checkout_date,
      adults: Math.max(1, room.occupancy?.adults ?? 1),
      children: room.occupancy?.children ?? 0,
      nights: Object.entries(room.days)
        .map(([date, price]) => ({ date, price }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    })),
  }
}

const webhookSchema = z.object({
  event: z.string(),
  payload: z.object({ revision_id: z.string().nullish() }).partial().nullish(),
})

export function parseChannexWebhook(body: unknown): WebhookNotice {
  const parsed = webhookSchema.safeParse(body)
  if (!parsed.success) return { kind: 'other' }
  const { event, payload } = parsed.data
  // booking, booking_new, _modification, _cancellation, _unmapped_room, _unmapped_rate (a revision
  // with null room or rate ids, which then needs a look) and non_acked_booking: all a cue to pull.
  if (!event.startsWith('booking') && event !== 'non_acked_booking') return { kind: 'other' }
  return { kind: 'booking', providerRevisionId: payload?.revision_id ?? null }
}
