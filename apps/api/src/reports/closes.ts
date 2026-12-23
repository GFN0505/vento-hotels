// The reports that read night audit's day closes only (spec: "The reports"; decision 0036): the
// manager's flash, revenue by department and payment method, and the tax summary. A closed day's
// figures are frozen, so these never change after the close; corrections land on later dates.
// Dates still open, or before the hotel's first close, are named in a note, never estimated.
import {
  type DayCloseFigures,
  DEPARTMENT_LABELS,
  type Department,
  dec,
  formatMoney,
  monthStart,
  PAYMENT_METHOD_INFO,
  type PaymentMethod,
  ROOM_FIGURES,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, gte, lte } from 'drizzle-orm'
import { roomRevenueOf } from '../analytics/days.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type Body,
  col,
  type Dates,
  datesBetween,
  longDate,
  periodLabel,
  type Reader,
  row,
  shortDate,
  table,
} from './context.ts'

export type Close = {
  businessDate: string
  closedAt: Date
  closedByName: string
  figures: DayCloseFigures
}

const D = dec
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export async function closesIn(
  db: Reader,
  organizationId: string,
  hotel: BookingHotel,
  from: string,
  to: string,
) {
  const list = await db
    .select({
      businessDate: dayCloses.businessDate,
      closedAt: dayCloses.closedAt,
      closedByName: dayCloses.closedByName,
      figures: dayCloses.figures,
    })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.propertyId, hotel.id),
        gte(dayCloses.businessDate, from),
        lte(dayCloses.businessDate, to),
      ),
    )
    .orderBy(asc(dayCloses.businessDate))
  return list as Close[]
}

const clock = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at)

export const methodLabel = (method: string) =>
  PAYMENT_METHOD_INFO[method as PaymentMethod]?.label ??
  (method === 'paystack'
    ? 'Paystack'
    : method === 'city_ledger'
      ? 'City ledger'
      : method === 'brought_forward'
        ? 'Brought forward'
        : method)

const departmentLabel = (department: string) =>
  DEPARTMENT_LABELS[department as Department] ?? 'Other'

// What a set of closes adds up to (also Home's group figures, across hotels).
export function sumCloses(list: readonly Close[]) {
  const sum = {
    available: 0,
    occupied: 0,
    guests: 0,
    arrivals: 0,
    departures: 0,
    noShows: 0,
    roomNights: D('0'),
    departments: new Map<string, ReturnType<typeof D>>(),
    taxes: new Map<
      string,
      { name: string; rate: string; base: ReturnType<typeof D>; amount: ReturnType<typeof D> }
    >(),
    taxTotal: D('0'),
    methods: new Map<
      string,
      { in: ReturnType<typeof D>; out: ReturnType<typeof D>; count: number }
    >(),
    received: D('0'),
    refunded: D('0'),
    revenue: D('0'),
    corrections: D('0'),
    foreign: new Map<string, ReturnType<typeof D>>(),
  }
  for (const { figures: f } of list) {
    // The close's own room revenue (by service date, the day ADR's numerator), so the month's ADR
    // and RevPAR are Analytics' (stage-6-analytics.md); a version 1 close uses its revenue lines.
    sum.roomNights = sum.roomNights.plus(roomRevenueOf(f))
    sum.available += f.rooms.available
    sum.occupied += f.rooms.occupied
    sum.guests += f.rooms.guestsInHouse
    sum.arrivals += f.rooms.arrivals
    sum.departures += f.rooms.departures
    sum.noShows += f.rooms.noShows
    sum.revenue = sum.revenue.plus(f.revenueNet)
    sum.corrections = sum.corrections.plus(f.corrections)
    for (const line of f.revenue) {
      const label = departmentLabel(line.department)
      sum.departments.set(label, (sum.departments.get(label) ?? D('0')).plus(line.net))
    }
    for (const t of f.taxes) {
      const key = `${t.name}|${t.ratePercent}`
      const slot = sum.taxes.get(key) ?? {
        name: t.name,
        rate: t.ratePercent,
        base: D('0'),
        amount: D('0'),
      }
      slot.base = slot.base.plus(t.base)
      slot.amount = slot.amount.plus(t.amount)
      sum.taxes.set(key, slot)
      sum.taxTotal = sum.taxTotal.plus(t.amount)
    }
    for (const p of f.payments) {
      const label = methodLabel(p.method)
      const slot = sum.methods.get(label) ?? { in: D('0'), out: D('0'), count: 0 }
      if (p.direction === 'in') {
        slot.in = slot.in.plus(p.amountNgn)
        sum.received = sum.received.plus(p.amountNgn)
      } else {
        slot.out = slot.out.plus(p.amountNgn)
        sum.refunded = sum.refunded.plus(p.amountNgn)
      }
      slot.count += p.count
      sum.methods.set(label, slot)
    }
    for (const c of f.foreignCash) {
      sum.foreign.set(c.currency, (sum.foreign.get(c.currency) ?? D('0')).plus(c.amount))
    }
  }
  return sum
}

