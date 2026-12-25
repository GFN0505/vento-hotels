// Ask Vento history for the Vento admin's usage page (spec: stage-6-vento-admin.md, "Ask Vento
// usage"): the last 30 Lagos days of questions from Adaeze, Tunde and Kunle on Haiku 5.5, mostly
// answered, a few it couldn't answer, one refused and two that timed out, and a day three days ago
// when Tunde reached the group's daily limit. Written straight to the table, since no model runs in
// the seed; each answer says it's demo history. Runs once per group: a group with any question is
// left as it is.
import {
  ASK_VENTO_DAILY_QUESTIONS_DEFAULT,
  ASK_VENTO_SAMPLES,
  addDays,
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  instantAt,
  newId,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { askVentoQuestions } from '../db/schema/ask-vento.ts'
import type { Tx } from './once.ts'

const QUESTIONS = [
  ...ASK_VENTO_SAMPLES,
  'Occupancy at Victoria Island this week',
  'Which hotel made the most money last month?',
  'Voids at the Calabash restaurant this month',
  'How much diesel did we use yesterday?',
] as const

const DEMO_ANSWER = 'Demo history from the seed: the answer itself was not kept.'

export const ASK_VENTO_USAGE_TRY_IT = [
  'Ask Vento usage: in the Vento admin (http://localhost:5181) as seyi@vento.example, open Ask Vento usage. Kora Hotels Group shows its questions over the last 7 days with answered, couldn’t answer, refused and failed, tokens in and out, and the cost in dollars and naira; change the period to Today, 30 days or This month. Open the group: Tunde Bello is busiest, and 30 days shows one day the daily limit was reached. No question text appears anywhere',
]

type People = { adaeze: string; tunde: string; kunle: string }

function outcomeOf(n: number) {
  if (n === 17) return 'refused' as const
  if (n === 29 || n === 61) return 'timeout' as const
  if (n % 9 === 4) return 'cant_answer' as const
  return 'answered' as const
}

export async function seedAskVentoUsage(
  tx: Tx,
  context: { organizationId: string; people: People; now?: Date },
): Promise<string[]> {
  const [existing] = await tx
    .select({ id: askVentoQuestions.id })
    .from(askVentoQuestions)
    .where(eq(askVentoQuestions.organizationId, context.organizationId))
    .limit(1)
  if (existing) return ASK_VENTO_USAGE_TRY_IT

  const now = context.now ?? new Date()
  const today = calendarDateIn(DEFAULT_TIME_ZONE, now)
  const rows: (typeof askVentoQuestions.$inferInsert)[] = []
  let n = 0
  const ask = (memberId: string, at: Date) => {
    const id = newId()
    n += 1
    const outcome = outcomeOf(n)
    rows.push({
      id,
      organizationId: context.organizationId,
      memberId,
      conversationId: id,
      propertyId: null,
      question: QUESTIONS[n % QUESTIONS.length] ?? 'How did we do yesterday?',
      answer: DEMO_ANSWER,
      model: 'claude-haiku-5-5',
      inputTokens: outcome === 'timeout' ? 2100 : 3800 + ((n * 137) % 2500),
      outputTokens: outcome === 'timeout' ? 0 : 180 + ((n * 53) % 260),
      outcome,
      createdAt: at,
      updatedAt: at,
    })
  }
  for (let ago = 29; ago >= 1; ago -= 1) {
    const day = addDays(today, -ago)
    const start = instantAt(day, '08:30', DEFAULT_TIME_ZONE).getTime()
    const counts: [string, number][] = [
      [context.people.adaeze, (ago % 3) + 1],
      // Three days ago Tunde asks right up to the limit.
      [context.people.tunde, ago === 3 ? ASK_VENTO_DAILY_QUESTIONS_DEFAULT : (ago % 4) + 2],
      [context.people.kunle, ago % 2],
    ]
    let minute = 0
    for (const [memberId, count] of counts) {
      for (let i = 0; i < count; i += 1) {
        minute += 6
        ask(memberId, new Date(start + minute * 60_000))
      }
    }
  }
  // Two from Adaeze earlier today, so Today isn't empty.
  // Never before today's Lagos midnight, whenever the seed runs.
  const todayStart = instantAt(today, '00:01', DEFAULT_TIME_ZONE).getTime()
  for (const hoursAgo of [2, 1]) {
    ask(context.people.adaeze, new Date(Math.max(now.getTime() - hoursAgo * 3_600_000, todayStart)))
  }
  await tx.insert(askVentoQuestions).values(rows)
  return ASK_VENTO_USAGE_TRY_IT
}
