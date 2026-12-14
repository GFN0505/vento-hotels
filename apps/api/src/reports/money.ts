// Cashier shifts over a period, and the two "as of now" money reports: deposits held (brick 10's
// list, whole) and city ledger ageing (brick 12's balances, the accounts owing at this hotel).
// Spec: "The reports".
import {
  type AccountRow,
  AGEING_LABELS,
  dec,
  formatMoney,
  MAX_REPORT_ROWS,
  SHIFT_STATUS_LABELS,
  type ShiftStatus,
  STATUS_LABELS,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { listAccounts } from '../corporate/read.ts'
import { listDeposits } from '../deposits/list.ts'
import type { MoneyDb } from '../folios/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  type Body,
  col,
  type Dates,
  LIVE_SOURCE,
  periodLabel,
  type Reader,
  row,
  rows,
  table,
} from './context.ts'

type ShiftRow = {
  number: number
  business_date: string
  drawer: string
  member_name: string
  status: ShiftStatus
  // Raw SQL returns timestamps as text.
  opened_at: string
  closed_at: string | null
  opening_float: string
  cash: string
  transfer: string
  pos: string
  paystack: string
  total_difference: string | null
  closed_by: string | null
  close_other_reason: string | null
  close_reason: string | null
}

const time = (at: string | null, timeZone: string) =>
  at
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone,
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(at))
    : null

const total = (values: readonly (string | null)[]) =>
  toAmount(values.reduce((sum, v) => sum.plus(v ?? '0'), dec('0')))

