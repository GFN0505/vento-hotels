// How matches read (the Matched segment, the Match toast's Undo, the import's result): who and
// what, how it was made, the lines, and what this reader may do with it.
import { howWords, MATCH_UNDO_SECONDS, type MatchRule, type MatchView } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { Reader } from '../folios/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { canAccess } from './context.ts'
import { possessive } from './errors.ts'
import { lineFrom, loadLines } from './pool.ts'

type Row = {
  id: string
  payment_id: string
  stay_id: string
  property_id: string
  kind: 'transfer' | 'pos'
  how: MatchView['how']
  rule: MatchRule | null
  by_member_id: string
  by_name: string
  created_at: string
  business_date: string
  unmatched_at: string | null
  unmatched_by_name: string | null
  unmatch_reason: string | null
  guest_name: string
  reservation_number: string
  currency: string
  amount: string
  deposit: boolean
}

export async function matchViews(
  db: Reader,
  access: Access,
  where: SQL,
  tail: SQL = sql`order by m.created_at desc, m.id`,
): Promise<MatchView[]> {
  const rows = await db
    .execute<Row>(sql`
      select m.id, m.payment_id, f.stay_id, m.property_id, m.kind, m.how, m.rule, m.by_member_id,
        m.by_name, m.created_at::text, m.business_date::text, m.unmatched_at::text,
        m.unmatched_by_name, m.unmatch_reason,
        concat_ws(' ', g.title, g.first_name, g.last_name) as guest_name,
        r.number as reservation_number, p.currency, p.amount::text, p.deposit
      from payment_matches m
      join payments p on p.id = m.payment_id
      join folios f on f.id = p.folio_id
      join stays s on s.id = f.stay_id
      join guests g on g.id = s.guest_id
      join reservations r on r.id = f.reservation_id
      where m.organization_id = ${access.organizationId}::uuid and (${where})
      ${tail}`)
    .then((r) => r.rows)
  const visible = rows.filter((row) => canAccess(access, row.property_id))
  if (visible.length === 0) return []
  const ids = visible.map((row) => row.id)
  const links = await db
    .execute<{ match_id: string; statement_line_id: string }>(sql`
      select match_id, statement_line_id from payment_match_lines
      where match_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`)
    .then((r) => r.rows)
  const lines = await loadLines(
    db,
    access.organizationId,
    links.length
      ? sql`l.id in (${sql.join(
          links.map((link) => sql`${link.statement_line_id}::uuid`),
          sql`, `,
        )})`
      : sql`false`,
  )
  const byId = new Map(lines.map((line) => [line.id, line]))
  const now = Date.now()
  return visible.map((row) => {
    const at = new Date(row.created_at)
    const age = (now - at.getTime()) / 1000
    const mine = row.by_member_id === access.memberId && row.how !== 'auto'
    const active = row.unmatched_at === null
    const what = row.deposit ? 'deposit' : row.kind === 'pos' ? 'card payment' : 'transfer'
    return {
      id: row.id,
      paymentId: row.payment_id,
      stayId: row.stay_id,
      kind: row.kind,
      guestName: row.guest_name,
      reservationNumber: row.reservation_number,
      paymentWords: `${possessive(row.guest_name)} ${what}`,
      currency: row.currency,
      amount: row.amount,
      how: row.how,
      rule: row.rule,
      howWords: howWords(row.how, row.rule),
      byName: row.by_name,
      at: at.toISOString(),
      businessDate: row.business_date,
      lines: links
        .filter((link) => link.match_id === row.id)
        .map((link) => byId.get(link.statement_line_id))
        .filter((line) => line !== undefined)
        .map((line) => ({
          id: line.id,
          date: line.date,
          from: lineFrom(line),
          amount: line.amount,
        })),
      unmatched:
        row.unmatched_at && row.unmatched_by_name
          ? {
              at: new Date(row.unmatched_at).toISOString(),
              byName: row.unmatched_by_name,
              reason: row.unmatch_reason ?? '',
            }
          : null,
      undoSeconds: active && mine ? Math.max(0, Math.ceil(MATCH_UNDO_SECONDS - age)) : 0,
      canUnmatch: active && can(access, 'payment.match'),
    }
  })
}
