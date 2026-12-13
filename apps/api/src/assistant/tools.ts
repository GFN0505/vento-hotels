// The assistant's three tools (spec: "Tools"), run by Vento with the job's hotel only: no tool takes
// a hotel or a group, so another group's ids find nothing. check_availability reads the booking
// site's own quote (same rules, restrictions and plans as brick 1); build_booking_link makes the
// site's link with the stay filled in and the chat's channel and reference; hand_over is recorded
// by Vento when the turn ends. Inputs are checked with zod: a stay the site can't take (bad dates,
// over 30 nights) or more than 4 rooms is a group, and the chat goes to the team.
import { randomBytes } from 'node:crypto'
import {
  ASSISTANT_RULES,
  bookingSitePath,
  type ConversationChannel,
  calendarDateSchema,
  type HandoverReason,
  MODEL_HANDOVER_REASONS,
  SITE_MAX_ROOMS,
  type SiteRooms,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { LoadedSite } from '../booking-site/access.ts'
import { SiteProblem } from '../booking-site/errors.ts'
import { requireSiteDates, roomsOnSite, sitePlanIds } from '../booking-site/rooms.ts'
import type { Database } from '../db/client.ts'
import { conversations } from '../db/schema/inbox.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import type { AssistantToolSpec, ToolHandler } from '../integrations/assistant/provider.ts'

const partyInput = z.object({
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  adults: z.number(),
  children: z.number(),
})
const party = {
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  adults: z.number().int().min(1).max(10),
  children: z.number().int().min(0).max(10),
}
const availabilityInput = z.object({
  ...party,
  // Any count is well-formed; more than 4 rooms is a group (handed over), not a mistake.
  rooms: z.number().int().min(1).max(1000).nullable().optional(),
})
const linkInput = z.object({
  ...party,
  roomTypeId: z.uuid().nullable().optional(),
  ratePlanId: z.uuid().nullable().optional(),
})
const handOverInput = z.object({ reason: z.enum(MODEL_HANDOVER_REASONS) })

const date = { type: 'string', format: 'date', description: 'YYYY-MM-DD' }
const adults = { type: 'integer', description: 'Adults per room' }
const children = { type: 'integer', description: 'Children per room' }

// Strict JSON schemas: every property listed and required; optional ones are nullable.
export const ASSISTANT_TOOLS: readonly AssistantToolSpec[] = [
  {
    name: 'check_availability',
    description:
      "Live rooms left and the all-in total (all taxes included) for one room for the whole stay, per room type and rate plan, from the hotel's booking site. The only source of prices.",
    inputSchema: {
      type: 'object',
      properties: {
        arrival: date,
        departure: date,
        adults,
        children,
        rooms: { type: ['integer', 'null'], description: 'Rooms wanted, if the guest said' },
      },
      required: ['arrival', 'departure', 'adults', 'children', 'rooms'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_booking_link',
    description:
      "A link to the hotel's booking site with the dates and guests filled in (and the room type and rate plan, if chosen). Guests book and pay there.",
    inputSchema: {
      type: 'object',
      properties: {
        arrival: date,
        departure: date,
        adults,
        children,
        roomTypeId: { type: ['string', 'null'], description: 'From check_availability' },
        ratePlanId: { type: ['string', 'null'], description: 'From check_availability' },
      },
      required: ['arrival', 'departure', 'adults', 'children', 'roomTypeId', 'ratePlanId'],
      additionalProperties: false,
    },
  },
  {
    name: 'hand_over',
    description:
      "Pass the chat to the hotel's team, who will answer. Call it once for each reason that applies; write nothing else.",
    inputSchema: {
      type: 'object',
      properties: { reason: { type: 'string', enum: [...MODEL_HANDOVER_REASONS] } },
      required: ['reason'],
      additionalProperties: false,
    },
  },
]

export type ToolCallRecord = { name: string; input: unknown; output: unknown }

// What one turn's tools found: calls in order, hand-over reasons, every amount quoted, the links
// built and the numbers the model asked with (a reply may repeat them: replyProblem).
export type TurnState = {
  calls: ToolCallRecord[]
  reasons: HandoverReason[]
  amounts: Set<string>
  urls: Set<string>
  numbers: Set<string>
}

export const newTurnState = (): TurnState => ({
  calls: [],
  reasons: [],
  amounts: new Set(),
  urls: new Set(),
  numbers: new Set(),
})

const remember = (state: TurnState, input: z.output<typeof partyInput>) => {
  for (const value of [input.arrival, input.departure, input.adults, input.children]) {
    for (const part of String(value).split('-')) state.numbers.add(part)
  }
}

type ToolContext = {
  db: Database
  loaded: LoadedSite
  conversation: { id: string; channel: ConversationChannel }
  publicBaseUrl: string
}

// The quote as the model reads it: per room type, rooms left and each plan's all-in total.
function quoteOf(rooms: SiteRooms, wanted: number) {
  return {
    arrival: rooms.search.arrival,
    departure: rooms.search.departure,
    nights: rooms.nights,
    adults: rooms.search.adults,
    children: rooms.search.children,
    rooms: wanted,
    roomTypes: rooms.roomTypes.map((type) => ({
      roomTypeId: type.roomTypeId,
      name: type.name,
      sleeps: type.sleeps,
      roomsLeft: Math.max(0, type.left),
      plans: type.plans.map((plan) => {
        const total = plan.byRooms.find((r) => r.rooms === wanted) ?? plan.byRooms[0]
        return {
          ratePlanId: plan.ratePlanId,
          name: plan.name,
          meals: plan.meals,
          total: total?.total ?? plan.total,
          totalText: total?.totalText ?? plan.totalText,
          cancellation: plan.cancellation,
          bookable: !plan.blocked && !type.unavailable && type.left >= wanted,
          notBookableBecause:
            plan.blocked ??
            (type.unavailable === 'too_many_guests'
              ? 'Too many guests for this room'
              : type.left < wanted
                ? 'Not enough rooms left'
                : null),
        }
      }),
    })),
    noRoomsFree: rooms.roomTypes.every((type) => type.left < wanted || type.unavailable !== null),
    note: `Totals are for ${wanted === 1 ? 'one room' : `${wanted} rooms`} for the whole stay, all taxes included, in naira.`,
  }
}

// The chat's reference for its links, made once.
async function chatRef(db: Database, conversationId: string): Promise<string> {
  const ref = randomBytes(9).toString('base64url')
  const [made] = await db
    .update(conversations)
    .set({ siteRef: ref })
    .where(and(eq(conversations.id, conversationId), isNull(conversations.siteRef)))
    .returning({ siteRef: conversations.siteRef })
  if (made?.siteRef) return made.siteRef
  const [row] = await db
    .select({ siteRef: conversations.siteRef })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  return row?.siteRef ?? ref
}

function linkFor(context: ToolContext, input: z.output<typeof linkInput>, ref: string): string {
  const query = new URLSearchParams({
    in: input.arrival,
    out: input.departure,
    adults: String(input.adults),
    children: String(input.children),
    step: 'rooms',
    channel: context.conversation.channel,
    chat: ref,
  })
  if (input.roomTypeId) query.set('room', input.roomTypeId)
  if (input.roomTypeId && input.ratePlanId) query.set('plan', input.ratePlanId)
  return `${context.publicBaseUrl}${bookingSitePath(context.loaded.site.slug)}?${query}`
}

async function onThisSite(
  context: ToolContext,
  input: z.output<typeof linkInput>,
): Promise<boolean> {
  const { loaded } = context
  if (input.roomTypeId) {
    const [type] = await context.db
      .select({ id: roomTypes.id })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.id, input.roomTypeId),
          eq(roomTypes.organizationId, loaded.site.organizationId),
          eq(roomTypes.propertyId, loaded.hotel.id),
          isNull(roomTypes.archivedAt),
        ),
      )
    if (!type) return false
  }
  if (input.ratePlanId) {
    if (!input.roomTypeId) return false
    const plans = await sitePlanIds(context.db, loaded)
    if (!plans.has(input.ratePlanId)) return false
  }
  return true
}

