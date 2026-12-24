// The scripted Ask Vento model (decision 0045): answers the demo's three sample questions, the
// follow-up "And last month?", "Which rooms are out of order?" and "Any stock running low?" by
// calling the same tools Claude would, so the figures are real; "How can I fill January?" gets
// bookings ahead with a fixed suggestion built from them (brick 1e); anything else gets the "can't
// answer" reply. Brick 1f: "Do we have …?" and "Can I use …?" are answered from the context's
// switched-on lines alone, and "How do I …?" from the help tool's first article. Tests, local
// development and the demo need no key. Tests may set `script` to play anything else (a refusal, a slow answer, a tool call with
// another hotel).
import { ASK_VENTO_CANT_ANSWER, ASK_VENTO_NO_HELP } from '@vento/shared'
import type {
  AskVentoModel,
  AskVentoOptions,
  AskVentoReply,
  AskVentoRequest,
  ToolHandler,
} from './provider.ts'

export type AskVentoScript = (
  request: AskVentoRequest,
  tools: ToolHandler,
  options: AskVentoOptions,
) => Promise<AskVentoReply>

const USAGE = { inputTokens: 1500, outputTokens: 90 }

type Named = { name: string; count: number; amount: string | null }
type Figures = {
  hotels: string
  dates: string
  hasFigures: boolean
  note?: string
  occupancy?: string | null
  roomsSold?: number
  roomRevenue?: string | null
  averageRoomPrice?: string | null
  totalRevenue?: string | null
}
type Leakage = {
  hotels: string
  dates: string
  count: number
  total: string | null
  byPerson: Named[]
}
type Owed = {
  hotels: string
  companiesOwing: number
  totalOwed: string | null
  pastTheirTerms: string | null
  companies: { company: string; owes: string | null }[]
}
type Problem = { error: string }

const isProblem = (output: unknown): output is Problem =>
  typeof output === 'object' && output !== null && 'error' in output
const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

async function roomFigures(
  tools: ToolHandler,
  period: 'yesterday' | 'last_month',
): Promise<string> {
  const { output } = await tools('room_figures', { hotel: null, period, from: null, to: null })
  if (isProblem(output)) return output.error
  const f = output as Figures
  if (!f.hasFigures) return `No closed figures for ${f.dates} at ${f.hotels} yet.`
  return `${cap(f.dates)} at ${f.hotels}: occupancy ${f.occupancy ?? '—'}, ${f.roomsSold} rooms sold, room revenue ${f.roomRevenue} at an average room price of ${f.averageRoomPrice ?? '—'}. Total revenue was ${f.totalRevenue}.`
}

async function discounts(tools: ToolHandler): Promise<string> {
  const { output } = await tools('discounts_and_voids', {
    hotel: null,
    period: 'this_month',
    from: null,
    to: null,
    kinds: ['discount'],
  })
  if (isProblem(output)) return output.error
  const l = output as Leakage
  if (l.count === 0) return `No discounts at ${l.hotels} in ${l.dates}.`
  const people = l.byPerson
    .slice(0, 3)
    .map((p) => `${p.name} ${p.amount} (${times(p.count)})`)
    .join(', ')
  return `Discounts at ${l.hotels} in ${l.dates}: ${l.total} over ${times(l.count)}. By person: ${people}.`
}

async function owed(tools: ToolHandler): Promise<string> {
  const result = await tools('companies_and_agents', {
    hotel: null,
    period: 'this_month',
    from: null,
    to: null,
  })
  const output = (result.output as { owedOnCityLedger?: unknown }).owedOnCityLedger ?? result.output
  if (isProblem(output)) return output.error
  const o = output as Owed
  if (o.companiesOwing === 0) return `No company owes anything at ${o.hotels}.`
  const largest = o.companies
    .slice(0, 3)
    .map((c) => `${c.company} ${c.owes}`)
    .join(', ')
  return `${o.companiesOwing} ${o.companiesOwing === 1 ? 'company owes' : 'companies owe'} ${o.totalOwed}, of which ${o.pastTheirTerms} is past their terms. Largest: ${largest}.`
}

type Rooms = {
  hotels: {
    hotel: string
    outOfOrder: number
    outOfOrderRooms: { room: string; reason: string | null; since: string | null }[]
  }[]
}
type Stock = {
  hotels: {
    hotel: string
    itemsBelowReorder: number
    belowReorder: { item: string; store: string }[]
  }[]
}
type Books = { occupancy: string | null; roomNightsBooked: number; roomNightsAvailable: number }

async function outOfOrder(tools: ToolHandler): Promise<string> {
  // Housekeeping is a part of today at the hotel (brick 1g).
  const result = await tools('today_at_hotel', { hotel: '' })
  const output = (result.output as { housekeeping?: unknown }).housekeeping ?? result.output
  if (isProblem(output)) return output.error
  const lines = (output as Rooms).hotels.map((h) =>
    h.outOfOrder === 0
      ? `No rooms out of order at ${h.hotel}.`
      : `${h.hotel}: ${h.outOfOrder} out of order (${h.outOfOrderRooms
          .map(
            (r) =>
              `room ${r.room}${r.reason ? `, ${r.reason}` : ''}${r.since ? ` since ${r.since}` : ''}`,
          )
          .join('; ')}).`,
  )
  return lines.join(' ') || 'No hotels to look at.'
}

