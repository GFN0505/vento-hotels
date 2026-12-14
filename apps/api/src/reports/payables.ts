// What we owe (spec: "What we owe", AP ageing): the hotel's approved supplier bills still open as of
// a date, by supplier, in buckets of days past due (not yet due, 1–30, 31–60, 61–90, over 90), with
// the open bills underneath. Built from the bills and their payments as they stood on that date
// (bills dated after it, payments after it and voids before it, by their journal dates), never from
// a summary table.
import {
  AGEING_BUCKET_LABELS,
  AGEING_BUCKETS,
  type AgeingBucket,
  ageingBucket,
  dec,
  formatRateDate,
  toAmount,
  WHT_TO_VERIFY,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { anyToVerify } from '../payables/wht.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Body, col, longDate, type Reader, row, rows, table } from './context.ts'

type OpenBill = {
  id: string
  supplier_id: string
  supplier_name: string
  invoice: string
  bill_date: string
  due_date: string
  total: string
  open: string
}

const sum = (values: string[]) => toAmount(values.reduce((s, v) => s.plus(v), dec('0')))

export async function payables(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  asOf: string,
): Promise<Body> {
  const open = await rows<OpenBill>(
    db,
    sql`
      select b.id, b.supplier_id, s.name as supplier_name, b.supplier_invoice_number as invoice,
        b.bill_date::text, b.due_date::text, b.total::text,
        (b.total - coalesce((
          select sum(case when p.reverses_id is null then p.gross else -p.gross end)
          from bill_payments p where p.bill_id = b.id and p.paid_on <= ${asOf}::date
        ), 0))::text as open
      from bills b
      join suppliers s on s.id = b.supplier_id
      left join ledger_journals vj on vj.id = b.void_journal_id
      where b.organization_id = ${access.organizationId}::uuid
        and b.property_id = ${hotel.id}::uuid
        and b.bill_date <= ${asOf}::date
        and b.journal_id is not null
        and (b.status <> 'void' or vj.date > ${asOf}::date)
      order by lower(s.name), b.due_date, b.id
    `,
  )
  const owing = open.filter((b) => dec(b.open).greaterThan(0))
  const bySupplier = new Map<string, { name: string; buckets: Record<AgeingBucket, string[]> }>()
  for (const bill of owing) {
    const entry = bySupplier.get(bill.supplier_id) ?? {
      name: bill.supplier_name,
      buckets: { current: [], d1_30: [], d31_60: [], d61_90: [], d90: [] },
    }
    entry.buckets[ageingBucket(bill.due_date, asOf)].push(bill.open)
    bySupplier.set(bill.supplier_id, entry)
  }
  const bucketTotal = (b: AgeingBucket) =>
    sum(owing.filter((x) => ageingBucket(x.due_date, asOf) === b).map((x) => x.open))
  const overdue = sum(
    owing.filter((x) => ageingBucket(x.due_date, asOf) !== 'current').map((x) => x.open),
  )
  const notes = [
    `As of ${longDate(asOf)}: approved bills less the payments recorded by then, by days past each bill's due date.`,
  ]
  if (await anyToVerify(db, access.organizationId)) {
    notes.push(
      `${WHT_TO_VERIFY}: the WHT rules are Vento's starting values until finance confirms them.`,
    )
  }
  return {
    figures: [
      {
        label: 'We owe',
        value: sum(owing.map((b) => b.open)),
        kind: 'money',
        context: `${bySupplier.size} ${bySupplier.size === 1 ? 'supplier' : 'suppliers'}`,
        tone: null,
      },
      {
        label: 'Overdue',
        value: overdue,
        kind: 'money',
        context: null,
        tone: dec(overdue).greaterThan(0) ? 'rose' : null,
      },
      {
        label: 'Over 90 days',
        value: bucketTotal('d90'),
        kind: 'money',
        context: null,
        tone: null,
      },
    ],
    tables: [
      table(
        [
          col('supplier', 'Supplier'),
          ...AGEING_BUCKETS.map((b) => col(b, AGEING_BUCKET_LABELS[b], 'money')),
          col('total', 'Total', 'money'),
        ],
        [...bySupplier.values()].map((s) => {
          const cells: Record<string, string | null> = { supplier: s.name }
          for (const b of AGEING_BUCKETS) cells[b] = s.buckets[b].length ? sum(s.buckets[b]) : null
          cells.total = sum(AGEING_BUCKETS.flatMap((b) => s.buckets[b]))
          const late = AGEING_BUCKETS.some((b) => b !== 'current' && s.buckets[b].length > 0)
          return row(cells, { tone: s.buckets.d90.length ? 'rose' : late ? 'amber' : null })
        }),
        {
          title: 'By supplier',
          total: {
            supplier: 'Total',
            ...Object.fromEntries(AGEING_BUCKETS.map((b) => [b, bucketTotal(b)])),
            total: sum(owing.map((b) => b.open)),
          },
          empty: 'Nothing owed to suppliers at this hotel.',
        },
      ),
      table(
        [
          col('supplier', 'Supplier'),
          col('invoice', 'Invoice'),
          col('billDate', 'Bill date'),
          col('dueDate', 'Due'),
          col('total', 'Bill', 'money'),
          col('open', 'Still owed', 'money'),
        ],
        owing.map((b) =>
          row(
            {
              supplier: b.supplier_name,
              invoice: b.invoice,
              billDate: formatRateDate(b.bill_date),
              dueDate: formatRateDate(b.due_date),
              total: toAmount(b.total),
              open: toAmount(b.open),
            },
            { tone: ageingBucket(b.due_date, asOf) === 'current' ? null : 'amber' },
          ),
        ),
        { title: 'Open bills', empty: 'No open bills.' },
      ),
    ],
    notes,
    source: `Bills and payments · as of ${longDate(asOf)}`,
    empty: null,
  }
}