export function toolHandler(context: ToolContext, state: TurnState): ToolHandler {
  const handOver = (name: string, input: unknown, reason: HandoverReason) => {
    state.reasons.push(reason)
    const output = { handedOver: true, reason }
    state.calls.push({ name, input, output })
    return Promise.resolve({ output, stop: true })
  }
  return async (name, input) => {
    if (name === 'hand_over') {
      const parsed = handOverInput.safeParse(input)
      return handOver(name, input, parsed.success ? parsed.data.reason : 'unsure')
    }
    if (name === 'check_availability') {
      const parsed = availabilityInput.safeParse(input)
      // Malformed input is the model's mistake, not the guest's group.
      if (!parsed.success) return handOver(name, input, 'unsure')
      const wanted = parsed.data.rooms ?? 1
      if (wanted > Math.min(SITE_MAX_ROOMS, ASSISTANT_RULES.maxRooms)) {
        return handOver(name, input, 'group')
      }
      remember(state, parsed.data)
      try {
        // As the site sells on a server that takes payments: the hotel's own payment setting.
        const rooms = await roomsOnSite(context.db, context.loaded, parsed.data, true)
        const output = quoteOf(rooms, wanted)
        for (const type of output.roomTypes) {
          for (const plan of type.plans) state.amounts.add(plan.total)
        }
        state.calls.push({ name, input, output })
        return { output }
      } catch (error) {
        if (error instanceof SiteProblem) return handOver(name, input, 'group')
        throw error
      }
    }
    if (name === 'build_booking_link') {
      const parsed = linkInput.safeParse(input)
      if (!parsed.success) return handOver(name, input, 'unsure')
      // A room type or plan the hotel's site doesn't sell (another hotel's, made up): refused.
      if (!(await onThisSite(context, parsed.data))) return handOver(name, input, 'unsure')
      try {
        requireSiteDates(context.loaded, parsed.data)
      } catch (error) {
        if (error instanceof SiteProblem) return handOver(name, input, 'group')
        throw error
      }
      const output = {
        url: linkFor(context, parsed.data, await chatRef(context.db, context.conversation.id)),
      }
      remember(state, parsed.data)
      state.urls.add(output.url)
      state.calls.push({ name, input, output })
      return { output }
    }
    const output = { error: `There is no tool called ${name}.` }
    state.calls.push({ name, input, output })
    return { output, isError: true }
  }
}
