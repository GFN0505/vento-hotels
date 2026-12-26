// Channex payloads <-> ours, as Channex's API docs describe them (docs.channex.io, API v1):
// - POST /availability: { values: [{ property_id, room_type_id, date_from, date_to, availability }] }
// - POST /restrictions: { values: [{ property_id, rate_plan_id, date_from, date_to, rate,
//   stop_sell, closed_to_arrival, min_stay_arrival }] }, rate as a decimal string ("165000.00").
//   Past dates are refused; a 200 can still carry per-item `meta.warnings` (rejected items).
// - GET /properties/:id, GET /channels?filter[property_id]=, GET /room_types/options and
//   GET /rate_plans/options?filter[property_id]= (JSON:API documents: data[].id, data[].attributes).
// Nights with the same value in a row are sent as one date range (Channex applies values in order,
// "last write wins", and has no cap on values per message, only 10 MB).
import { z } from 'zod'
import type {
  AvailabilityValue,
  ProviderChannel,
  ProviderRoomsList,
  RateValue,
} from '../provider.ts'

export type ChannexAvailabilityItem = {
  property_id: string
  room_type_id: string
  date_from: string
  date_to: string
  availability: number
}

export type ChannexRestrictionItem = {
  property_id: string
  rate_plan_id: string
  date_from: string
  date_to: string
  // Left out for a plan Vento stops sending: only stop sell goes.
  rate?: string
  stop_sell: boolean
  closed_to_arrival: boolean
  min_stay_arrival: number
}

const nextDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// Consecutive nights of one target with the same value become one range. Nights before `today`
// are dropped (Channex refuses past dates).
function ranges<V extends { date: string }, T>(
  values: readonly V[],
  today: string,
  target: (value: V) => string,
  same: (a: V, b: V) => boolean,
  make: (first: V, from: string, to: string) => T,
): T[] {
  const sorted = values
    .filter((value) => value.date >= today)
    .sort((a, b) => target(a).localeCompare(target(b)) || a.date.localeCompare(b.date))
  const out: T[] = []
  let first: V | undefined
  let last: V | undefined
  for (const value of sorted) {
    if (
      first &&
      last &&
      target(value) === target(first) &&
      value.date === nextDay(last.date) &&
      same(value, first)
    ) {
      last = value
      continue
    }
    if (first && last) out.push(make(first, first.date, last.date))
    first = value
    last = value
  }
  if (first && last) out.push(make(first, first.date, last.date))
  return out
}

export function availabilityItems(
  propertyId: string,
  values: readonly AvailabilityValue[],
  today: string,
): ChannexAvailabilityItem[] {
  return ranges(
    values,
    today,
    (v) => v.providerRoomTypeId,
    (a, b) => a.availability === b.availability,
    (v, from, to): ChannexAvailabilityItem => ({
      property_id: propertyId,
      room_type_id: v.providerRoomTypeId,
      date_from: from,
      date_to: to,
      availability: Math.max(0, v.availability),
    }),
  )
}

export function restrictionItems(
  propertyId: string,
  values: readonly RateValue[],
  today: string,
): ChannexRestrictionItem[] {
  return ranges(
    values,
    today,
    (v) => v.providerRatePlanId,
    (a, b) =>
      a.rate === b.rate &&
      a.stopSell === b.stopSell &&
      a.closedToArrival === b.closedToArrival &&
      a.minStayArrival === b.minStayArrival,
    (v, from, to): ChannexRestrictionItem => ({
      property_id: propertyId,
      rate_plan_id: v.providerRatePlanId,
      date_from: from,
      date_to: to,
      ...(v.rate === null ? {} : { rate: v.rate }),
      stop_sell: v.stopSell,
      closed_to_arrival: v.closedToArrival,
      min_stay_arrival: v.minStayArrival,
    }),
  )
}

// --- Responses --------------------------------------------------------------------------------------

export const errorBodySchema = z.object({
  errors: z
    .object({
      code: z.string().optional(),
      title: z.string().optional(),
      details: z.unknown().optional(),
    })
    .optional(),
})