type Sum = ReturnType<typeof sumCloses>

export const occupancy = (s: Sum) =>
  s.available ? D(String(s.occupied)).div(s.available).times(100).toFixed(1) : '0.0'
export const adr = (s: Sum) => (s.occupied ? toAmount(s.roomNights.div(s.occupied)) : '0.00')
export const revpar = (s: Sum) => (s.available ? toAmount(s.roomNights.div(s.available)) : '0.00')
const dept = (s: Sum, label: string) => toAmount(s.departments.get(label) ?? D('0'))
const otherRevenue = (s: Sum) =>
  toAmount(
    [...s.departments.entries()]
      .filter(([label]) => !['Rooms', 'Food', 'Drinks'].includes(label))
      .reduce((sum, [, v]) => sum.plus(v), s.corrections),
  )

function sourceOf(list: readonly Close[], hotel: BookingHotel): string {
  if (list.length === 1) {
    const [c] = list as [Close]
    return `From night audit's close of ${longDate(c.businessDate)} · closed ${clock(c.closedAt, hotel.timeZone)} by ${c.closedByName}`
  }
  return `From night audit's ${list.length} day closes`
}

// Dates in the period with no close: still open (the business date), or never closed (before the
// hotel's first night audit).
function missingNote(hotel: BookingHotel, from: string, to: string, list: readonly Close[]) {
  const closed = new Set(list.map((c) => c.businessDate))
  const missing = datesBetween(from, to).filter((d) => !closed.has(d))
  if (missing.length === 0) return null
  const open = missing.filter((d) => d >= hotel.businessDate)
  const never = missing.filter((d) => d < hotel.businessDate)
  const parts: string[] = []
  if (never.length) {
    parts.push(
      never.length === 1
        ? `No day close for ${longDate(never[0] as string)}.`
        : `No day close for ${never.length} of these dates (${shortDate(never[0] as string)}–${shortDate(never.at(-1) as string)}).`,
    )
  }
  if (open.length) {
    parts.push(`${longDate(hotel.businessDate)} is still open: its figures come after night audit.`)
  }
  return parts.join(' ')
}

const noClose = (hotel: BookingHotel, from: string, to: string) =>
  `No day close for ${periodLabel(from, to)} at ${hotel.name}. Figures come from night audit: run it to close a day.`

export async function flash(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const date = dates.date as string
  const month = await closesIn(db, access.organizationId, hotel, monthStart(date), date)
  const day = month.filter((c) => c.businessDate === date)
  if (day.length === 0) {
    const empty =
      date >= hotel.businessDate
        ? `${longDate(date)} is still open. Its flash is ready after night audit.`
        : `No day close for ${longDate(date)} at ${hotel.name}. The flash comes from night audit.`
    return { figures: [], tables: [], notes: [], source: '', empty }
  }
  const d = sumCloses(day)
  const m = sumCloses(month)
  const r = (day[0] as Close).figures.rooms
  const missing = missingNote(hotel, monthStart(date), date, month)
  const line = (label: string, today: string, mtd: string) =>
    row({ line: label, day: today, month: mtd })
  const lines = [
    line('Room revenue', dept(d, 'Rooms'), dept(m, 'Rooms')),
    line('Food', dept(d, 'Food'), dept(m, 'Food')),
    line('Drinks', dept(d, 'Drinks'), dept(m, 'Drinks')),
    line('Other', otherRevenue(d), otherRevenue(m)),
    line('Total revenue', toAmount(d.revenue), toAmount(m.revenue)),
    line('Taxes and service charge', toAmount(d.taxTotal), toAmount(m.taxTotal)),
    line('Payments received', toAmount(d.received), toAmount(m.received)),
    line('Refunds', toAmount(d.refunded), toAmount(m.refunded)),
  ]
  return {
    figures: [
      {
        label: 'Occupancy',
        value: r.occupancyPercent,
        kind: 'percent',
        context: `${r.occupied} of ${r.available} rooms · month ${occupancy(m)}%`,
        tone: null,
      },
      {
        label: ROOM_FIGURES.adr.name,
        value: r.adr,
        kind: 'money',
        context: `${ROOM_FIGURES.adr.code} · month ${naira(adr(m))}`,
        tone: null,
      },
      {
        label: ROOM_FIGURES.revpar.name,
        value: r.revpar,
        kind: 'money',
        context: `${ROOM_FIGURES.revpar.code} · month ${naira(revpar(m))}`,
        tone: null,
      },
      {
        label: 'Total revenue',
        value: toAmount(d.revenue),
        kind: 'money',
        context: `${r.guestsInHouse} guests in house`,
        tone: null,
      },
    ],
    tables: [
      table(
        [
          col('line', 'Line'),
          col('day', shortDate(date), 'money'),
          col('month', 'Month to date', 'money'),
        ],
        lines,
        { empty: 'Nothing for this date.' },
      ),
    ],
    notes: [
      'Revenue excludes service charge and taxes.',
      `Month to date: ${month.length === 1 ? '1 closed day' : `${month.length} closed days`} from ${shortDate(monthStart(date))}.`,
      ...(missing ? [missing] : []),
    ],
    source: sourceOf(day, hotel),
    empty: null,
  }
}

