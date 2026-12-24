// Ask Vento's read-only tools (spec: "What it can answer"; brick 1e adds one per area of the hotel,
// in tools/), as the model sees them, and the handler Vento runs for each call. Every input is
// required and none is nullable ("" means none), so the strict schemas stay within the grammar
// limits on Claude 5.5 models (24 optional and 16 union-typed parameters in a request), and there
// are at most 16 tools (MAX_STRICT_TOOLS: past that the API refuses the grammar as too large), so
// some tools answer for more than one page (withParts), and the revenue breakdown sits inside room
// figures so that help (vento_help, brick 1f) has a tool of its own, and housekeeping sits inside
// today at the hotel so that record_history (brick 1g) has one. No tool takes an organization: the organization and the hotels come from the sign-in. A hotel is given by name and looked up among the hotels the person can
// see. Inputs are checked with zod; a refusal by a service (a permission the person lacks) goes back
// to the model as an error to explain, never as figures.

import { ORPCError } from '@orpc/server'
import type { AskVentoLink } from '@vento/shared'
import { z } from 'zod'
import type { AskVentoToolSpec, ToolHandler } from '../integrations/ask-vento/provider.ts'
import { bookingsAhead, roomFigures } from './figures.ts'
import { ventoHelp } from './help/tool.ts'
import { companyBalances, discountsAndVoids, LEAKAGE_KINDS, todayAtHotel } from './money.ts'
import { ASK_PERIODS, periodOf, ScopeProblem, scopeOf } from './scope.ts'
import type { ToolContext, ToolOutput } from './tool-context.ts'
import { approvalsWaiting } from './tools/approvals.ts'
import { roomsAndPrices } from './tools/availability.ts'
import { bookingSitePerformance } from './tools/booking-site.ts'
import { channelSync } from './tools/channel-sync.ts'
import { guestChatsWaiting } from './tools/chats.ts'
import { companiesAndAgents } from './tools/companies.ts'
import { depositsAndNoShows } from './tools/deposits.ts'
import { dailyExceptions } from './tools/exceptions.ts'
import { moneyAndAudit } from './tools/finance.ts'
import { recordHistory } from './tools/history.ts'
import { housekeepingNow } from './tools/housekeeping.ts'
import { lostAndFoundNow } from './tools/lost-and-found.ts'
import { maintenanceJobs } from './tools/maintenance.ts'
import { minibarCharges } from './tools/minibar.ts'
import { staffToday } from './tools/people.ts'
import { restaurantAndBar } from './tools/pos.ts'
import { powerAndGenerator } from './tools/power.ts'
import { profitAndLossOf } from './tools/profit.ts'
import { reservationsSummary } from './tools/reservations.ts'
import { roomChecksFound } from './tools/room-checks.ts'
import { storesAndOrders } from './tools/stores.ts'
import { taxOwed } from './tools/tax.ts'

// "" (what the model sends for none) and null (older callers) both mean none.
const none = (value: string | null) => (value === '' || value === null ? null : value)
const dateText = z
  .union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)])
  .nullable()
  .transform(none)
const hotelInput = z.object({ hotel: z.string().max(120).nullable().transform(none) })
const periodInput = hotelInput.extend({
  period: z.enum(ASK_PERIODS),
  from: dateText,
  to: dateText,
})
const booksInput = hotelInput.extend({
  nights: z.union([z.literal(7), z.literal(30), z.literal(60), z.literal(90)]),
})
const leakageInput = periodInput.extend({
  kinds: z
    .array(z.enum(LEAKAGE_KINDS))
    .nullable()
    .transform((kinds) => (kinds && kinds.length > 0 ? kinds : null)),
})

