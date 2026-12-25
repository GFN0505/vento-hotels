// The exceptions of one hotel's business date (spec: "The exceptions"): the audit events of that
// date carrying `exception` (or `roomCountChange`) at a live hotel, plus the aged unmatched
// payments from the matching state. Group-level setup changes (no hotel on the event) belong to
// every live hotel they name. Grouped by type in the order the owner reads them.
import {
  currencySchema,
  EXCEPTION_TYPES,
  type ExceptionGroup,
  type ExceptionItem,
  type ExceptionType,
  exceptionLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { agedUnmatched } from '../matching/aged.ts'
import { resolutionsOf } from '../room-checks/report.ts'
import type { Access } from '../tenancy/access.ts'
import { describe, type EventRow, typeOf } from './words.ts'

type Reader = Pick<Database, 'select' | 'execute'>

// A summary event that repeats what its own per-tax events already list.
const SUMMARY_ACTION = 'taxes.set_up'

async function eventsOf(
  db: Reader,
  organizationId: string,
  hotel: { id: string; timeZone: string },
  date: string,
): Promise<EventRow[]> {
  const result = await db.execute<{
    id: string
    action: string
    actor_name: string | null
    reason: string | null
    after: Record<string, unknown>
    created_at: Date | string
    approver_name: string | null
    reservation_id: string | null
    drawer_name: string | null
  }>(sql`
    select e.id, e.action, e.actor_name, e.reason, e.after, e.created_at,
      au.name as approver_name, r.id as reservation_id, d.name as drawer_name
    from audit_events e
    left join members am on am.id = e.approver_member_id and am.organization_id = e.organization_id
    left join users au on au.id = am.user_id
    left join reservations r on r.organization_id = e.organization_id
      and r.property_id = ${hotel.id}::uuid and r.number = e.after->>'reservationNumber'
    left join cash_drawers d on d.organization_id = e.organization_id
      and d.property_id = ${hotel.id}::uuid
      and d.id = case when e.after->>'drawerId' ~ '^[0-9a-f-]{36}$' then (e.after->>'drawerId')::uuid end
    where e.organization_id = ${organizationId}::uuid
      and (e.after->>'exception' is not null or e.after->>'roomCountChange' = 'true')
      and e.action <> ${SUMMARY_ACTION}
      and (
        (e.property_id = ${hotel.id}::uuid and e.business_date = ${date}::date
          and e.after->>'liveProperty' = 'true')
        or (e.property_id is null
          and coalesce(e.business_date, (e.created_at at time zone ${hotel.timeZone})::date) = ${date}::date
          and (coalesce(e.after->'liveHotelIds', '[]'::jsonb) @> jsonb_build_array(${hotel.id}::text)
            or coalesce(e.after->'liveProperties', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', ${hotel.id}::text))))
      )
    order by e.created_at
  `)
  const rows = result.rows.map((r) => ({
    id: r.id,
    action: r.action,
    actorName: r.actor_name,
    reason: r.reason,
    after: r.after ?? {},
    createdAt: new Date(r.created_at),
    approverName: r.approver_name,
    reservationId: r.reservation_id,
    drawerName: r.drawer_name,
  }))
  return withoutUndonePayLater(db, organizationId, hotel.id, date, rows)
}

// A Pay later undone within the 8 seconds is left out (its undo records `payLaterUndone`).
async function withoutUndonePayLater(
  db: Reader,
  organizationId: string,
  hotelId: string,
  date: string,
  rows: EventRow[],
): Promise<EventRow[]> {
  if (!rows.some((r) => r.after.exception === 'pay_later')) return rows
  const undone = await db.execute<{ stay_id: string; created_at: Date | string }>(sql`
    select e.after->>'stayId' as stay_id, e.created_at from audit_events e
    where e.organization_id = ${organizationId}::uuid and e.property_id = ${hotelId}::uuid
      and e.business_date = ${date}::date and e.action = 'stay.check_in_undone'
      and e.after->>'payLaterUndone' = 'true'
  `)
  if (undone.rows.length === 0) return rows
  return rows.filter(
    (row) =>
      row.after.exception !== 'pay_later' ||
      !undone.rows.some(
        (u) =>
          u.stay_id === row.after.stayId &&
          new Date(u.created_at).getTime() >= row.createdAt.getTime(),
      ),
  )
}

// Finish details later: "Finished 15:40 by Tunde Bakare" for each stay finished since its check-in.
async function finishedOf(
  db: Reader,
  organizationId: string,
  hotel: { id: string; timeZone: string },
  rows: EventRow[],
): Promise<Map<string, string>> {
  const stayIds = rows
    .filter((r) => r.after.exception === 'registration_unfinished')
    .map((r) => String(r.after.stayId))
  const map = new Map<string, string>()
  if (stayIds.length === 0) return map
  const result = await db.execute<{
    stay_id: string
    actor_name: string | null
    created_at: Date | string
  }>(sql`
    select distinct on (e.after->>'stayId') e.after->>'stayId' as stay_id, e.actor_name, e.created_at
    from audit_events e
    where e.organization_id = ${organizationId}::uuid and e.property_id = ${hotel.id}::uuid
      and e.action = 'guest.registration_finished'
      and e.after->>'stayId' in (${sql.join(
        stayIds.map((id) => sql`${id}`),
        sql`, `,
      )})
    order by e.after->>'stayId', e.created_at desc
  `)
  // Not finished and no longer flagged: its check-in was undone (or reversed), so no line.
  const flagged = await db.execute<{ id: string; flagged: boolean }>(sql`
    select s.id, s.registration_unfinished_at is not null as flagged from stays s
    where s.organization_id = ${organizationId}::uuid and s.id in (${sql.join(
      stayIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
  `)
  for (const stay of flagged.rows) if (!stay.flagged) map.set(stay.id, '')
  const clock = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: hotel.timeZone,
  })
  for (const r of result.rows) {
    const at = clock.format(new Date(r.created_at)).replace(',', '')
    map.set(r.stay_id, `Finished ${at}${r.actor_name ? ` by ${r.actor_name}` : ''}`)
  }
  return map
}