export async function revenue(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const from = dates.from as string
  const to = dates.to as string
  const list = await closesIn(db, access.organizationId, hotel, from, to)
  if (list.length === 0) {
    return { figures: [], tables: [], notes: [], source: '', empty: noClose(hotel, from, to) }
  }
  const s = sumCloses(list)
  const departments = [...s.departments.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const methods = [...s.methods.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const missing = missingNote(hotel, from, to, list)
  return {
    figures: [
      {
        label: 'Revenue before taxes',
        value: toAmount(s.revenue),
        kind: 'money',
        context: `${list.length} closed days`,
        tone: null,
      },
      {
        label: 'Room revenue',
        value: dept(s, 'Rooms'),
        kind: 'money',
        context: `Average room price ${naira(adr(s))}`,
        tone: null,
      },
      { label: 'Received', value: toAmount(s.received), kind: 'money', context: null, tone: null },
      { label: 'Refunded', value: toAmount(s.refunded), kind: 'money', context: null, tone: null },
    ],
    tables: [
      table(
        [col('department', 'Department'), col('net', 'Revenue before taxes', 'signed')],
        [
          ...departments.map(([label, net]) => row({ department: label, net: toAmount(net) })),
          ...(s.corrections.isZero()
            ? []
            : [
                row({ department: 'Corrections', net: toAmount(s.corrections) }, { tone: 'muted' }),
              ]),
        ],
        {
          title: 'Revenue by department',
          total: { department: 'Total', net: toAmount(s.revenue) },
          empty: 'No revenue in this period.',
        },
      ),
      table(
        [
          col('method', 'Method'),
          col('count', 'Payments', 'count'),
          col('in', 'Received', 'money'),
          col('out', 'Refunded', 'money'),
          col('net', 'Net', 'signed'),
        ],
        methods.map(([label, m]) =>
          row({
            method: label,
            count: String(m.count),
            in: toAmount(m.in),
            out: toAmount(m.out),
            net: toAmount(m.in.minus(m.out)),
          }),
        ),
        {
          title: 'Payments by method',
          total: {
            method: 'Total',
            count: String(methods.reduce((n, [, m]) => n + m.count, 0)),
            in: toAmount(s.received),
            out: toAmount(s.refunded),
            net: toAmount(s.received.minus(s.refunded)),
          },
          empty: 'No payments in this period.',
        },
      ),
    ],
    notes: [
      'Revenue excludes service charge and taxes. Payments are in naira as applied.',
      ...[...s.foreign.entries()].map(
        ([currency, amount]) => `Foreign cash tendered: ${currency} ${toAmount(amount)}.`,
      ),
      ...(missing ? [missing] : []),
    ],
    source: sourceOf(list, hotel),
    empty: null,
  }
}

export async function taxSummary(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  dates: Dates,
): Promise<Body> {
  const from = dates.from as string
  const to = dates.to as string
  const list = await closesIn(db, access.organizationId, hotel, from, to)
  if (list.length === 0) {
    return { figures: [], tables: [], notes: [], source: '', empty: noClose(hotel, from, to) }
  }
  const s = sumCloses(list)
  const lines = [...s.taxes.values()]
  const missing = missingNote(hotel, from, to, list)
  return {
    figures: [
      {
        label: 'Taxes and service charge',
        value: toAmount(s.taxTotal),
        kind: 'money',
        context: `${list.length} closed days`,
        tone: null,
      },
      {
        label: 'Revenue before taxes',
        value: toAmount(s.revenue),
        kind: 'money',
        context: null,
        tone: null,
      },
    ],
    tables: [
      table(
        [
          col('name', 'Tax or charge'),
          col('rate', 'Rate', 'percent'),
          col('base', 'Charged on', 'signed'),
          col('amount', 'Amount', 'signed'),
        ],
        lines.map((t) =>
          row({ name: t.name, rate: t.rate, base: toAmount(t.base), amount: toAmount(t.amount) }),
        ),
        {
          total: { name: 'Total', rate: null, base: null, amount: toAmount(s.taxTotal) },
          empty: 'No taxes in this period.',
        },
      ),
    ],
    notes: [
      'From the tax lines posted with each charge, by rate in force on its business date.',
      ...(missing ? [missing] : []),
    ],
    source: sourceOf(list, hotel),
    empty: null,
  }
}