export const propertySchema = z.object({
  data: z.object({
    id: z.string(),
    attributes: z.object({ title: z.string() }).loose(),
  }),
})

const listMeta = z.object({ page: z.number(), limit: z.number(), total: z.number() }).loose()

export const channelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      attributes: z
        .object({
          title: z.string().nullish(),
          channel: z.string(),
          is_active: z.boolean().optional(),
        })
        .loose(),
    }),
  ),
  meta: listMeta.optional(),
})

export const roomTypeOptionsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      attributes: z.object({ title: z.string(), property_id: z.string().optional() }).loose(),
    }),
  ),
})

export const ratePlanOptionsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      attributes: z
        .object({
          title: z.string(),
          room_type_id: z.string(),
          property_id: z.string().optional(),
        })
        .loose(),
    }),
  ),
})

// One task per accepted call: { data: [{ id, type: 'task' }] }.
export const taskIdsSchema = z.object({ data: z.array(z.object({ id: z.string() })) })

export const ariResultSchema = z.object({
  data: z.unknown().optional(),
  meta: z
    .object({
      message: z.string().optional(),
      warnings: z.array(z.record(z.string(), z.unknown())).optional(),
    })
    .loose()
    .optional(),
})

// Adapter codes to names guests know (the connection's own title wins when set).
const CHANNEL_NAMES: Record<string, string> = {
  BookingCom: 'Booking.com',
  Expedia: 'Expedia',
  AirBNB: 'Airbnb',
  Airbnb: 'Airbnb',
  Agoda: 'Agoda',
}

export function channelsOf(body: z.infer<typeof channelsSchema>): ProviderChannel[] {
  return body.data.map((row) => ({
    id: row.id,
    name:
      row.attributes.title?.trim() ||
      CHANNEL_NAMES[row.attributes.channel] ||
      row.attributes.channel,
  }))
}

export function roomsOf(
  propertyId: string,
  rooms: z.infer<typeof roomTypeOptionsSchema>,
  plans: z.infer<typeof ratePlanOptionsSchema>,
): ProviderRoomsList {
  const mine = (row: { attributes: { property_id?: string | undefined } }) =>
    !row.attributes.property_id || row.attributes.property_id === propertyId
  return {
    roomTypes: rooms.data.filter(mine).map((row) => ({ id: row.id, title: row.attributes.title })),
    ratePlans: plans.data.filter(mine).map((row) => ({
      id: row.id,
      title: row.attributes.title,
      roomTypeId: row.attributes.room_type_id,
    })),
  }
}

// The first rejected item, in words for the sync log: "rate: must be greater than 0 (14 Dec)".
export function warningMessage(warnings: readonly Record<string, unknown>[]): string | null {
  const [first] = warnings
  if (!first) return null
  const detail = first.warning
  const parts =
    detail && typeof detail === 'object'
      ? Object.entries(detail as Record<string, unknown>).map(
          ([field, messages]) =>
            `${field}: ${Array.isArray(messages) ? messages.join(', ') : String(messages)}`,
        )
      : []
  const when = first.date ?? first.date_from
  const more = warnings.length > 1 ? ` (and ${warnings.length - 1} more)` : ''
  return `Channex refused a value${typeof when === 'string' ? ` for ${when}` : ''}: ${parts.join('; ') || 'invalid'}${more}`
}

// Channex's error body in one line: "Validation Error: is_active can't be blank".
export function errorText(body: unknown): string | null {
  const parsed = errorBodySchema.safeParse(body)
  if (!parsed.success || !parsed.data.errors) return null
  const { title, code, details } = parsed.data.errors
  const detail =
    details && typeof details === 'object'
      ? Object.entries(details as Record<string, unknown>)
          .map(([k, v]) =>
            Array.isArray(v)
              ? `${Number.isNaN(Number(k)) ? `${k} ` : ''}${v.join(', ')}`
              : String(v),
          )
          .join('; ')
      : ''
  return [title ?? code, detail].filter(Boolean).join(': ') || null
}
