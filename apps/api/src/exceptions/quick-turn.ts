// Quick turns (spec: docs/specs/stage-2-quick-turns.md, rules 1–3), written as they happen at a live
// hotel so the owner's report finds them on the business date like any other exception.
//
// Short stay: at check-out, a stay checked out within the group's `quickTurnHours` of its check-in
// (3 h 59 min with 4 is one; 4 h 01 min isn't). The facts go on `stay.checked_out` itself. Day use
// isn't a product yet; when a reservation can be sold as day use, those stays are left out here.
//
// Re-made with no check-out: when a clean is applied through the room status service (the
// attendant's Done or a Mark clean) to a room nobody is checked in to, Vento looks back to the room's
// last ready point (the latest applied clean or inspected). Since then, any of these explains the
// clean, and it isn't a quick turn:
// - a stay in the room checked in or checked out (this includes a check-out's own dirty);
// - the room set dirty by the system for a reason (check-out, room move, reversed check-in,
//   stayover, back in service), from the housekeeping board (a supervisor's re-clean, e.g. dust),
//   or by Undo;
// - the room taken out of order, or a work order reported on it (maintenance).
// Anything else (cleaned again straight from clean or inspected, or after a dirty set at the desk
// with no stay) writes `room.quick_turn` with `exception: 'quick_turn'`, `cause: 'remade'`.
import { dec, durationWords, remadeWords, shortStayWords, toAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import type { Access } from '../tenancy/access.ts'
import { quickTurnHoursOf } from './settings.ts'

type Tx = Pick<Database, 'select' | 'execute' | 'insert'>

// Dirty set by these sources has its own reason: no quick turn.
const EXPLAINED_DIRTY = [
  'check_out',
  'room_move',
  'check_in_reversed',
  'stayover',
  'back_in_service',
  'board',
  'undo',
]

// The room-night charges on the stay's own folios, net and gross after any reversal, the nights
// still charged, and what was refunded.
async function charged(tx: Tx, stayId: string) {
  const result = await tx.execute<{
    net: string
    gross: string
    nights: number
    refunded: string
  }>(sql`
    with own as (
      select p.id, p.kind, p.stay_night_id, p.reverses_id, p.net, p.gross
      from folio_postings p join folios f on f.id = p.folio_id
      where f.stay_id = ${stayId}::uuid
    ), nights as (
      select * from own where kind = 'charge' and stay_night_id is not null
    ), reversed as (
      select * from own where kind = 'reversal' and reverses_id in (select id from nights)
    )
    select
      coalesce((select sum(net) from nights), 0) + coalesce((select sum(net) from reversed), 0) as net,
      coalesce((select sum(gross) from nights), 0) + coalesce((select sum(gross) from reversed), 0) as gross,
      (select count(distinct n.stay_night_id)::int from nights n
        where not exists (select 1 from reversed r where r.reverses_id = n.id)) as nights,
      coalesce((select sum(abs(gross)) from own where kind = 'refund'), 0) as refunded
  `)
  const row = result.rows[0]
  return {
    net: toAmount(row?.net ?? '0'),
    gross: toAmount(row?.gross ?? '0'),
    nights: Number(row?.nights ?? 0),
    refunded: toAmount(row?.refunded ?? '0'),
  }
}

// The fields a short stay adds to `stay.checked_out`, or none.
export async function shortStayFacts(
  tx: Tx,
  organizationId: string,
  stay: {
    id: string
    checkedInAt: Date | null
    checkedInByName: string | null
    roomNumber: string
    live: boolean
  },
  checkedOutAt: Date,
): Promise<Record<string, unknown>> {
  if (!stay.live || !stay.checkedInAt) return {}
  const seconds = Math.floor((checkedOutAt.getTime() - stay.checkedInAt.getTime()) / 1000)
  const hours = await quickTurnHoursOf(tx, organizationId)
  if (seconds < 0 || seconds > hours * 3600) return {}
  const money = await charged(tx, stay.id)
  const words = shortStayWords({
    room: stay.roomNumber,
    seconds,
    roomCharges: money.gross,
    taxes: toAmount(dec(money.gross).minus(money.net)),
    nights: Math.max(1, money.nights),
    refunded: money.refunded,
  })
  return {
    exception: 'quick_turn',
    cause: 'short_stay',
    checkedInAt: stay.checkedInAt.toISOString(),
    checkedOutAt: checkedOutAt.toISOString(),
    stayedSeconds: seconds,
    stayed: durationWords(seconds),
    checkedInByName: stay.checkedInByName,
    roomCharges: money.gross,
    roomChargesNet: money.net,
    nightsCharged: money.nights,
    refunded: money.refunded,
    thresholdHours: hours,
    words,
  }
}

type ReadyPoint = { at: Date; status: 'clean' | 'inspected'; by: string | null }

async function lastReady(tx: Tx, organizationId: string, roomId: string, before: Date) {
  const result = await tx.execute<{
    at: Date | string
    status: 'clean' | 'inspected'
    by: string | null
  }>(sql`
    select coalesce((e.after->>'occurredAt')::timestamptz, e.created_at) as at,
      e.after->>'housekeepingStatus' as status, e.actor_name as by
    from audit_events e
    where e.organization_id = ${organizationId}::uuid and e.entity_type = 'room'
      and e.entity_id = ${roomId}::uuid and e.action = 'room.status_changed'
      and e.after->>'housekeepingStatus' in ('clean', 'inspected')
      and coalesce(e.after->>'applied', 'true') = 'true'
      and coalesce((e.after->>'occurredAt')::timestamptz, e.created_at) < ${before.toISOString()}::timestamptz
    order by 1 desc limit 1
  `)
  const row = result.rows[0]
  return row ? { at: new Date(row.at), status: row.status, by: row.by } : null
}

async function explainedSince(tx: Tx, organizationId: string, roomId: string, since: Date) {
  const at = since.toISOString()
  const result = await tx.execute<{ explained: boolean }>(sql`
    select (
      exists (select 1 from stays s where s.organization_id = ${organizationId}::uuid
        and s.room_id = ${roomId}::uuid
        and (s.status = 'checked_in' or s.checked_in_at >= ${at}::timestamptz
          or s.checked_out_at >= ${at}::timestamptz))
      or exists (select 1 from audit_events e where e.organization_id = ${organizationId}::uuid
        and e.entity_type = 'room' and e.entity_id = ${roomId}::uuid
        and e.action = 'room.status_changed' and e.after->>'housekeepingStatus' = 'dirty'
        and e.after->>'source' in (${sql.join(
          EXPLAINED_DIRTY.map((s) => sql`${s}`),
          sql`, `,
        )})
        and coalesce((e.after->>'occurredAt')::timestamptz, e.created_at) >= ${at}::timestamptz)
      or exists (select 1 from room_out_of_order o where o.organization_id = ${organizationId}::uuid
        and o.room_id = ${roomId}::uuid
        and (o.created_at >= ${at}::timestamptz or o.updated_at >= ${at}::timestamptz))
      or exists (select 1 from work_orders w where w.organization_id = ${organizationId}::uuid
        and w.room_id = ${roomId}::uuid and w.reported_at >= ${at}::timestamptz)
    ) as explained
  `)
  return result.rows[0]?.explained === true
}

// After a clean is applied to a room (the caller holds its lock): the re-made check.
export async function remadeQuickTurn(
  tx: Tx,
  access: Access,
  change: {
    hotel: { id: string; businessDate: string; timeZone: string }
    room: { id: string; number: string }
    // The room's status and its who-and-when before this clean.
    before: { status: string; at: Date | null; by: string | null }
    cleanedAt: Date
  },
): Promise<void> {
  const live = await tx.execute<{ live: boolean }>(
    sql`select live_since is not null as live from properties where id = ${change.hotel.id}::uuid`,
  )
  if (live.rows[0]?.live !== true) return
  const inHouse = await tx.execute<{ id: string }>(sql`
    select id from stays where organization_id = ${access.organizationId}::uuid
      and room_id = ${change.room.id}::uuid and status = 'checked_in' limit 1`)
  if (inHouse.rows.length > 0) return
  const { before } = change
  const ready: ReadyPoint | null =
    (before.status === 'clean' || before.status === 'inspected') && before.at
      ? { at: before.at, status: before.status, by: before.by }
      : await lastReady(tx, access.organizationId, change.room.id, change.cleanedAt)
  if (!ready) return
  if (await explainedSince(tx, access.organizationId, change.room.id, ready.at)) return
  await recordAudit(tx, access, {
    action: 'room.quick_turn',
    entityType: 'room',
    entityId: change.room.id,
    propertyId: change.hotel.id,
    businessDate: change.hotel.businessDate,
    after: {
      exception: 'quick_turn',
      cause: 'remade',
      number: change.room.number,
      cleanedAt: change.cleanedAt.toISOString(),
      readySince: ready.at.toISOString(),
      readyStatus: ready.status,
      readyByName: ready.by,
      words: remadeWords({
        room: change.room.number,
        cleanedAt: change.cleanedAt,
        cleanedBy: access.userName,
        readyStatus: ready.status,
        readySince: ready.at,
        readyBy: ready.by,
        timeZone: change.hotel.timeZone,
      }),
      liveProperty: true,
    },
  })
}
