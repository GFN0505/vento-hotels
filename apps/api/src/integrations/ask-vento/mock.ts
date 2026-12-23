// The scripted Ask Vento model (decision 0045): answers the demo's three sample questions, and the
// follow-up "And last month?", by calling the same tools Claude would, so the figures are real, and
// gives the "can't answer" reply to anything else. Tests, local development and the demo need no
// key. Tests may set `script` to play anything else (a refusal, a slow answer, a tool call with
// another hotel).
import { ASK_VENTO_CANT_ANSWER } from '@vento/shared'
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
  const { output } = await tools('company_balances', { hotel: null })
  if (isProblem(output)) return output.error
  const o = output as Owed
  if (o.companiesOwing === 0) return `No company owes anything at ${o.hotels}.`
  const largest = o.companies
    .slice(0, 3)
    .map((c) => `${c.company} ${c.owes}`)
    .join(', ')
  return `${o.companiesOwing} ${o.companiesOwing === 1 ? 'company owes' : 'companies owe'} ${o.totalOwed}, of which ${o.pastTheirTerms} is past their terms. Largest: ${largest}.`
}

async function play(request: AskVentoRequest, tools: ToolHandler): Promise<AskVentoReply> {
  const q = request.question
  const text = /last month/i.test(q)
    ? await roomFigures(tools, 'last_month')
    : /yesterday|how did we do/i.test(q)
      ? await roomFigures(tools, 'yesterday')
      : /discount/i.test(q)
        ? await discounts(tools)
        : /\bowe|owing|debt/i.test(q)
          ? await owed(tools)
          : ASK_VENTO_CANT_ANSWER
  return { kind: 'text', text, usage: USAGE, model: 'mock' }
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