function itemOf(type: ExceptionType, row: EventRow): ExceptionItem {
  const words = describe(type, row)
  return {
    id: row.id,
    title: words.title,
    by: words.by,
    approvedBy: words.approvedBy && words.approvedBy !== words.by ? words.approvedBy : null,
    reason: words.reason,
    amount: words.amount,
    currency: words.currency ?? 'NGN',
    sign: words.sign,
    at: row.createdAt.toISOString(),
    reservationId: row.reservationId,
    opens: words.opens ?? (row.reservationId ? 'reservation' : null),
  }
}

export async function exceptionsOf(
  db: Reader,
  access: Access,
  hotel: { id: string; timeZone: string; live: boolean },
  date: string,
): Promise<ExceptionGroup[]> {
  const byType = new Map<ExceptionType, ExceptionItem[]>()
  const add = (type: ExceptionType, item: ExceptionItem) => {
    byType.set(type, [...(byType.get(type) ?? []), item])
  }
  const rows = await eventsOf(db, access.organizationId, hotel, date)
  const resolutions = await resolutionsOf(db, access.organizationId, rows)
  const finished = await finishedOf(db, access.organizationId, hotel, rows)
  for (const row of rows) {
    const type = typeOf(row)
    if (!type || !(EXCEPTION_TYPES as readonly string[]).includes(type)) continue
    const item = itemOf(type, row)
    if (type === 'room_discrepancy') item.reason = resolutions.get(row.id) ?? 'Not resolved yet'
    if (type === 'registration_unfinished') {
      const reason = finished.get(String(row.after.stayId))
      if (reason === '') continue
      item.reason = reason ?? 'Not finished yet'
    }
    add(type, item)
  }
  if (hotel.live) {
    const aged = await agedUnmatched(db, access, { propertyId: hotel.id, businessDate: date })
    for (const item of aged.items) {
      add('unmatched_payment', {
        id: item.id,
        title: item.words.replace(/^Unmatched payment · /, ''),
        by: null,
        approvedBy: null,
        reason: null,
        amount: item.amount,
        currency: currencySchema.safeParse(item.currency).data ?? 'NGN',
        sign: null,
        at: null,
        reservationId: null,
        opens: 'matching',
      })
    }
  }
  return EXCEPTION_TYPES.filter((type) => byType.has(type)).map((type) => {
    const items = byType.get(type) ?? []
    return { type, label: exceptionLabel(type, items.length), items }
  })
}

// The company's own exceptions (stage 5 brick 1): ledger events with no hotel, naming the company,
// recorded in the window (after the previous close, up to this one).
export async function companyExceptionsOf(
  db: Reader,
  organizationId: string,
  entityId: string,
  window: { after: Date | null; upTo: Date },
): Promise<ExceptionGroup[]> {
  const result = await db.execute<{
    id: string
    action: string
    actor_name: string | null
    reason: string | null
    after: Record<string, unknown>
    created_at: Date | string
  }>(sql`
    select e.id, e.action, e.actor_name, e.reason, e.after, e.created_at
    from audit_events e
    where e.organization_id = ${organizationId}::uuid
      and e.property_id is null
      and e.after->>'exception' in ('manual_journal', 'period_reopened', 'ledger_post_blocked', 'employee_bank_changed', 'owner_self_approved', 'service_charge_attendance_short')
      and e.after->>'entityId' = ${entityId}
      and e.created_at <= ${window.upTo.toISOString()}::timestamptz
      ${window.after ? sql`and e.created_at > ${window.after.toISOString()}::timestamptz` : sql``}
    order by e.created_at
  `)
  const byType = new Map<ExceptionType, ExceptionItem[]>()
  for (const r of result.rows) {
    const row: EventRow = {
      id: r.id,
      action: r.action,
      actorName: r.actor_name,
      reason: r.reason,
      after: r.after ?? {},
      createdAt: new Date(r.created_at),
      approverName: null,
      reservationId: null,
      drawerName: null,
    }
    const type = typeOf(row)
    if (!type) continue
    byType.set(type, [...(byType.get(type) ?? []), itemOf(type, row)])
  }
  return EXCEPTION_TYPES.filter((type) => byType.has(type)).map((type) => {
    const items = byType.get(type) ?? []
    return { type, label: exceptionLabel(type, items.length), items }
  })
}
