// The mock booking assistant (decision 0011): plays the same tool loop as Claude from simple rules
// on the guest's words, so tests, local development and the demo run without a key and give the
// same answer every time. A hand-over ask (a discount, a group, a complaint, a person, a payment
// problem) calls hand_over; dates call check_availability and build_booking_link and quote only
// what the tool returned; anything else asks for dates. Tests may set `script` to play anything
// else (an invented price, a refusal, an error, a slow reply).
import { stayDatesWords } from '@vento/shared'
import { FACTS_HEADING } from './prompt-parts.ts'
import type { AssistantModel, AssistantReply, AssistantRequest, ToolHandler } from './provider.ts'

export type MockScript = (
  request: AssistantRequest,
  tools: ToolHandler,
  options: { signal: AbortSignal; maxRounds: number },
) => Promise<AssistantReply>

const USAGE = { inputTokens: 1200, outputTokens: 80 }

const HANDOVER_WORDS: [string, RegExp][] = [
  ['discount', /\b(discount|cheaper|reduce|last price|best price|instead)\b|₦\s?\d+\s?k\b/i],
  [
    'group',
    /\b(wedding|conference|event|party|group)\b|\b([5-9]|\d{2,})\s*(people|guests|rooms|persons)\b/i,
  ],
  ['complaint', /\b(complain|complaint|dirty|rude|refund|disappointed|terrible)\b/i],
  ['asked_for_person', /\b(human|real person|manager|call me|speak to|agent)\b|^\s*stop\s*$/i],
  ['payment', /\b(debited|payment failed|transfer failed|paid but|charged twice)\b/i],
]

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const iso = (date: Date) => date.toISOString().slice(0, 10)
const plusDays = (date: string, n: number) => {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + n)
  return iso(at)
}

// The first date after `today` on that weekday (today itself counts for "this").
function nextWeekday(today: string, weekday: number): string {
  const at = new Date(`${today}T00:00:00Z`)
  const ahead = (weekday - at.getUTCDay() + 7) % 7
  return plusDays(today, ahead)
}

// "20–22 Dec", "20 to 22 Dec", "2026-12-20 to 2026-12-22", "this weekend", "next Tuesday".
export function datesIn(
  text: string,
  today: string,
): { arrival: string; departure: string } | null {
  const isoPair = text.match(/(\d{4}-\d{2}-\d{2})\s*(?:to|-|–|until)\s*(\d{4}-\d{2}-\d{2})/)
  if (isoPair?.[1] && isoPair[2]) return { arrival: isoPair[1], departure: isoPair[2] }
  const range = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|to|until)\s*(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*/i,
  )
  if (range?.[1] && range[2] && range[3]) {
    const month = MONTHS.indexOf(range[3].toLowerCase())
    if (month >= 0) {
      let year = Number(today.slice(0, 4))
      const day = (d: string) =>
        `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(d)).padStart(2, '0')}`
      if (day(range[1]) < today) year += 1
      return { arrival: day(range[1]), departure: day(range[2]) }
    }
  }
  if (/\bweekend\b|friday to sunday/i.test(text)) {
    const friday = nextWeekday(today, 5)
    return { arrival: friday, departure: plusDays(friday, 2) }
  }
  const named = text.match(/\bnext\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)
  if (named?.[1]) {
    const arrival = nextWeekday(plusDays(today, 1), DAYS.indexOf(named[1].toLowerCase()))
    return { arrival, departure: plusDays(arrival, 1) }
  }
  return null
}

const adultsIn = (text: string) => {
  const found = text.match(/\b(\d{1,2})\s*(adults?|people|persons|guests)\b/i)
  return found?.[1] ? Math.min(10, Math.max(1, Number(found[1]))) : 2
}

// The guest's messages since the hotel last wrote: one answer covers them all.
function latestAsk(request: AssistantRequest): string {
  const lines: string[] = []
  for (let i = request.history.length - 1; i >= 0; i--) {
    const message = request.history[i]
    if (message?.role !== 'guest') break
    lines.unshift(message.text)
  }
  return lines.join('\n')
}

