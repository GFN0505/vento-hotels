// Ask Vento usage for the Vento admin (spec: docs/specs/stage-6-vento-admin.md, "Ask Vento usage"):
// per group and in total, questions by outcome, tokens and an estimated cost, the days someone hit
// the daily limit and the busiest people. Counts only: never a question, an answer or a figure the
// tools returned, since they can carry a hotel's business. Questions still with the model
// (`pending`) are left out until they end.

import { ORPCError } from '@orpc/server'
import {
  ASK_VENTO_DAILY_QUESTIONS_DEFAULT,
  addDays,
  type CalendarDate,
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  dec,
  type PageQuery,
  pageOffset,
  toAmount,
  toPage,
} from '@vento/shared'
import type {
  GroupUsageDetail,
  UsageGroupRow,
  UsagePeriod,
  UsagePerson,
  UsageTotals,
} from '@vento/shared/admin'
import { type SQL, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { AI_MODEL_PRICES, type ModelPrice } from './ai-prices.ts'

export type UsageSettings = {
  // Naira per US dollar (ADMIN_USD_NGN_RATE), or null when the setting is empty.
  usdNgnRate: string | null
  prices?: Readonly<Record<string, ModelPrice>>
}

// The period's first and last Lagos day, today included.
export function usageRange(period: UsagePeriod, now: Date = new Date()) {
  const to = calendarDateIn(DEFAULT_TIME_ZONE, now)
  const from: CalendarDate =
    period === 'today'
      ? to
      : period === '7d'
        ? addDays(to, -6)
        : period === '30d'
          ? addDays(to, -29)
          : `${to.slice(0, 7)}-01`
  return { period, from, to }
}

function rangeOf(period: UsagePeriod, settings: UsageSettings) {
  const prices = settings.prices ?? AI_MODEL_PRICES
  return {
    ...usageRange(period),
    usdNgnRate: settings.usdNgnRate,
    prices: Object.entries(prices)
      .filter(([model]) => model !== 'mock')
      .map(([model, price]) => ({ model, ...price })),
  }
}

// On created_at itself (not its Lagos date) so the (organization_id, created_at) and created_at
// indexes serve it.
function inRange(from: CalendarDate, to: CalendarDate): SQL {
  return sql`q.outcome <> 'pending'
    and q.created_at >= (${from}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}
    and q.created_at < (${addDays(to, 1)}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}`
}

type ModelRow = {
  model: string
  questions: number
  answered: number
  cant_answer: number
  refused: number
  failed: number
  // Sums come back from Postgres as bigint text.
  input_tokens: number | string
  output_tokens: number | string
}

const COUNTS = sql`count(*)::int as questions,
  (count(*) filter (where q.outcome = 'answered'))::int as answered,
  (count(*) filter (where q.outcome = 'cant_answer'))::int as cant_answer,
  (count(*) filter (where q.outcome = 'refused'))::int as refused,
  (count(*) filter (where q.outcome in ('timeout', 'error')))::int as failed,
  coalesce(sum(q.input_tokens), 0)::int8 as input_tokens,
  coalesce(sum(q.output_tokens), 0)::int8 as output_tokens`

// Sums per model add up to the totals; the cost is worked out per model at its price and rounded
// once at the end.
export function totalsOf(rows: readonly ModelRow[], settings: UsageSettings): UsageTotals {
  const prices = settings.prices ?? AI_MODEL_PRICES
  let usd = dec('0')
  let priced = true
  const totals = {
    questions: 0,
    answered: 0,
    cantAnswer: 0,
    refused: 0,
    failed: 0,
    inputTokens: 0,
    outputTokens: 0,
  }
  for (const row of rows) {
    const input = Number(row.input_tokens)
    const output = Number(row.output_tokens)
    totals.questions += row.questions
    totals.answered += row.answered
    totals.cantAnswer += row.cant_answer
    totals.refused += row.refused
    totals.failed += row.failed
    totals.inputTokens += input
    totals.outputTokens += output
    const price = prices[row.model]
    if (!price) {
      priced = false
      continue
    }
    usd = usd
      .plus(dec(price.inputPerMillion).times(input).div(1_000_000))
      .plus(dec(price.outputPerMillion).times(output).div(1_000_000))
  }
  const rate = settings.usdNgnRate
  return {
    ...totals,
    // Dollars to 4 places: a question costs a fraction of a cent, which 2 places would hide.
    costUsd: priced ? usd.toDecimalPlaces(4).toFixed(4) : null,
    costNgn: priced && rate ? toAmount(usd.times(dec(rate))) : null,
  }
}

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Not found' })

// Every group with a question in the period, most questions first, and the total over all of them.
export async function listUsage(
  db: Database,
  settings: UsageSettings,
  query: PageQuery & { period: UsagePeriod },
) {
  const range = rangeOf(query.period, settings)
  const where = inRange(range.from, range.to)
  const [page, overall] = await Promise.all([
    db.execute<{ organization_id: string; group_name: string; total: number }>(sql`
      select q.organization_id::text, o.name as group_name, count(*) over ()::int as total
      from ask_vento_questions q
      join organizations o on o.id = q.organization_id
      where ${where}
      group by q.organization_id, o.name
      order by count(*) desc, o.name, q.organization_id
      limit ${query.pageSize} offset ${pageOffset(query)}`),
    db.execute<ModelRow>(sql`
      select q.model, ${COUNTS} from ask_vento_questions q where ${where} group by q.model`),
  ])
  const ids = page.rows.map((row) => row.organization_id)
  const perGroup = ids.length
    ? await db.execute<ModelRow & { organization_id: string }>(sql`
        select q.organization_id::text, q.model, ${COUNTS}
        from ask_vento_questions q
        where ${where} and q.organization_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
        group by q.organization_id, q.model`)
    : { rows: [] }
  const items: UsageGroupRow[] = page.rows.map((row) => ({
    organizationId: row.organization_id,
    groupName: row.group_name,
    ...totalsOf(
      perGroup.rows.filter((model) => model.organization_id === row.organization_id),
      settings,
    ),
  }))
  // Past the last page there are no rows to carry the total, so count apart.
  const total =
    page.rows[0]?.total ??
    (query.page > 1
      ? ((
          await db.execute<{ n: number }>(sql`
            select count(distinct q.organization_id)::int as n from ask_vento_questions q where ${where}`)
        ).rows[0]?.n ?? 0)
      : 0)
  return {
    ...toPage(items, total, query),
    range,
    allGroups: totalsOf(overall.rows, settings),
  }
}

// One group's usage, scoped by the group id the admin page asked for, with its busiest people.
export async function groupUsage(
  db: Database,
  settings: UsageSettings,
  query: PageQuery & { organizationId: string; period: UsagePeriod },
): Promise<GroupUsageDetail> {
  const range = rangeOf(query.period, settings)
  const where = sql`q.organization_id = ${query.organizationId}::uuid and ${inRange(range.from, range.to)}`
  const group = await db.execute<{ name: string; daily_limit: number | null }>(sql`
    select o.name, s.ask_vento_daily_questions as daily_limit
    from organizations o
    left join group_settings s on s.organization_id = o.id
    where o.id = ${query.organizationId}::uuid`)
  const found = group.rows[0]
  if (!found) throw notFound()
  const dailyLimit = found.daily_limit ?? ASK_VENTO_DAILY_QUESTIONS_DEFAULT
  // The limit counts every question a person started that Lagos day, pending ones too.
  const capWhere = sql`q.organization_id = ${query.organizationId}::uuid
    and q.created_at >= (${range.from}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}
    and q.created_at < (${addDays(range.to, 1)}::date)::timestamp at time zone ${DEFAULT_TIME_ZONE}`
  const [models, capDays, people] = await Promise.all([
    db.execute<ModelRow>(sql`
      select q.model, ${COUNTS} from ask_vento_questions q where ${where} group by q.model`),
    db.execute<{ n: number }>(sql`
      select count(distinct day)::int as n from (
        select (q.created_at at time zone ${DEFAULT_TIME_ZONE})::date as day
        from ask_vento_questions q
        where ${capWhere}
        group by q.member_id, day
        having count(*) >= ${dailyLimit}
      ) reached`),
    db.execute<{ member_id: string; name: string; questions: number; total: number }>(sql`
      select q.member_id::text, u.name, count(*)::int as questions, count(*) over ()::int as total
      from ask_vento_questions q
      join members m on m.id = q.member_id
      join users u on u.id = m.user_id
      where ${where}
      group by q.member_id, u.name
      order by count(*) desc, u.name, q.member_id
      limit ${query.pageSize} offset ${pageOffset(query)}`),
  ])
  const peopleTotal =
    people.rows[0]?.total ??
    (query.page > 1
      ? ((
          await db.execute<{ n: number }>(sql`
            select count(distinct q.member_id)::int as n from ask_vento_questions q where ${where}`)
        ).rows[0]?.n ?? 0)
      : 0)
  const items: UsagePerson[] = people.rows.map((row) => ({
    memberId: row.member_id,
    name: row.name,
    questions: row.questions,
  }))
  return {
    organizationId: query.organizationId,
    groupName: found.name,
    range,
    totals: totalsOf(models.rows, settings),
    dailyLimit,
    capHitDays: capDays.rows[0]?.n ?? 0,
    people: toPage(items, peopleTotal, query),
  }
}