export async function shifts(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const from = dates.from as string
  const to = dates.to as string
  // Every shift with leakage.view; otherwise the reader's own.
  const mine = can(access, 'leakage.view') ? sql`` : sql`and s.member_id = ${access.memberId}::uuid`
  // Takings in naira by method (payments in less refunds out). An open shift's are left out: the
  // count is blind until the cashier submits it (brick 9).
  const by = (method: string) =>
    sql`case when s.status = 'open' then null else coalesce((select sum(case when p.direction = 'in' then p.amount_ngn else -p.amount_ngn end)
      from payments p where p.shift_id = s.id and p.method = ${method}), 0)::numeric(14,2)::text end`
  const list = await rows<ShiftRow>(
    db,
    sql`select s.number, s.business_date::text as business_date, d.name as drawer, s.member_name,
        s.status, s.opened_at, s.closed_at, s.opening_float::text as opening_float,
        ${by('cash')} as cash, ${by('bank_transfer')} as transfer, ${by('pos_terminal')} as pos,
        ${by('paystack')} as paystack,
        s.total_difference::text as total_difference,
        case when s.closed_by_member_id is not null and s.closed_by_member_id <> s.member_id
          then s.closed_by_name end as closed_by,
        s.close_other_reason, s.close_reason
      from cashier_shifts s join cash_drawers d on d.id = s.drawer_id
      where s.organization_id = ${access.organizationId}::uuid
        and s.property_id = ${hotel.id}::uuid
        and s.business_date between ${from}::date and ${to}::date ${mine}
      order by s.opened_at
      limit ${MAX_REPORT_ROWS}`,
  )
  const differences = list.filter((s) => s.total_difference && !dec(s.total_difference).isZero())
  const forOthers = list.filter((s) => s.closed_by)
  return {
    figures: [
      {
        label: 'Shifts',
        value: String(list.length),
        kind: 'count',
        context: `${list.filter((s) => s.status === 'open').length} open`,
        tone: null,
      },
      {
        label: 'Cash taken',
        value: total(list.map((s) => s.cash)),
        kind: 'money',
        context: 'counted shifts',
        tone: null,
      },
      {
        label: 'With a difference',
        value: String(differences.length),
        kind: 'count',
        context: `net ${formatMoney({ amount: total(differences.map((s) => s.total_difference)), currency: 'NGN' })}`,
        tone: differences.length ? 'amber' : null,
      },
      {
        label: 'Closed for someone else',
        value: String(forOthers.length),
        kind: 'count',
        context: null,
        tone: forOthers.length ? 'amber' : null,
      },
    ],
    tables: [
      table(
        [
          col('shift', 'Shift'),
          col('date', 'Business date', 'date'),
          col('drawer', 'Drawer'),
          col('cashier', 'Cashier'),
          col('opened', 'Opened'),
          col('closed', 'Closed'),
          col('float', 'Float', 'money'),
          col('cash', 'Cash (₦ applied)', 'signed'),
          col('transfer', 'Transfer', 'signed'),
          col('pos', 'POS', 'signed'),
          col('paystack', 'Paystack', 'signed'),
          col('difference', 'Difference', 'signed'),
          col('note', 'Note'),
        ],
        list.map((s) =>
          row(
            {
              shift: `Shift ${s.number}`,
              date: s.business_date,
              drawer: s.drawer,
              cashier: s.member_name,
              opened: time(s.opened_at, hotel.timeZone),
              closed:
                s.status === 'closed'
                  ? time(s.closed_at, hotel.timeZone)
                  : SHIFT_STATUS_LABELS[s.status],
              float: s.opening_float,
              cash: s.cash,
              transfer: s.transfer,
              pos: s.pos,
              paystack: s.paystack,
              difference: s.total_difference,
              note: s.closed_by
                ? `Closed by ${s.closed_by}${s.close_other_reason ? ` · ${s.close_other_reason}` : ''}`
                : s.close_reason,
            },
            {
              tone:
                s.closed_by || (s.total_difference && !dec(s.total_difference).isZero())
                  ? 'amber'
                  : null,
            },
          ),
        ),
        {
          total: {
            shift: 'Total',
            cash: total(list.map((s) => s.cash)),
            transfer: total(list.map((s) => s.transfer)),
            pos: total(list.map((s) => s.pos)),
            paystack: total(list.map((s) => s.paystack)),
            difference: total(list.map((s) => s.total_difference)),
          },
          empty: `No cashier shifts in ${periodLabel(from, to)}.`,
        },
      ),
    ],
    notes: [
      'Takings in naira as applied to folios: payments in less refunds out on the shift. Foreign cash and change given are counted per currency in the shift’s own count. An open shift’s takings show once it is counted.',
      ...(can(access, 'leakage.view') ? [] : ['Only your own shifts.']),
    ],
    source: 'Live · by the business date each shift opened',
    empty: null,
  }
}

export async function deposits(db: MoneyDb, access: Access, hotel: BookingHotel): Promise<Body> {
  const list = await listDeposits(db, access, {
    propertyId: hotel.id,
    segment: 'all',
    page: 1,
    pageSize: MAX_REPORT_ROWS,
  })
  const s = list.stats
  return {
    figures: [
      {
        label: 'Deposits held',
        value: s.held,
        kind: 'money',
        context: `${s.count} folios`,
        tone: null,
      },
      { label: 'Up to 30 days', value: s.recent, kind: 'money', context: null, tone: null },
      { label: '31–90 days', value: s.aging, kind: 'money', context: null, tone: null },
      {
        label: 'To decide',
        value: String(s.needsDecision),
        kind: 'count',
        context: 'cancelled or no-show',
        tone: s.needsDecision ? 'amber' : null,
      },
    ],
    tables: [
      table(
        [
          col('number', 'Reservation'),
          col('guest', 'Guest'),
          col('arrival', 'Arrival', 'date'),
          col('status', 'Status'),
          col('paid', 'Paid by'),
          col('age', 'Days held', 'count'),
          col('held', 'Held', 'money'),
        ],
        list.items.map((d) =>
          row(
            {
              number: d.number,
              guest: d.guestName,
              arrival: d.arrival,
              status: STATUS_LABELS[d.status],
              paid: d.paidBy,
              age: String(d.ageDays),
              held: d.held,
            },
            { reservationId: d.reservationId, tone: d.needsDecision ? 'amber' : null },
          ),
        ),
        {
          total: { number: 'Total', held: s.held },
          empty: 'No deposits held.',
        },
      ),
    ],
    notes: [
      'Money received for stays not yet started: not revenue until applied at check-in.',
      ...(dec(s.old).isZero()
        ? []
        : [`Over 90 days: ${formatMoney({ amount: s.old, currency: 'NGN' })}.`]),
    ],
    source: LIVE_SOURCE(hotel),
    empty: null,
  }
}

