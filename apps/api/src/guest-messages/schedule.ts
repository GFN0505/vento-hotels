// The scheduled messages (spec: "Main path"), found every minute in each hotel's time zone:
// - Pre-arrival: 2 days before arrival from 10:00 hotel time, for a booking still confirmed, while
//   arrival (its check-in time) is more than 12 hours away; a booking made inside the window gets it
//   at once on the same rule.
// - Review request: the day after check-out from 11:00, at most 3 days late (a job that was down),
//   only with a review link set.
// - Still coming today? (decision 0056): the arrival day from 10:00, for a room reserved free on the
//   site before that day, while there's still an hour before its cut-off.
// Each queues through queueMessages (one per reservation, kind and channel, whoever runs first),
// oldest first, and always writes a row (Skipped with why, if it won't go), so no reservation is
// found again every minute. The NDPA clean-up blanks texts and recipients after 12 months, keeping
// the rest and the phone's keyed hash (a later STOP still finds the guest).
import { GUEST_MESSAGE_RULES as RULES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { queueMessages } from './queue.ts'

const BATCH = 200
// Whole numbers from configuration, written into the query (never input).
const n = (value: number) => sql.raw(String(Math.trunc(value)))

// Each kind is on unless the hotel switched it off (GUEST_MESSAGE_ON_BY_DEFAULT): a hotel that never
// saved a template has no row, and still sends (owner, 26 Dec 2026).
export async function scheduleDue(db: Database, now = new Date()): Promise<number> {
  const at = sql`(${now}::timestamptz at time zone p.time_zone)`
  const preArrival = await db.execute<{ id: string }>(sql`
    select r.id from reservations r
    join properties p on p.id = r.property_id and p.organization_id = r.organization_id
    left join guest_message_templates t on t.property_id = r.property_id and t.organization_id = r.organization_id
      and t.kind = 'pre_arrival'
    where r.status = 'confirmed'
      and coalesce(t.on, true)
      and r.arrival between ${at}::date and ${at}::date + ${n(RULES.preArrivalDaysBefore)}
      and ${at} >= (r.arrival - ${n(RULES.preArrivalDaysBefore)})::timestamp + ${RULES.preArrivalAt}::time
      and (r.arrival::timestamp + p.check_in_time) - ${at} > make_interval(hours => ${n(RULES.preArrivalMinHours)})
      and not exists (select 1 from guest_messages m where m.reservation_id = r.id and m.kind = 'pre_arrival')
    order by r.arrival, r.id
    limit ${BATCH}`)
  const review = await db.execute<{ id: string }>(sql`
    select r.id from reservations r
    join properties p on p.id = r.property_id and p.organization_id = r.organization_id
    left join guest_message_templates t on t.property_id = r.property_id and t.organization_id = r.organization_id
      and t.kind = 'review_request'
    join guest_message_settings s on s.property_id = r.property_id and s.organization_id = r.organization_id
      and s.review_link is not null
    cross join lateral (
      select (max(st.checked_out_at) at time zone p.time_zone)::date as day
      from stays st where st.reservation_id = r.id) co
    where r.status = 'checked_out'
      and coalesce(t.on, true)
      and co.day is not null
      and ${at} >= (co.day + ${n(RULES.reviewDaysAfter)})::timestamp + ${RULES.reviewAt}::time
      and ${at}::date <= co.day + ${n(RULES.reviewDaysAfter + RULES.reviewMaxDaysLate)}
      and not exists (select 1 from guest_messages m where m.reservation_id = r.id and m.kind = 'review_request')
    order by co.day, r.id
    limit ${BATCH}`)
  // On unless the hotel switched it off (GUEST_MESSAGE_ON_BY_DEFAULT), so no template row is needed.
  const arrivalCheck = await db.execute<{ id: string }>(sql`
    select r.id from site_bookings sb
    join reservations r on r.id = sb.reservation_id and r.organization_id = sb.organization_id
    join properties p on p.id = r.property_id and p.organization_id = r.organization_id
    left join guest_message_templates t on t.property_id = r.property_id and t.organization_id = r.organization_id
      and t.kind::text = 'arrival_check'
    where sb.release_status = 'holding' and r.status = 'confirmed'
      and coalesce(t.on, true)
      and r.arrival = ${at}::date
      and ${at}::time >= ${RULES.arrivalCheckAt}::time
      and (r.booked_at at time zone p.time_zone)::date < r.arrival
      and sb.release_at > ${now}::timestamptz + make_interval(mins => ${n(RULES.arrivalCheckMinMinutes)})
      and not exists (select 1 from guest_messages m where m.reservation_id = r.id and m.kind::text = 'arrival_check')
    order by sb.release_at, r.id
    limit ${BATCH}`)
  let queued = 0
  for (const [kind, rows] of [
    ['pre_arrival', preArrival.rows],
    ['review_request', review.rows],
    ['arrival_check', arrivalCheck.rows],
  ] as const) {
    for (const row of rows) {
      queued += await db.transaction((tx) =>
        queueMessages(tx, { reservationId: row.id, kind, always: true }),
      )
    }
  }
  return queued
}

// NDPA: after 12 months the log keeps kind, channel, status and dates only.
export async function redactOld(db: Database, now = new Date()): Promise<number> {
  const { rows } = await db.execute<{ id: string }>(sql`
    update guest_messages set recipient = null, subject = null, body = null, redacted_at = ${now}, updated_at = now()
    where redacted_at is null
      and created_at < ${now}::timestamptz - make_interval(months => ${n(RULES.retentionMonths)})
    returning id`)
  // Early delivery statuses whose message never got its id recorded.
  await db.execute(sql`
    delete from guest_message_early_statuses where created_at < ${now}::timestamptz - interval '1 day'`)
  return rows.length
}