// A line of the hotel's facts mentioning the word ("Parking: free, 40 cars"), never the rules.
function factAbout(request: AssistantRequest, words: RegExp): string | null {
  const facts = request.instructions.split(FACTS_HEADING)[1] ?? ''
  const line = facts.split('\n').find((l) => words.test(l))
  return line?.trim().replace(/^-\s*/, '') || null
}

type Quote = {
  roomTypes: {
    name: string
    roomsLeft: number
    plans: { name: string; meals: string | null; totalText: string; bookable: boolean }[]
  }[]
  nights: number
}

function quoteWords(quote: Quote, adults: number): string | null {
  const offers = quote.roomTypes
    .filter((type) => type.roomsLeft > 0)
    .flatMap((type) =>
      type.plans
        .filter((plan) => plan.bookable)
        .slice(0, 1)
        .map((plan) => `${type.name}, ${plan.meals ?? 'room only'}: ${plan.totalText}`),
    )
    .slice(0, 3)
  if (offers.length === 0) return null
  const nights = `${quote.nights} night${quote.nights === 1 ? '' : 's'}`
  return `For ${nights}, ${adults} adult${adults === 1 ? '' : 's'}: ${offers.join('; ')}. All taxes included.`
}

async function play(request: AssistantRequest, tools: ToolHandler): Promise<AssistantReply> {
  const done = (text: string): AssistantReply => ({
    kind: 'text',
    text,
    usage: USAGE,
    model: 'mock',
  })
  const ask = latestAsk(request)
  const reasons = HANDOVER_WORDS.filter(([, words]) => words.test(ask)).map(([reason]) => reason)
  if (reasons.length > 0) {
    for (const reason of reasons) await tools('hand_over', { reason })
    return { kind: 'stopped', usage: USAGE, model: 'mock' }
  }
  const today = request.context.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? iso(new Date())
  const dates = datesIn(ask, today)
  if (dates) {
    const adults = adultsIn(ask)
    const party = { ...dates, adults, children: 0 }
    const quoted = await tools('check_availability', { ...party, rooms: null })
    if (quoted.stop) return { kind: 'stopped', usage: USAGE, model: 'mock' }
    // Round 2 N12: dates that passed, or a year the guest didn't say: ask, as the tool says.
    const asked = (quoted.output as { question?: string }).question
    if (asked) return done(`${asked} Tell me the dates and I will check what is free.`)
    const year = (quoted.output as { year?: string }).year
    const quotedWords = quoteWords(quoted.output as Quote, adults)
    // Another year's dates: said with the year, as the tool asks.
    const words =
      quotedWords && year
        ? `${stayDatesWords(dates.arrival, dates.departure)}. ${quotedWords}`
        : quotedWords
    if (!words) {
      return done(
        'Sorry, we have no rooms free for those dates. Shall I pass this chat to the team to help?',
      )
    }
    const link = await tools('build_booking_link', { ...party, roomTypeId: null, ratePlanId: null })
    if (link.stop) return { kind: 'stopped', usage: USAGE, model: 'mock' }
    const { url } = link.output as { url: string }
    return done(`${words} Book here and the dates are filled in: ${url}`)
  }
  if (/check.?in|check.?out/i.test(ask)) {
    const fact = factAbout(request, /^Check-in/i)
    if (fact) return done(`${fact}.`)
  }
  for (const topic of [/parking/i, /airport|pickup/i, /pool/i, /direction|where is|located/i]) {
    if (topic.test(ask)) {
      const fact = factAbout(request, topic)
      if (fact) return done(fact)
    }
  }
  return done(
    'Which dates are you looking at, and for how many guests? I will check what is free and send you the prices, all taxes included.',
  )
}

export class MockAssistantModel implements AssistantModel {
  readonly name = 'mock'
  // Every request it was given, for tests that check what reaches a model.
  readonly requests: AssistantRequest[] = []
  // Tests: play this instead of the rules, until cleared.
  script: MockScript | null = null

  reply(
    request: AssistantRequest,
    tools: ToolHandler,
    options: { signal: AbortSignal; maxRounds: number },
  ): Promise<AssistantReply> {
    this.requests.push(request)
    return this.script ? this.script(request, tools, options) : play(request, tools)
  }
}
