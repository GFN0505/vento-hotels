// Quick turns (spec: docs/specs/stage-2-quick-turns.md, rules 1–3), written as they happen at a live
// hotel so the owner's report finds them on the business date like any other exception.
//
// Short stay: at check-out, a stay checked out within the group's `quickTurnHours` of its check-in,
// counted in whole minutes: with 4, 3 h 59 min and 4 h 00 min (any seconds) are quick turns, 4 h 01
// min isn't. The facts go on `stay.checked_out` itself. A check-out redone after a reversal isn't
// listed again (the first stays, with the reversal beside it). Day use isn't a product yet; when a
// reservation can be sold as day use, those stays are left out here.
//
// Re-made with no check-out: when a clean is applied through the room status service (the
// attendant's Done or a Mark clean) to a room with no stay in it at the clean's time (the device's
// time: an offline clean is judged as of when it happened, not when it synced), Vento looks back to
// the room's last ready point (the latest applied clean or inspected). Between then and the clean,
// any of these explains it, and it isn't a quick turn:
// - a stay in the room checked in or checked out (this includes a check-out's own dirty);
// - the room set dirty by the system for a reason (check-out, room move, reversed check-in,
//   stayover, back in service: only the server writes these sources);
// - a dirty the server trusted when it landed (`dirtyBecause`): sent from the housekeeping board by
//   someone with `housekeeping.assign` (a supervisor's re-clean, e.g. dust), or an Undo reversing
//   the same member's own previous command on the room within 8 seconds. The request's `source`
//   alone is never trusted: a board or undo dirty from anyone else counts as set at the desk;
// - the room taken out of order, or a work order reported on it (maintenance).
// Anything else (cleaned again straight from clean or inspected, or after a dirty set at the desk
// with no stay) writes `room.quick_turn` with `exception: 'quick_turn'`, `cause: 'remade'`.
import { dec, durationWords, remadeWords, shortStayWords, toAmount } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { roomStatusCommands } from '../db/schema/rooms.ts'
import { type Access, can } from '../tenancy/access.ts'
import { quickTurnHoursOf } from './settings.ts'

type Tx = Pick<Database, 'select' | 'execute' | 'insert'>

// Dirty set by the server for these reasons explains a clean: no quick turn.
const SYSTEM_DIRTY = ['check_out', 'room_move', 'check_in_reversed', 'stayover', 'back_in_service']
// The Undo window on the device (the 8-second toast).
const UNDO_MS = 8_000

export type DirtyBecause = 'supervisor_reclean' | 'own_undo'

// Called by the room status service for a person's dirty, before its command is stored.
export async function dirtyBecauseOf(
  tx: Pick<Database, 'select'>,
  access: Access,
  input: { source: string; status: string },
  roomId: string,
  occurredAt: Date,
): Promise<DirtyBecause | null> {
  if (input.source === 'board') {
    return can(access, 'housekeeping.assign') ? 'supervisor_reclean' : null
  }
  if (input.source !== 'undo') return null
  const [previous] = await tx
    .select({
      byMemberId: roomStatusCommands.byMemberId,
      status: roomStatusCommands.status,
      occurredAt: roomStatusCommands.occurredAt,
    })
    .from(roomStatusCommands)
    .where(
      and(
        eq(roomStatusCommands.organizationId, access.organizationId),
        eq(roomStatusCommands.roomId, roomId),
      ),
    )
    .orderBy(desc(roomStatusCommands.occurredAt), desc(roomStatusCommands.appliedAt))
    .limit(1)
  const own =
    previous?.byMemberId === access.memberId &&
    previous.status !== input.status &&
    Math.abs(occurredAt.getTime() - previous.occurredAt.getTime()) <= UNDO_MS
  return own ? 'own_undo' : null
}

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
  if (seconds < 0 || Math.floor(seconds / 60) > hours * 60) return {}
  const earlier = await tx.execute<{ id: string }>(sql`
    select id from audit_events where organization_id = ${organizationId}::uuid
      and action = 'stay.checked_out' and after->>'stayId' = ${stay.id}
      and after->>'exception' = 'quick_turn' limit 1`)
  if (earlier.rows.length > 0) return {}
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

// Anything between the ready point and the clean (never after it) that explains the clean.
async function explainedBetween(
  tx: Tx,
  organizationId: string,
  roomId: string,
  since: Date,
  until: Date,
) {
  const from = since.toISOString()
  const to = until.toISOString()
  const within = (column: ReturnType<typeof sql>) =>
    sql`${column} >= ${from}::timestamptz and ${column} <= ${to}::timestamptz`
  const result = await tx.execute<{ explained: boolean }>(sql`
    select (
      exists (select 1 from stays s where s.organization_id = ${organizationId}::uuid
        and s.room_id = ${roomId}::uuid
        and ((${within(sql`s.checked_in_at`)}) or (${within(sql`s.checked_out_at`)})))
      or exists (select 1 from audit_events e where e.organization_id = ${organizationId}::uuid
        and e.entity_type = 'room' and e.entity_id = ${roomId}::uuid
        and e.action = 'room.status_changed' and e.after->>'housekeepingStatus' = 'dirty'
        and coalesce(e.after->>'applied', 'true') = 'true'
        and (e.after->>'source' in (${sql.join(
          SYSTEM_DIRTY.map((s) => sql`${s}`),
          sql`, `,
        )}) or e.after->>'dirtyBecause' is not null)
        and ${within(sql`coalesce((e.after->>'occurredAt')::timestamptz, e.created_at)`)})
      or exists (select 1 from room_out_of_order o where o.organization_id = ${organizationId}::uuid
        and o.room_id = ${roomId}::uuid
        and ((${within(sql`o.created_at`)}) or (${within(sql`o.updated_at`)})))
      or exists (select 1 from work_orders w where w.organization_id = ${organizationId}::uuid
        and w.room_id = ${roomId}::uuid and ${within(sql`w.reported_at`)})
    ) as explained
  `)
  return result.rows[0]?.explained === true
}

// A stay in the room at that moment (checked in by then, not yet checked out).
async function occupiedAt(tx: Tx, organizationId: string, roomId: string, at: Date) {
  const when = at.toISOString()
  const result = await tx.execute<{ id: string }>(sql`
    select id from stays where organization_id = ${organizationId}::uuid
      and room_id = ${roomId}::uuid and status in ('checked_in', 'checked_out')
      and checked_in_at <= ${when}::timestamptz
      and (checked_out_at is null or checked_out_at > ${when}::timestamptz)
    limit 1`)
  return result.rows.length > 0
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
  if (await occupiedAt(tx, access.organizationId, change.room.id, change.cleanedAt)) return
  const { before } = change
  const ready: ReadyPoint | null =
    (before.status === 'clean' || before.status === 'inspected') && before.at
      ? { at: before.at, status: before.status, by: before.by }
      : await lastReady(tx, access.organizationId, change.room.id, change.cleanedAt)
  if (!ready) return
  const explained = await explainedBetween(
    tx,
    access.organizationId,
    change.room.id,
    ready.at,
    change.cleanedAt,
  )
  if (explained) return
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
