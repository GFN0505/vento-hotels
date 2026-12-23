// Ask Vento's six read-only tools (spec: "What it can answer"), as the model sees them, and the
// handler Vento runs for each call. No tool takes an organization: the organization and the hotels
// come from the sign-in. A hotel is given by name and looked up among the hotels the person can
// see. Inputs are checked with zod; a refusal by a service (a permission the person lacks) goes back
// to the model as an error to explain, never as figures.

import { ORPCError } from '@orpc/server'
import type { AskVentoLink } from '@vento/shared'
import { z } from 'zod'
import type { AskVentoToolSpec, ToolHandler } from '../integrations/ask-vento/provider.ts'
import { bookingsAhead, revenueBreakdown, roomFigures } from './figures.ts'
import { companyBalances, discountsAndVoids, LEAKAGE_KINDS, todayAtHotel } from './money.ts'
import { ASK_PERIODS, periodOf, ScopeProblem, scopeOf } from './scope.ts'
import type { ToolContext, ToolOutput } from './tool-context.ts'

const dateText = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
const hotelInput = z.object({ hotel: z.string().max(120).nullable() })
const periodInput = hotelInput.extend({
  period: z.enum(ASK_PERIODS),
  from: dateText,
  to: dateText,
})
const booksInput = hotelInput.extend({
  nights: z.union([z.literal(7), z.literal(30), z.literal(90)]),
})
const leakageInput = periodInput.extend({ kinds: z.array(z.enum(LEAKAGE_KINDS)).nullable() })

const hotel = {
  type: ['string', 'null'],
  description:
    'A hotel name from the list of hotels this person can see, "All hotels", or null for the hotel in view.',
}
const period = {
  type: 'string',
  enum: [...ASK_PERIODS],
  description: 'A named period in business dates, or "dates" with from and to.',
}
const date = { type: ['string', 'null'], description: 'YYYY-MM-DD, only with period "dates"' }
const periodProperties = { hotel, period, from: date, to: date }
const strict = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

export const ASK_VENTO_TOOLS: readonly AskVentoToolSpec[] = [
  {
    name: 'room_figures',
    description:
      'Occupancy, rooms sold, room revenue, average room price (ADR), room revenue per room (RevPAR), total revenue per room (TRevPAR) and total revenue from closed days, with the same dates last year.',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'revenue_breakdown',
    description: 'Revenue by department (rooms, food, drink, …) and room revenue by channel.',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'bookings_ahead',
    description: 'Room nights on the books from tonight for the next 7, 30 or 90 nights.',
    inputSchema: strict({ hotel, nights: { type: 'integer', enum: [7, 30, 90] } }),
  },
  {
    name: 'discounts_and_voids',
    description:
      'Discounts, voids, comps, rates lowered and refunds: totals by kind, by staff member and by hotel, the largest with their reasons. Up to three months.',
    inputSchema: strict({
      ...periodProperties,
      kinds: {
        type: ['array', 'null'],
        items: { type: 'string', enum: [...LEAKAGE_KINDS] },
        description: 'Only these kinds; null for all',
      },
    }),
  },
  {
    name: 'company_balances',
    description:
      'What companies owe on the city ledger, how much is past their terms or over 90 days.',
    inputSchema: strict({ hotel }),
  },
  {
    name: 'today_at_hotel',
    description:
      "Today's arrivals, departures, rooms in house and rooms out of order at each hotel.",
    inputSchema: strict({ hotel }),
  },
]

type Run = (ctx: ToolContext, input: unknown) => Promise<ToolOutput>

const scoped = (ctx: ToolContext, named: string | null) => scopeOf(ctx.visible, ctx.inView, named)
const datesOf = (
  ctx: ToolContext,
  scope: ReturnType<typeof scoped>,
  i: z.output<typeof periodInput>,
) => periodOf(scope.hotels, i.period, { from: i.from, to: i.to }, ctx.today)

const RUNS: Record<string, Run> = {
  room_figures: async (ctx, raw) => {
    const input = periodInput.parse(raw)
    const scope = scoped(ctx, input.hotel)
    return roomFigures(ctx, scope, datesOf(ctx, scope, input))
  },
  revenue_breakdown: async (ctx, raw) => {
    const input = periodInput.parse(raw)
    const scope = scoped(ctx, input.hotel)
    return revenueBreakdown(ctx, scope, datesOf(ctx, scope, input))
  },
  bookings_ahead: async (ctx, raw) => {
    const input = booksInput.parse(raw)
    return bookingsAhead(ctx, scoped(ctx, input.hotel), input.nights)
  },
  discounts_and_voids: async (ctx, raw) => {
    const input = leakageInput.parse(raw)
    const scope = scoped(ctx, input.hotel)
    return discountsAndVoids(ctx, scope, datesOf(ctx, scope, input), input.kinds)
  },
  company_balances: async (ctx, raw) =>
    companyBalances(ctx, scoped(ctx, hotelInput.parse(raw).hotel)),
  today_at_hotel: async (ctx, raw) => todayAtHotel(ctx, scoped(ctx, hotelInput.parse(raw).hotel)),
}

export type ToolState = { used: string[]; links: AskVentoLink[] }

const sameLink = (a: AskVentoLink, b: AskVentoLink) =>
  a.to === b.to &&
  a.propertyId === b.propertyId &&
  JSON.stringify(a.search) === JSON.stringify(b.search)

export function toolHandler(ctx: ToolContext, state: ToolState): ToolHandler {
  return async (name, input) => {
    const run = RUNS[name]
    if (!run) return { output: { error: `No tool called ${name}.` }, isError: true }
    state.used.push(name)
    try {
      const result = await run(ctx, input)
      for (const link of result.links) {
        if (!state.links.some((l) => sameLink(l, link))) state.links.push(link)
      }
      return { output: result.output }
    } catch (error) {
      if (error instanceof ScopeProblem) return { output: { error: error.message }, isError: true }
      if (error instanceof z.ZodError) {
        return { output: { error: 'The tool input was not valid.' }, isError: true }
      }
      // A permission the person lacks, or a hotel outside their access.
      if (error instanceof ORPCError && ['FORBIDDEN', 'NOT_FOUND'].includes(error.code)) {
        const message =
          error.code === 'NOT_FOUND' ? "You don't have access to that hotel." : error.message
        return { output: { error: message }, isError: true }
      }
      throw error
    }
  }
}
