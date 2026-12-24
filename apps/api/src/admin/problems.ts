// Failed sends and jobs for the admin's Problems page (decision 0050): guest messages, statement
// and reminder emails and payslip emails that failed, and pg-boss jobs in state failed, over the
// last 7 days. Never a message's text, its recipient or a job's data: from a job only its name,
// tries, times, the first line of its error and `data->>'organizationId'`.
import { type PageQuery, pageOffset, toPage } from '@vento/shared'
import type { ProblemRow } from '@vento/shared/admin'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'

const WINDOW = sql`now() - interval '7 days'`

// Emails, phone numbers and long link tokens out of an error's first line; at most 140 characters.
export function safeError(text: string | null): string | null {
  if (!text) return null
  const first = text.split('\n')[0] ?? ''
  return first
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '•••@•••')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '•••')
    .replace(/[A-Za-z0-9_-]{24,}/g, '•••')
    .slice(0, 140)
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
  at: Date | string
}

function failedSends() {
  return sql`
    select m.id::text, 'guest_message' as kind, m.kind::text as detail, m.channel::text as channel,
      o.name as group_name, p.name as hotel_name, m.reason as error, m.attempts as tries,
      coalesce(m.failed_at, m.updated_at) as at
    from guest_messages m
    join organizations o on o.id = m.organization_id
    join properties p on p.id = m.property_id
    where m.status = 'failed' and coalesce(m.failed_at, m.updated_at) > ${WINDOW}
    union all
    select c.id::text, 'statement_email', c.kind::text, 'email', o.name, null, c.reason, c.attempts,
      coalesce(c.failed_at, c.updated_at)
    from city_ledger_messages c
    join organizations o on o.id = c.organization_id
    where c.status = 'failed' and coalesce(c.failed_at, c.updated_at) > ${WINDOW}
    union all
    select s.id::text, 'payslip_email', 'payslip', 'email', o.name, null, s.reason, s.attempts,
      coalesce(s.failed_at, s.updated_at)
    from payslip_emails s
    join organizations o on o.id = s.organization_id
    where s.status = 'failed' and coalesce(s.failed_at, s.updated_at) > ${WINDOW}`
}

// The job's organizationId is read only when it is a well-formed id, never anything else in data.
function failedJobs() {
  return sql`
    select j.id::text, 'job', j.name, null, o.name, null, j.output->>'message', j.retry_count,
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
    error: safeError(row.error),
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
