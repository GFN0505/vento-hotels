// Stock & variance (spec: "Report"): the hotel's stores now, each item with quantity on hand,
// average cost and value; and the counts posted in the period with their differences. Built from
// the movements and counts, never a summary table. Only for STOCK_VALUE_READERS (GM, finance, owner).
import {
  dec,
  formatRateDate,
  quantityText,
  STOCK_COUNT_STATUS_LABELS,
  type StockCountStatus,
  stockValue,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Body, col, periodLabel, type Reader, row, rows, table } from './context.ts'

type Held = {
  store: string
  item: string
  unit: string
  on_hand: string
  reorder: string
  average_cost: string
}

type Counted = {
  store: string
  business_date: string
  status: StockCountStatus
  total: string
  submitted_by_name: string
  approver_name: string | null
  counted: number
  short: string
  over: string
}

const sum = (values: string[]) => toAmount(values.reduce((s, v) => s.plus(v), dec('0')))

export async function stockVariance(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  from: string,
  to: string,
): Promise<Body> {
  const held = await rows<Held>(
    db,
    sql`
      select s.name as store, i.name as item, i.issue_unit as unit,
        coalesce((select sum(m.quantity) from stock_movements m where m.store_item_id = si.id), 0)::text
          as on_hand,
        si.reorder_level::text as reorder, si.average_cost::text as average_cost
      from store_items si
      join stores s on s.id = si.store_id
      join stock_items i on i.id = si.item_id
      where si.organization_id = ${access.organizationId}::uuid
        and si.property_id = ${hotel.id}::uuid
        and s.archived_at is null and i.archived_at is null
      order by lower(s.name), lower(i.name)
    `,
  )
  const counts = await rows<Counted>(
    db,
    sql`
      select s.name as store,
        coalesce(c.posted_business_date, c.business_date)::text as business_date,
        c.status, c.total::text, c.submitted_by_name,
        c.approver_name,
        (select count(*)::int from stock_count_lines l where l.count_id = c.id and l.counted is not null)
          as counted,
        coalesce((select sum(l.value) from stock_count_lines l where l.count_id = c.id and l.value < 0), 0)::text
          as short,
        coalesce((select sum(l.value) from stock_count_lines l where l.count_id = c.id and l.value > 0), 0)::text
          as over
      from stock_counts c
      join stores s on s.id = c.store_id
      where c.organization_id = ${access.organizationId}::uuid
        and c.property_id = ${hotel.id}::uuid
        -- A count belongs to the date it posted, like its journal; one not posted to its submit date.
        and coalesce(c.posted_business_date, c.business_date) between ${from}::date and ${to}::date
      order by coalesce(c.posted_business_date, c.business_date) desc, c.created_at desc
    `,
  )
  const values = held.map((h) => stockValue(h.on_hand, h.average_cost))
  const posted = counts.filter((c) => c.status === 'posted')
  const net = sum(posted.map((c) => c.total))
  const below = held.filter((h) => dec(h.on_hand).lessThanOrEqualTo(h.reorder)).length
  return {
    figures: [
      { label: 'Stock value', value: sum(values), kind: 'money', context: null, tone: null },
      {
        label: 'Count differences',
        value: net,
        kind: 'signed',
        context: `${posted.length} ${posted.length === 1 ? 'count' : 'counts'} posted`,
        tone: dec(net).isNegative() ? 'rose' : null,
      },
      {
        label: 'Below reorder level',
        value: String(below),
        kind: 'count',
        context: null,
        tone: below > 0 ? 'amber' : null,
      },
    ],
    tables: [
      table(
        [
          col('store', 'Store'),
          col('item', 'Item'),
          col('onHand', 'On hand'),
          col('averageCost', 'Average cost'),
          col('value', 'Value', 'money'),
        ],
        held.map((h, i) =>
          row(
            {
              store: h.store,
              item: h.item,
              onHand: `${quantityText(h.on_hand)} ${h.unit}`,
              averageCost: dec(h.average_cost).toFixed(4),
              value: values[i] ?? '0.00',
            },
            { tone: dec(h.on_hand).lessThanOrEqualTo(h.reorder) ? 'amber' : null },
          ),
        ),
        {
          title: 'Stock now',
          total: { store: 'Total', value: sum(values) },
          empty: 'No stock in this hotel’s stores.',
        },
      ),
      table(
        [
          col('date', 'Date', 'date'),
          col('store', 'Store'),
          col('status', 'Status'),
          col('counted', 'Items counted', 'count'),
          col('short', 'Short', 'money'),
          col('over', 'Over', 'money'),
          col('total', 'Difference', 'signed'),
          col('by', 'Counted by'),
          col('approver', 'Approved by'),
        ],
        counts.map((c) =>
          row(
            {
              date: c.business_date,
              store: c.store,
              status: STOCK_COUNT_STATUS_LABELS[c.status],
              counted: String(c.counted),
              short: toAmount(dec(c.short).abs()),
              over: toAmount(c.over),
              total: toAmount(c.total),
              by: c.submitted_by_name,
              approver: c.status === 'posted' ? c.approver_name : null,
            },
            { tone: c.status === 'cancelled' ? 'muted' : null },
          ),
        ),
        {
          title: 'Counts',
          total: { date: 'Posted', total: net },
          empty: 'No counts in this period.',
        },
      ),
    ],
    notes: [
      `Stock now is at ${formatRateDate(hotel.businessDate, true)}; value is quantity × average cost.`,
      'A count waiting for approval or cancelled changes no stock.',
    ],
    source: `Stores, stock movements and counts · ${periodLabel(from, to)}`,
    empty: null,
  }
}