async function lowStock(tools: ToolHandler): Promise<string> {
  const { output } = await tools('stores_and_orders', { hotel: '' })
  if (isProblem(output)) return output.error
  const lines = (output as Stock).hotels.map((h) =>
    h.itemsBelowReorder === 0
      ? `Nothing is below its reorder level at ${h.hotel}.`
      : `${h.hotel}: ${h.itemsBelowReorder} ${h.itemsBelowReorder === 1 ? 'item is' : 'items are'} below the reorder level (${h.belowReorder
          .slice(0, 3)
          .map((i) => `${i.item} in ${i.store}`)
          .join(', ')}).`,
  )
  return lines.join(' ') || 'No hotels to look at.'
}

// The fixed advice: built on the occupancy the tool gave, never a figure of its own.
async function fillJanuary(tools: ToolHandler): Promise<{ text: string; suggestions: string[] }> {
  const { output } = await tools('bookings_ahead', { hotel: '', nights: 90 })
  if (isProblem(output)) return { text: output.error, suggestions: [] }
  const b = output as Books
  return {
    text: `For the next 90 nights you have ${b.roomNightsBooked} of ${b.roomNightsAvailable} room nights booked, occupancy ${b.occupancy ?? '—'}.`,
    suggestions: [
      `With ${b.roomNightsBooked} of ${b.roomNightsAvailable} room nights booked over the next 90 nights, consider a January rate for companies and a midweek offer on your booking site, and remind past guests on WhatsApp.`,
    ],
  }
}

// "How can I fill January?" asks for advice, not steps.
const HOW_TO = /^\s*how (do|should) (i|we)\b|^\s*how to\b/i
const AVAILABILITY = /^\s*(do we have|have we got|can (i|we) use|is .+ switched on)\b/i

const keyWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 3)
    .map((w) => w.replace(/s$/, ''))

// The module the question names, among the context's lines (the most words in common wins).
function moduleNamed(question: string, labels: readonly string[]): string | null {
  const asked = new Set(keyWords(question))
  let best: { label: string; hits: number } | null = null
  for (const label of labels) {
    const hits = keyWords(label).filter((w) => asked.has(w)).length
    if (hits > 0 && (!best || hits > best.hits)) best = { label, hits }
  }
  return best?.label ?? null
}

const lineOf = (context: string, name: string) =>
  (new RegExp(`^${name}: (.*)\\.$`, 'm').exec(context)?.[1] ?? '')
    .split(', ')
    .filter((label) => label && label !== 'none')

// From the context only: no tool decides whether a module is on.
async function availability(request: AskVentoRequest, tools: ToolHandler): Promise<string> {
  const on = lineOf(request.context, 'Switched on for this group')
  const off = lineOf(request.context, 'Not switched on')
  const named = moduleNamed(request.question, [...on, ...off])
  if (!named) return ASK_VENTO_CANT_ANSWER
  if (off.includes(named)) {
    return `No, ${named} isn't switched on for your group. The Vento team can switch it on.`
  }
  // Only for the page link under the answer.
  await tools('vento_help', { query: named })
  return `Yes, ${named} is switched on for your group.`
}

type Help = {
  articles: { title: string; steps: string }[]
  notForThisPerson?: { title: string; why: string }[]
}

async function howTo(request: AskVentoRequest, tools: ToolHandler): Promise<string> {
  const query = request.question.replace(HOW_TO, '').replace(/\?\s*$/, '')
  const { output } = await tools('vento_help', { query })
  if (isProblem(output)) return output.error
  const help = output as Help
  const [first] = help.articles
  const [hidden] = help.notForThisPerson ?? []
  if (!first) return hidden ? `${hidden.title}: ${hidden.why}.` : ASK_VENTO_NO_HELP
  const steps = first.steps.split('\n').filter(Boolean).slice(0, 3).join(' ')
  return `${first.title}. ${steps}`
}

async function play(request: AskVentoRequest, tools: ToolHandler): Promise<AskVentoReply> {
  const q = request.question
  if (HOW_TO.test(q) || AVAILABILITY.test(q)) {
    const text = HOW_TO.test(q) ? await howTo(request, tools) : await availability(request, tools)
    return { kind: 'text', text, suggestions: [], usage: USAGE, model: 'mock' }
  }
  if (/fill january/i.test(q)) {
    return { kind: 'text', ...(await fillJanuary(tools)), usage: USAGE, model: 'mock' }
  }
  const text = /out of order/i.test(q)
    ? await outOfOrder(tools)
    : /stock|running low/i.test(q)
      ? await lowStock(tools)
      : /last month/i.test(q)
        ? await roomFigures(tools, 'last_month')
        : /yesterday|how did we do/i.test(q)
          ? await roomFigures(tools, 'yesterday')
          : /discount/i.test(q)
            ? await discounts(tools)
            : /\bowe|owing|debt/i.test(q)
              ? await owed(tools)
              : ASK_VENTO_CANT_ANSWER
  return { kind: 'text', text, suggestions: [], usage: USAGE, model: 'mock' }
}

export class MockAskVentoModel implements AskVentoModel {
  readonly name = 'mock'
  // Every request it was given, for tests that check what reaches a model.
  readonly requests: AskVentoRequest[] = []
  script: AskVentoScript | null = null

  answer(request: AskVentoRequest, tools: ToolHandler, options: AskVentoOptions) {
    this.requests.push(request)
    return this.script ? this.script(request, tools, options) : play(request, tools)
  }
}
