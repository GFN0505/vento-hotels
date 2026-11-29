// The Set aside segment: lines set aside (by a person or, for terminal settlements, automatically)
// that this hotel can see, with the category, reason, who and where.
import { type Page, SET_ASIDE_LABELS, type SetAsideView } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { Reader } from '../folios/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  type AccountUses,
  accountUses,
  canAccess,
  loadHotel,
  requireMatchRead,
  settingsFor,
} from './context.ts'
import { loadLines } from './pool.ts'
import { lineView } from './views.ts'

type Row = {
  id: string
  statement_line_id: string
  property_id: string
  hotel_name: string
  category: SetAsideView['category']
  reason: string | null
  settlement_date: string | null
  settled_total: string | null
  provider: string | null
  terminal_name: string | null
  by_name: string
  auto: boolean
  created_at: string
}

export async function setAsideViews(
  db: Reader,
  access: Access,
  uses: AccountUses,
  where: SQL,
  hotelId?: string,
): Promise<SetAsideView[]> {
  const rows = await db
    .execute<Row>(sql`
      select s.id, s.statement_line_id, s.property_id, h.name as hotel_name, s.category, s.reason,
        s.settlement_date::text, s.settled_total::text, t.provider, t.name as terminal_name,
        s.by_name, s.auto, s.created_at::text
      from statement_line_set_asides s
      join properties h on h.id = s.property_id
      left join pos_terminals t on t.id = s.pos_terminal_id
      where s.organization_id = ${access.organizationId}::uuid and (${where})
      order by s.created_at desc, s.id`)
    .then((r) => r.rows)
  if (rows.length === 0) return []
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.id in (select statement_line_id from statement_line_set_asides s where s.organization_id = ${access.organizationId}::uuid and (${where}))`,
  )
  const byId = new Map(lines.map((line) => [line.id, line]))
  const at = hotelId ?? rows[0]?.property_id ?? ''
  const [hotel] = await db
    .execute<{ business_date: string }>(
      sql`select business_date::text from properties where id = ${at}::uuid`,
    )
    .then((r) => r.rows)
  const flag = (await settingsFor(db, [at])).get(at)?.flagAfterDays ?? 2
  const ctx = { hotelId: at, businessDate: hotel?.business_date ?? '', flagAfterDays: flag, uses }
  return rows.flatMap((row) => {
    const line = byId.get(row.statement_line_id)
    if (!line) return []
    const { suggestion: _s, ...shown } = lineView(line, ctx, null)
    return [
      {
        id: row.id,
        line: shown,
        category: row.category,
        categoryWords: SET_ASIDE_LABELS[row.category].label,
        reason: row.reason,
        settlement:
          row.settlement_date && row.settled_total
            ? {
                terminal: `${row.provider ?? ''} · ${row.terminal_name ?? ''}`,
                date: row.settlement_date,
                total: row.settled_total,
              }
            : null,
        hotelName: row.hotel_name,
        byName: row.by_name,
        auto: row.auto,
        at: new Date(row.created_at).toISOString(),
        canBringBack: can(access, 'payment.match') && canAccess(access, row.property_id),
      },
    ]
  })
}

export async function listSetAside(
  db: Reader,
  access: Access,
  input: { propertyId: string; page: number; pageSize: number },
): Promise<Page<SetAsideView>> {
  requireMatchRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const uses = await accountUses(db, access.organizationId)
  const accounts = [...(uses.accountsOf.get(hotel.id) ?? [])]
  const visible = sql`s.released_at is null and s.statement_line_id in (
    select l.id from statement_lines l where l.organization_id = ${access.organizationId}::uuid
      and ((l.kind = 'terminal' and l.property_id = ${hotel.id}::uuid)
        or (l.kind = 'bank' and l.bank_account_id in (${
          accounts.length
            ? sql.join(
                accounts.map((id) => sql`${id}::uuid`),
                sql`, `,
              )
            : sql`null`
        }))))`
  const items = await setAsideViews(db, access, uses, visible, hotel.id)
  return {
    items: items.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
    page: input.page,
    pageSize: input.pageSize,
    total: items.length,
  }
}
