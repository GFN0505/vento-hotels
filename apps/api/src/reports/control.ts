// No-shows and cancellations, and discounts, over a period of business dates (spec: "The reports").
// No-shows and cancellations read each stay's change (brick 6) and its penalty, charged or waived;
// discounts read the `stay.discount_applied` audit events (bricks 4 and 6), the same events the
// owner's daily report names (brick 16), with the amount below the plan price.
import {
  DISCOUNT_REASON_LABELS,
  type DiscountReason,
  dec,
  END_REASON_LABELS,
  type EndReason,
  MAX_REPORT_ROWS,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type Body,
  col,
  type Dates,
  periodLabel,
  type Reader,
  row,
  rows,
  table,
} from './context.ts'

type EndedRow = {
  reservation_id: string
  number: string
  guest: string
  room_type: string
  arrival: string
  nights: number
  status: 'no_show' | 'cancelled'
  business_date: string
  reason: string | null
  reason_text: string | null
  by_name: string
  penalty: string | null
  penalty_status: 'to_charge' | 'waived' | 'charged' | null
  waived_by: string | null
}

const sum = (values: readonly string[]) =>
  toAmount(values.reduce((total, v) => total.plus(v), dec('0')))

export async function noShows(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const from = dates.from as string
  const to = dates.to as string
  // The change that ended each stay: its own (one room of a group), or the reservation's.
  const list = await rows<EndedRow>(
    db,
    sql`select st.reservation_id, re.number,
        case when st.name_to_come then 'Name to come' else g.first_name || ' ' || g.last_name end as guest,
        rt.name as room_type, st.arrival::text as arrival, (st.departure - st.arrival) as nights,
        st.status, rc.business_date::text as business_date, rc.after->>'reason' as reason,
        rc.after->>'reasonText' as reason_text, rc.by_name,
        pe.amount::text as penalty, pe.status as penalty_status, pe.waived_by_name as waived_by
      from stays st
      join reservations re on re.id = st.reservation_id
      join guests g on g.id = st.guest_id
      join room_types rt on rt.id = st.room_type_id
      join lateral (select c.id, c.business_date, c.after, c.by_name from reservation_changes c
        where c.reservation_id = st.reservation_id
          and c.kind = (case when st.status = 'no_show' then 'no_show' else 'cancel' end)::reservation_change_kind
          and (c.stay_id = st.id or c.stay_id is null)
        order by c.created_at desc limit 1) rc on true
      left join penalties pe on pe.stay_id = st.id and pe.change_id = rc.id
      where st.organization_id = ${access.organizationId}::uuid
        and st.property_id = ${hotel.id}::uuid
        and st.status in ('no_show', 'cancelled')
        and rc.business_date between ${from}::date and ${to}::date
      order by rc.business_date, re.number
      limit ${MAX_REPORT_ROWS}`,
  )
  const shows = list.filter((r) => r.status === 'no_show')
  const charged = list.filter((r) => r.penalty_status === 'charged')
  const waived = list.filter((r) => r.penalty_status === 'waived')
  const penaltyWords = (r: EndedRow) => {
    if (!r.penalty) return 'None'
    if (r.penalty_status === 'waived') return `Waived by ${r.waived_by ?? 'a manager'}`
    return r.penalty_status === 'charged' ? 'Charged' : 'To charge'
  }
  const reasonOf = (r: EndedRow) =>
    r.status === 'no_show'
      ? 'No-show'
      : r.reason_text || (r.reason ? (END_REASON_LABELS[r.reason as EndReason] ?? r.reason) : null)
  return {
    figures: [
      { label: 'No-shows', value: String(shows.length), kind: 'count', context: null, tone: null },
      {
        label: 'Cancellations',
        value: String(list.length - shows.length),
        kind: 'count',
        context: null,
        tone: null,
      },
      {
        label: 'Penalties charged',
        value: sum(charged.map((r) => r.penalty as string)),
        kind: 'money',
        context: `${charged.length} stays`,
        tone: null,
      },
      {
        label: 'Penalties waived',
        value: sum(waived.map((r) => r.penalty as string)),
        kind: 'money',
        context: `${waived.length} stays`,
        tone: waived.length ? 'amber' : null,
      },
    ],
    tables: [
      table(
        [
          col('date', 'Business date', 'date'),
          col('number', 'Reservation'),
          col('guest', 'Guest'),
          col('type', 'Room type'),
          col('arrival', 'Arrival', 'date'),
          col('nights', 'Nights', 'count'),
          col('reason', 'Why'),
          col('by', 'By'),
          col('penalty', 'Penalty', 'money'),
          col('outcome', 'Penalty status'),
        ],
        list.map((r) =>
          row(
            {
              date: r.business_date,
              number: r.number,
              guest: r.guest,
              type: r.room_type,
              arrival: r.arrival,
              nights: String(r.nights),
              reason: reasonOf(r),
              by: r.by_name,
              penalty: r.penalty,
              outcome: penaltyWords(r),
            },
            {
              reservationId: r.reservation_id,
              tone: r.penalty_status === 'waived' ? 'amber' : null,
            },
          ),
        ),
        { empty: `No no-shows or cancellations in ${periodLabel(from, to)}.` },
      ),
    ],
    notes: ['A penalty is the amount the guest was told under the plan’s policy.'],
    source: `Live · by the business date each stay was cancelled or marked a no-show`,
    empty: null,
  }
}