const hotel = {
  type: 'string',
  description:
    'A hotel name from the list of hotels this person can see, "All hotels", or "" for the hotel in view.',
}
const period = {
  type: 'string',
  enum: [...ASK_PERIODS],
  description: 'A named period in business dates, or "dates" with from and to.',
}
const date = { type: 'string', description: 'YYYY-MM-DD with period "dates", otherwise ""' }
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
      "Occupancy, rooms sold, room revenue, average room price (ADR), room revenue per room (RevPAR), total revenue per room (TRevPAR) and total revenue from closed days, with the same dates last year. breakdown: revenue by department (rooms, food, drink, …) and room revenue by channel. bookingSite: the hotel's own booking site's room nights, room revenue and bookings made against every channel (Vento doesn't count site visits).",
    inputSchema: strict(periodProperties),
  },
  {
    name: 'bookings_ahead',
    description:
      'Room nights, occupancy and room revenue on the books from tonight for the next 7, 30, 60 or 90 nights. forwardLook: the next 30, 60 and 90 nights against the same nights last year as the books stood then (pace), where kept.',
    inputSchema: strict({ hotel, nights: { type: 'integer', enum: [7, 30, 60, 90] } }),
  },
  {
    name: 'discounts_and_voids',
    description:
      "Discounts, voids, comps, rates lowered and refunds: totals by kind, by staff member and by hotel, and the largest (up to three months). roomChecks: sleepers (vacant at the front desk, found occupied) and skippers (the reverse) found by room checks in the period by hotel, open or resolved, the open ones oldest first, and today's floor checks sent and late.",
    inputSchema: strict({
      ...periodProperties,
      kinds: {
        type: 'array',
        items: { type: 'string', enum: [...LEAKAGE_KINDS] },
        description: 'Only these kinds; [] for all',
      },
    }),
  },
  {
    name: 'today_at_hotel',
    description:
      "Today's arrivals, departures, rooms in house and rooms out of order at each hotel. housekeeping: rooms clean, dirty, inspected and out of order now, each room out of order with its reason and since when, rooms done by each attendant today. guestChats: WhatsApp and Instagram chats waiting for a reply, nobody handling, the longest wait. lostAndFound: items not yet claimed, the oldest, ID documents, due to return or dispose.",
    inputSchema: strict({ hotel }),
  },
  // The whole hotel (brick 1e).
  {
    name: 'reservations_summary',
    description:
      'New bookings, cancellations and no-shows in a period by channel, average stay (nights) and average booking lead time (days). deposits: deposits due now and past their due time, no-shows in the period with penalties charged or waived, deposits held now and deposits kept as revenue after a no-show or cancellation.',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'rooms_and_prices',
    description:
      "Rooms left per room type for each of the next 14 nights, and tonight's price per room type and rate plan. channelSync: whether updates to the OTAs are up to date or failing, the last success, failed or waiting updates in the last 7 days with the kind of error, and OTA bookings that need a look.",
    inputSchema: strict({ hotel }),
  },
  {
    name: 'maintenance_jobs',
    description:
      'Open maintenance jobs by priority and age, the oldest open first, and jobs closed in the period. power: grid, generator and solar for the period by hotel from the power log, with diesel used and bought and what the diesel bought cost.',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'restaurant_and_bar',
    description:
      'Food and drink revenue before taxes on closed days (as the Revenue report: restaurant and bar bills charged to rooms, food charged at the desk, breakfast in room rates); restaurant and bar bills settled in a period by outlet before taxes, best and worst sellers, bills open now and room-service orders. minibar: minibar charged to rooms in the period, and late minibar charges after check-out (open, collected, written off).',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'stores_and_orders',
    description:
      'Stock items below their reorder level, stock value by store, requisitions waiting to approve or issue, and purchase orders due.',
    inputSchema: strict({ hotel }),
  },
  {
    name: 'money_and_audit',
    description:
      "Money in by payment method for a period, supplier bills to pay and when due, payments not yet matched to the bank, and the days night audit has or has not closed. tax: each tax return for the month of the period's last day (VAT, consumption tax, service charge, WHT and the rest), per company: amount due, filed or paid, what is left and the due date.",
    inputSchema: strict(periodProperties),
  },
  {
    name: 'staff_today',
    description:
      "Staff on the roster today and on duty now, staff on leave this week, and the last payroll's total cost per company.",
    inputSchema: strict({ hotel }),
  },
  {
    name: 'daily_exceptions',
    description:
      "The owner's daily report's exceptions for a day (up to a week): counts and naira by kind (cash differences, reprints, voids, …), late check-outs charged and room moves. waitingForYourApproval: requests waiting for this person to approve now, by kind, oldest first.",
    inputSchema: strict(periodProperties),
  },
  {
    name: 'profit_and_loss',
    description:
      'Sales, costs and profit (earned and incurred, not cash) for a period, by hotel and in total, with the same dates last year, from the books as the Finance overview reads them. notComplete lists why the figures are not the final profit yet (books posted only to a date, sales in Suspense, no wages or no cost of food posted): say so with the figure.',
    inputSchema: strict(periodProperties),
  },
  {
    name: 'companies_and_agents',
    description:
      "The companies and travel agents that brought the most room nights, bookings and room revenue before taxes in a period, with each agent's commission %. owedOnCityLedger: what companies owe on the city ledger now, how much is past their terms or over 90 days.",
    inputSchema: strict(periodProperties),
  },
  // Who changed one booking or bill (brick 1g).
  {
    name: 'record_history',
    description:
      'Who changed one booking or bill, and when: its activity newest first, with what changed, by which staff member and the reason. reference: a booking confirmation number (VI-2611-0405), a folio number (VI-2611-0405-A) or a restaurant bill number (with its hotel).',
    inputSchema: strict({
      reference: {
        type: 'string',
        description: 'The booking or bill number as the person gave it.',
      },
      hotel,
    }),
  },
  // How to do things in Vento (brick 1f): the help centre's articles, no figures; brick 1g adds
  // what's new in Vento and how to reach Vento's support.
  {
    name: 'vento_help',
    description:
      "About Vento itself. topic how_to: Vento's help articles for how-to questions (\"How do I move a guest to another room?\"): the two or three that best match, among those this person may use, each with its title, its help centre section, the steps and the page; notForThisPerson: better matches they can't use (module not switched on, or their role doesn't open it), titles only. topic whats_new: the latest changes to Vento. topic support: how to contact Vento's support team, also for the group's subscription, plan, price or invoices.",
    inputSchema: strict({
      query: {
        type: 'string',
        description:
          'The task in a few words, e.g. "move a guest to another room" or "payroll"; "" for whats_new and support.',
      },
      topic: { type: 'string', enum: ['how_to', 'whats_new', 'support'] },
    }),
  },
]