export async function ageing(db: Reader, access: Access, hotel: BookingHotel): Promise<Body> {
  const accounts: AccountRow[] = []
  for (let page = 1; accounts.length < MAX_REPORT_ROWS; page += 1) {
    const list = await listAccounts(db, access, {
      propertyId: hotel.id,
      segment: 'owes',
      page,
      pageSize: 100,
    })
    accounts.push(...list.items)
    if (page * list.pageSize >= list.total) break
  }
  const owing = accounts.filter((a) => a.figures)
  const sumOf = (pick: (a: AccountRow) => string) =>
    total(owing.map((a) => (a.figures ? pick(a) : '0')))
  const [b0, b1, b2, b3] = AGEING_LABELS
  return {
    figures: [
      {
        label: 'Owed to this hotel',
        value: sumOf((a) => a.figures?.balance ?? '0'),
        kind: 'money',
        context: `${owing.length} companies`,
        tone: null,
      },
      {
        label: 'Past terms',
        value: sumOf((a) => a.figures?.ageing.pastTerms ?? '0'),
        kind: 'money',
        context: null,
        tone: null,
      },
      {
        label: 'Over 90 days',
        value: sumOf((a) => a.figures?.ageing.d90 ?? '0'),
        kind: 'money',
        context: null,
        tone: null,
      },
    ],
    tables: [
      table(
        [
          col('number', 'Account'),
          col('name', 'Company'),
          col('d0', b0, 'money'),
          col('d31', b1, 'money'),
          col('d61', b2, 'money'),
          col('d90', b3, 'money'),
          col('past', 'Past terms', 'money'),
          // Stage 5 brick 3: receipts and credit notes not on any invoice lower the balance but
          // don't age.
          col('unallocated', 'Unallocated', 'money'),
          col('balance', 'Balance', 'signed'),
        ],
        owing.map((a) => {
          const g = a.figures?.ageing
          return row(
            {
              number: a.number,
              name: a.name,
              d0: g?.d0_30 ?? null,
              d31: g?.d31_60 ?? null,
              d61: g?.d61_90 ?? null,
              d90: g?.d90 ?? null,
              past: g?.pastTerms ?? null,
              unallocated: g?.credit ?? null,
              balance: a.figures?.balance ?? null,
            },
            {
              tone:
                g && dec(g.d90).greaterThan(0)
                  ? 'rose'
                  : g && dec(g.pastTerms).greaterThan(0)
                    ? 'amber'
                    : null,
            },
          )
        }),
        {
          total: {
            number: 'Total',
            d0: sumOf((a) => a.figures?.ageing.d0_30 ?? '0'),
            d31: sumOf((a) => a.figures?.ageing.d31_60 ?? '0'),
            d61: sumOf((a) => a.figures?.ageing.d61_90 ?? '0'),
            d90: sumOf((a) => a.figures?.ageing.d90 ?? '0'),
            past: sumOf((a) => a.figures?.ageing.pastTerms ?? '0'),
            unallocated: sumOf((a) => a.figures?.ageing.credit ?? '0'),
            balance: sumOf((a) => a.figures?.balance ?? '0'),
          },
          empty: 'No company owes this hotel anything.',
        },
      ),
    ],
    notes: [
      'By days since each invoice was issued, on what is still open on it after the payments, credit notes and WHT allocated to it.',
    ],
    source: LIVE_SOURCE(hotel),
    empty: null,
  }
}