type DiscountRow = {
  business_date: string
  reservation_id: string | null
  number: string | null
  guest: string | null
  room_type: string | null
  plan: string | null
  percent: string | null
  reason: string | null
  discount_reason: string | null
  actor_name: string | null
  approver_name: string | null
  kind: 'booked' | 'changed'
  amount: string
}

export async function discounts(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const from = dates.from as string
  const to = dates.to as string
  const list = await rows<DiscountRow>(
    db,
    sql`select e.business_date::text as business_date, e.entity_id as reservation_id,
        e.after->>'reservationNumber' as number, e.after->>'guestName' as guest,
        e.after->>'roomTypeName' as room_type, e.after->>'planName' as plan,
        e.after->>'percent' as percent, e.reason, e.after->>'discountReason' as discount_reason,
        e.actor_name, e.after->>'approverName' as approver_name,
        case when e.after ? 'changeId' then 'changed' else 'booked' end as kind,
        -- As recorded: the booking's own figure (from brick 15), a change's discounted nights, or
        -- for a booking recorded before then, its nights as stored now.
        coalesce((e.after->>'belowPlan')::numeric,
          case when jsonb_typeof(e.after->'nights') = 'array'
          then (select sum(greatest((n->>'planPrice')::numeric - (n->>'soldPrice')::numeric, 0))
                from jsonb_array_elements(e.after->'nights') n)
          else (select sum(sn.plan_price - sn.sold_price) from stay_nights sn
                where sn.organization_id = ${access.organizationId}::uuid
                  and sn.stay_id = (e.after->>'stayId')::uuid and sn.sold_price < sn.plan_price)
          end, 0)::numeric(14,2)::text as amount
      from audit_events e
      where e.organization_id = ${access.organizationId}::uuid
        and e.property_id = ${hotel.id}::uuid
        and e.action = 'stay.discount_applied'
        and e.business_date between ${from}::date and ${to}::date
      order by e.business_date, e.created_at
      limit ${MAX_REPORT_ROWS}`,
  )
  const byStaff = new Map<
    string,
    { count: number; amount: ReturnType<typeof dec>; approved: number }
  >()
  for (const r of list) {
    const name = r.actor_name ?? 'Unknown'
    const slot = byStaff.get(name) ?? { count: 0, amount: dec('0'), approved: 0 }
    slot.count += 1
    slot.amount = slot.amount.plus(r.amount)
    if (r.approver_name) slot.approved += 1
    byStaff.set(name, slot)
  }
  const approved = list.filter((r) => r.approver_name).length
  const total = sum(list.map((r) => r.amount))
  const reasonOf = (r: DiscountRow) =>
    r.discount_reason && r.discount_reason !== 'other'
      ? (DISCOUNT_REASON_LABELS[r.discount_reason as DiscountReason] ?? r.reason)
      : r.reason
  return {
    figures: [
      { label: 'Discounts', value: String(list.length), kind: 'count', context: null, tone: null },
      { label: 'Below plan price', value: total, kind: 'money', context: null, tone: null },
      {
        label: 'Approved by a manager',
        value: String(approved),
        kind: 'count',
        context: 'over the person’s limit',
        tone: null,
      },
      { label: 'Staff', value: String(byStaff.size), kind: 'count', context: null, tone: null },
    ],
    tables: [
      table(
        [
          col('date', 'Business date', 'date'),
          col('number', 'Reservation'),
          col('guest', 'Guest'),
          col('plan', 'Room type · plan'),
          col('percent', 'Discount', 'percent'),
          col('amount', 'Below plan', 'money'),
          col('reason', 'Reason'),
          col('by', 'By'),
          col('approver', 'Approved by'),
        ],
        list.map((r) =>
          row(
            {
              date: r.business_date,
              number: r.number,
              guest: r.guest,
              plan: [r.room_type, r.plan].filter(Boolean).join(' · ') || null,
              percent: r.percent ? dec(r.percent).toDecimalPlaces(2).toString() : null,
              amount: r.amount,
              reason:
                `${reasonOf(r) ?? ''}${r.kind === 'changed' ? ' (on a change)' : ''}`.trim() ||
                null,
              by: r.actor_name,
              approver: r.approver_name,
            },
            { reservationId: r.reservation_id },
          ),
        ),
        { title: 'Every discount', empty: `No discounts in ${periodLabel(from, to)}.` },
      ),
      table(
        [
          col('name', 'Staff'),
          col('count', 'Discounts', 'count'),
          col('approved', 'Approved', 'count'),
          col('amount', 'Below plan', 'money'),
        ],
        [...byStaff.entries()]
          .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
          .map(([name, s]) =>
            row({
              name,
              count: String(s.count),
              approved: String(s.approved),
              amount: toAmount(s.amount),
            }),
          ),
        {
          title: 'By staff',
          total: {
            name: 'Total',
            count: String(list.length),
            approved: String(approved),
            amount: total,
          },
          empty: 'Nobody gave a discount in this period.',
        },
      ),
    ],
    notes: [
      'Below plan: the room price under the plan’s price on the discounted nights, as recorded when the discount was given. A discount given again on a change counts the nights that change covered.',
    ],
    source: 'Live · from each discount as it was recorded, by business date',
    empty: null,
  }
}