type Run = (ctx: ToolContext, input: unknown) => Promise<ToolOutput>

const scoped = (ctx: ToolContext, named: string | null) => scopeOf(ctx.visible, ctx.inView, named)
const datesOf = (
  ctx: ToolContext,
  scope: ReturnType<typeof scoped>,
  i: z.output<typeof periodInput>,
) => periodOf(scope.hotels, i.period, { from: i.from, to: i.to }, ctx.today)

type Scoped = ReturnType<typeof scoped>
type Period = ReturnType<typeof datesOf>
const withHotel =
  (tool: (ctx: ToolContext, scope: Scoped) => Promise<ToolOutput>): Run =>
  async (ctx, raw) =>
    tool(ctx, scoped(ctx, hotelInput.parse(raw).hotel))
const withPeriod =
  (tool: (ctx: ToolContext, scope: Scoped, period: Period) => Promise<ToolOutput>): Run =>
  async (ctx, raw) => {
    const input = periodInput.parse(raw)
    const scope = scoped(ctx, input.hotel)
    return tool(ctx, scope, datesOf(ctx, scope, input))
  }

// Why a call failed, in words for the model, or null for a fault that isn't the person's access.
function problemOf(error: unknown): string | null {
  if (error instanceof ScopeProblem) return error.message
  if (error instanceof z.ZodError) return 'The tool input was not valid.'
  // A permission the person lacks, or a hotel outside their access.
  if (error instanceof ORPCError && ['FORBIDDEN', 'NOT_FOUND'].includes(error.code)) {
    return error.code === 'NOT_FOUND' ? "You don't have access to that hotel." : error.message
  }
  return null
}

