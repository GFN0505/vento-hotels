// Failed sends and jobs for the admin's Problems page (decision 0050): guest messages, statement
// and reminder emails and payslip emails that failed, and pg-boss jobs in state failed, over the
// last 7 days. Never a message's text, its recipient or a job's data: from a job only its name,
// tries, times, the first line of its error, its error code and `data->>'organizationId'`.
import { type PageQuery, pageOffset, toPage } from '@vento/shared'
import type { ProblemRow } from '@vento/shared/admin'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'

const WINDOW = sql`now() - interval '7 days'`

const mask = (text: string) =>
  text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '•••@•••')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '•••')
    .replace(/[A-Za-z0-9_-]{24,}/g, '•••')

// Emails, phone numbers and long link tokens out of an error's first line; at most 140 characters.
export function safeError(text: string | null): string | null {
  if (!text) return null
  return mask(text.split('\n')[0] ?? '').slice(0, 140)
}

// The whole error for "Details": the cause's own reason first (Postgres's "column … does not
// exist"), then the message. A failed query's parameters are cut off, since they can hold a
// guest's details; what's left is masked like the first line. At most 4,000 characters.
export function fullError(message: string | null, cause: string | null): string | null {
  const parts = [cause, message]
    .filter((part): part is string => Boolean(part))
    .map((part) => mask(part.replace(/\nparams:[\s\S]*$/, '').replace(/\s+params:\s[\s\S]*$/, '')))
  return parts.length ? [...new Set(parts)].join('\n\n').slice(0, 4000) : null
}

// A job's error in plain words, from its Postgres or Node error code where there is one.
const JOB_REASONS: Record<string, string> = {
  '42703': "The database is behind the code: a migration hasn't been applied on this server.",
  '42P01': "The database is behind the code: a migration hasn't been applied on this server.",
  '57014': 'It took too long, so the database stopped it.',
  '40P01': 'It clashed with another change at the same moment. The next run tries again.',
  ECONNREFUSED: "The database couldn't be reached.",
  ETIMEDOUT: "A service it needed didn't answer in time.",
}

export function plainReason(kind: ProblemRow['kind'], error: string | null, code: string | null) {
  if (kind !== 'job')
    return error ? `Refused by the provider: ${error}` : 'The provider gave no reason.'
  if (code && JOB_REASONS[code]) return JOB_REASONS[code]
  if (code?.startsWith('08')) return "The database couldn't be reached."
  if (error && /expired|timeout/i.test(error)) return 'It took too long and was stopped.'
  return 'It stopped with an error. The details say where.'
}

const KIND_WORDS: Record<string, string> = {
  confirmation: 'Booking confirmation',
  pre_arrival: 'Pre-arrival message',
  review_request: 'Review request',
  statement: 'Statement email',
  reminder: 'Reminder email',
}
const CHANNEL_WORDS: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' }

// "night_audit.run" → "Night audit run".
export function jobWords(name: string): string {
  if (name === 'email.send') return 'Email'
  const words = name.replace(/[._-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

async function hasJobTable(db: Database): Promise<boolean> {
  const result = await db.execute<{ found: string | null }>(
    sql`select to_regclass('pgboss.job')::text as found`,
  )
  return Boolean(result.rows[0]?.found)
}

type Raw = {
  id: string
  kind: ProblemRow['kind']
  detail: string
  channel: string | null
  group_name: string | null
  hotel_name: string | null
  error: string | null
  tries: number | null
  code: string | null
  cause: string | null
  at: Date | string
}

function failedSends() {
  return sql`
    select m.id::text, 'guest_message' as kind, m.kind::text as detail, m.channel::text as channel,
      o.name as group_name, p.name as hotel_name, m.reason as error, m.attempts as tries, null as code, null as cause,
      coalesce(m.failed_at, m.updated_at) as at
    from guest_messages m
    join organizations o on o.id = m.organization_id
    join properties p on p.id = m.property_id
    where m.status = 'failed' and coalesce(m.failed_at, m.updated_at) > ${WINDOW}
    union all
    select c.id::text, 'statement_email', c.kind::text, 'email', o.name, null, c.reason, c.attempts, null, null,
      coalesce(c.failed_at, c.updated_at)
    from city_ledger_messages c
    join organizations o on o.id = c.organization_id
    where c.status = 'failed' and coalesce(c.failed_at, c.updated_at) > ${WINDOW}
    union all
    select s.id::text, 'payslip_email', 'payslip', 'email', o.name, null, s.reason, s.attempts, null, null,
      coalesce(s.failed_at, s.updated_at)
    from payslip_emails s
    join organizations o on o.id = s.organization_id
    where s.status = 'failed' and coalesce(s.failed_at, s.updated_at) > ${WINDOW}`
}

// A job's tries are its retries plus the first run. The job's organizationId is read only when it is a well-formed id, never anything else in data.
function failedJobs() {
  return sql`
    select j.id::text, 'job', j.name, null, o.name, null, j.output->>'message', j.retry_count + 1,
      coalesce(j.output->'cause'->>'code', j.output->>'code'), j.output->'cause'->>'message',
      coalesce(j.completed_on, j.created_on)
    from pgboss.job j
    left join organizations o on o.id::text = (j.data->>'organizationId')
    where j.state = 'failed' and coalesce(j.completed_on, j.created_on) > ${WINDOW}`
}

export async function listProblems(db: Database, query: PageQuery) {
  const jobs = await hasJobTable(db)
  const all = jobs ? sql`${failedSends()} union all ${failedJobs()}` : failedSends()
  const [rows, totals] = await Promise.all([
    db.execute<Raw>(
      sql`select * from (${all}) problems order by at desc, id desc limit ${query.pageSize} offset ${pageOffset(query)}`,
    ),
    db.execute<{ n: number }>(sql`select count(*)::int as n from (${all}) problems`),
  ])
  const items: ProblemRow[] = rows.rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    what:
      row.kind === 'job'
        ? jobWords(row.detail)
        : row.kind === 'payslip_email'
          ? 'Payslip email'
          : [KIND_WORDS[row.detail] ?? row.detail, row.channel ? CHANNEL_WORDS[row.channel] : null]
              .filter(Boolean)
              .join(' · '),
    groupName: row.group_name,
    hotelName: row.hotel_name,
    reason: plainReason(row.kind, safeError(row.error), row.code),
    error: row.kind === 'job' ? fullError(row.error, row.cause) : safeError(row.error),
    tries: row.tries,
    at: new Date(row.at).toISOString(),
  }))
  return toPage(items, totals.rows[0]?.n ?? 0, query)
}

// For the Groups page: how many failed in the last 24 hours.
export async function failedLastDay(db: Database): Promise<number> {
  const day = sql`now() - interval '1 day'`
  const jobs = (await hasJobTable(db))
    ? sql` + (select count(*) from pgboss.job where state = 'failed' and coalesce(completed_on, created_on) > ${day})`
    : sql``
  const result = await db.execute<{ n: number }>(sql`select (
      (select count(*) from guest_messages where status = 'failed' and coalesce(failed_at, updated_at) > ${day})
    + (select count(*) from city_ledger_messages where status = 'failed' and coalesce(failed_at, updated_at) > ${day})
    + (select count(*) from payslip_emails where status = 'failed' and coalesce(failed_at, updated_at) > ${day})
    ${jobs})::int as n`)
  return result.rows[0]?.n ?? 0
}