// Several pages behind one tool, as a request can carry only 16 strict tools before the API calls
// the grammar too large (live, Dec 2026: 18 refused, 17 passed). The main part answers as before;
// each added part sits under its own key. Every part keeps its page's own switch and guard: a part
// the person can't see carries its reason instead of figures, and the call fails only when all do.
function withParts(main: Run, added: Record<string, Run>): Run {
  return async (ctx, raw) => {
    const settle = (run: Run) =>
      run(ctx, raw).then(
        (result) => ({ result, error: null }),
        (error: unknown) => {
          if (problemOf(error) === null) throw error
          return { result: null, error }
        },
      )
    const [first, ...rest] = await Promise.all([main, ...Object.values(added)].map(settle))
    if (!first) throw new Error('withParts runs the main part')
    if (!first.result && rest.every((r) => !r.result)) throw first.error
    const words = (part: { result: ToolOutput | null; error: unknown }) =>
      part.result ? part.result.output : { error: problemOf(part.error) }
    const keys = Object.keys(added)
    return {
      output: {
        ...(words(first) as object),
        ...Object.fromEntries(rest.map((part, i) => [keys[i], words(part)])),
      },
      // An added part closed or with nothing to show offers no page for it.
      links: [
        ...(first.result?.links ?? []),
        ...rest.flatMap((part) => (part.result && !part.result.empty ? part.result.links : [])),
      ],
    }
  }
}

const RUNS: Record<string, Run> = {
  // The revenue breakdown joined room figures (brick 1f) to free a tool for help: same dates,
  // same Analytics page, one read.
  room_figures: withParts(withPeriod(roomFigures), {
    bookingSite: withPeriod(bookingSitePerformance),
  }),
  bookings_ahead: async (ctx, raw) => {
    const input = booksInput.parse(raw)
    return bookingsAhead(ctx, scoped(ctx, input.hotel), input.nights)
  },
  discounts_and_voids: withParts(
    async (ctx, raw) => {
      const input = leakageInput.parse(raw)
      const scope = scoped(ctx, input.hotel)
      return discountsAndVoids(ctx, scope, datesOf(ctx, scope, input), input.kinds)
    },
    { roomChecks: withPeriod(roomChecksFound) },
  ),
  // Brick 1g: housekeeping (formerly housekeeping_now) joined today at the hotel to free a tool
  // for record_history: both are the rooms now, and both count rooms out of order.
  today_at_hotel: withParts(withHotel(todayAtHotel), {
    housekeeping: withHotel(housekeepingNow),
    guestChats: withHotel(guestChatsWaiting),
    lostAndFound: withHotel(lostAndFoundNow),
  }),
  reservations_summary: withParts(withPeriod(reservationsSummary), {
    deposits: withPeriod(depositsAndNoShows),
  }),
  rooms_and_prices: withParts(withHotel(roomsAndPrices), { channelSync: withHotel(channelSync) }),
  maintenance_jobs: withParts(withPeriod(maintenanceJobs), {
    power: withPeriod(powerAndGenerator),
  }),
  restaurant_and_bar: withParts(withPeriod(restaurantAndBar), {
    minibar: withPeriod(minibarCharges),
  }),
  stores_and_orders: withHotel(storesAndOrders),
  money_and_audit: withParts(withPeriod(moneyAndAudit), { tax: withPeriod(taxOwed) }),
  staff_today: withHotel(staffToday),
  daily_exceptions: withParts(withPeriod(dailyExceptions), {
    waitingForYourApproval: withHotel(approvalsWaiting),
  }),
  profit_and_loss: withPeriod(profitAndLossOf),
  companies_and_agents: withParts(withPeriod(companiesAndAgents), {
    owedOnCityLedger: withHotel(companyBalances),
  }),
  record_history: recordHistory,
  vento_help: ventoHelp,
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
      const problem = problemOf(error)
      if (problem === null) throw error
      return { output: { error: problem }, isError: true }
    }
  }
}
