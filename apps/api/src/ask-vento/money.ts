// Ask Vento's other tools: discounts, voids, comps, rate overrides and refunds (the owner's daily
// report's exceptions, read day by day over the dates), money companies owe (the corporate list's
// Owes segment, from the city ledger balances), and today at a hotel (the front desk's counts).
// Each keeps the reader's own permissions: the services refuse what the person couldn't open. Staff
// names are given; guest names, phones and ID numbers never are.
import {
  addDays,
  dec,
  type ExceptionType,
  nightsBetween,
  RESERVATION_READERS,
  shortDay,
  toAmount,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { owingAccounts } from '../corporate/read.ts'
import { requireCorporateRead, seesFigures } from '../corporate/scope.ts'
import { frontDeskDay } from '../front-desk/home-counts.ts'
import { exceptionsOf } from '../owner-report/exceptions.ts'
import { requireOwnerReport } from '../owner-report/read.ts'
import { naira } from './figures.ts'
import { type Period, type Scope, ScopeProblem } from './scope.ts'
import type { ToolContext, ToolOutput } from './tool-context.ts'
import { gate } from './tools/common.ts'

export const LEAKAGE_KINDS = ['discount', 'void', 'comp', 'rate_override', 'refund'] as const
export type LeakageKind = (typeof LEAKAGE_KINDS)[number]

const KIND_OF: Partial<Record<ExceptionType, LeakageKind>> = {
  discount: 'discount',
  void: 'void',
  pos_void_after_send: 'void',
  pos_comp: 'comp',
  rate_lowered_tonight: 'rate_override',
  refund: 'refund',
}

const KIND_WORDS: Record<LeakageKind, string> = {
  discount: 'Discounts',
  void: 'Voids',
  comp: 'Comps',
  rate_override: 'Rates lowered',
  refund: 'Refunds',
}

// Read day by day, so a range is held to about a quarter.
const MAX_LEAKAGE_DAYS = 92

type Line = {
  id: string
  kind: LeakageKind
  hotel: string
  date: string
  by: string
  approvedBy: string | null
  amount: string
}

type Total = { count: number; amount: ReturnType<typeof dec> }

function totalsBy(lines: readonly Line[], key: (line: Line) => string) {
  const out = new Map<string, Total>()
  for (const line of lines) {
    const slot = out.get(key(line)) ?? { count: 0, amount: dec('0') }
    slot.count += 1
    slot.amount = slot.amount.plus(line.amount)
    out.set(key(line), slot)
  }
  return [...out.entries()]
    .sort((a, b) => b[1].amount.comparedTo(a[1].amount) || b[1].count - a[1].count)
    .map(([name, t]) => ({ name, count: t.count, amount: naira(toAmount(t.amount)) }))
}

async function linesOf(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
  kinds: readonly LeakageKind[],
) {
  const dates = Array.from({ length: nightsBetween(period.from, period.to) + 1 }, (_, i) =>
    addDays(period.from, i),
  )
  const lines: Line[] = []
  for (const hotel of scope.hotels.filter((h) => h.live)) {
    // `live: false` leaves out the aged unmatched payments: not a discount or a void.
    const where = { id: hotel.id, timeZone: hotel.timeZone, live: false }
    const days = await Promise.all(
      dates.map(async (date) => ({
        date,
        groups: await exceptionsOf(ctx.db, ctx.access, where, date),
      })),
    )
    for (const { date, groups } of days) {
      for (const group of groups) {
        const kind = KIND_OF[group.type]
        if (!kind || !kinds.includes(kind)) continue
        for (const item of group.items) {
          // Amounts in another currency stay out of the naira totals.
          if (item.currency !== 'NGN') continue
          lines.push({
            id: item.id,
            kind,
            hotel: hotel.name,
            date,
            by: item.by ?? 'Not recorded',
            approvedBy: item.approvedBy,
            amount: item.amount ?? '0.00',
          })
        }
      }
    }
  }
  return withDiscountAmounts(ctx, lines)
}

// The owner's report lists a discount by its percent; its naira is the room price below the plan
// over the nights as booked, kept on the same audit event (the Discounts report reads it too).
async function withDiscountAmounts(ctx: ToolContext, lines: Line[]): Promise<Line[]> {
  const ids = lines.filter((l) => l.kind === 'discount').map((l) => l.id)
  if (ids.length === 0) return lines
  const rows = await ctx.db.execute<{ id: string; below: string | null }>(sql`
    select id, after->>'belowPlan' as below from audit_events
    where organization_id = ${ctx.access.organizationId}::uuid
      and id = any(${sql.param(ids)}::uuid[])`)
  const below = new Map(rows.rows.map((r) => [r.id, r.below]))
  return lines.map((l) =>
    l.kind === 'discount' && dec(l.amount).isZero()
      ? { ...l, amount: below.get(l.id) ?? l.amount }
      : l,
  )
}

export async function discountsAndVoids(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
  kinds: readonly LeakageKind[] | null,
): Promise<ToolOutput> {
  requireOwnerReport(ctx.access)
  if (nightsBetween(period.from, period.to) >= MAX_LEAKAGE_DAYS) {
    throw new ScopeProblem('Ask about discounts and voids for three months or less at a time.')
  }
  const wanted = kinds && kinds.length > 0 ? kinds : LEAKAGE_KINDS
  const lines = await linesOf(ctx, scope, period, wanted)
  const byHotel = totalsBy(lines, (l) => l.hotel)
  const top = scope.hotels.find((h) => h.name === byHotel[0]?.name) ?? scope.hotels[0]
  const largest = [...lines]
    .sort((a, b) => dec(b.amount).comparedTo(a.amount))
    .slice(0, 10)
    .map((l) => ({
      kind: KIND_WORDS[l.kind],
      amount: naira(l.amount),
      by: l.by,
      approvedBy: l.approvedBy,
      hotel: l.hotel,
      date: l.date,
    }))
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      kinds: wanted.map((k) => KIND_WORDS[k]),
      count: lines.length,
      total: naira(toAmount(lines.reduce((sum, l) => sum.plus(l.amount), dec('0')))),
      byKind: totalsBy(lines, (l) => KIND_WORDS[l.kind]),
      byPerson: totalsBy(lines, (l) => l.by),
      byHotel,
      largest,
    },
    links: top
      ? [
          {
            label: `Open Leakage, ${top.name}, ${shortDay(period.to)}`,
            to: '/leakage',
            search: { date: period.to },
            propertyId: top.id,
          },
        ]
      : [],
  }
}

export async function companyBalances(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  requireCorporateRead(ctx.access)
  if (!seesFigures(ctx.access)) {
    throw new ScopeProblem("You don't see what companies owe. Ask the owner.")
  }
  // Every account owing, never a page of them, so the totals and the largest are right.
  const rows = (await owingAccounts(ctx.db, ctx.access, scope.propertyId ?? undefined)).sort(
    (a, b) => dec(b.balance).comparedTo(a.balance) || a.name.localeCompare(b.name),
  )
  const sum = (pick: (row: (typeof rows)[number]) => string) =>
    naira(toAmount(rows.reduce((total, r) => total.plus(pick(r)), dec('0'))))
  return {
    empty: rows.length === 0,
    output: {
      hotels: scope.name,
      companiesOwing: rows.length,
      totalOwed: sum((r) => r.balance),
      pastTheirTerms: sum((r) => r.ageing.pastTerms),
      over90Days: sum((r) => r.ageing.d90),
      companies: rows.slice(0, 10).map((r) => ({
        company: r.name,
        owes: naira(r.balance),
        pastTheirTerms: naira(r.ageing.pastTerms),
        over90Days: naira(r.ageing.d90),
      })),
    },
    links: [
      {
        label: 'Open Corporate accounts, owing',
        to: '/corporate',
        search: { segment: 'owes' },
        propertyId: scope.propertyId,
      },
    ],
  }
}

export async function todayAtHotel(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  // The front desk's own guard, in Ask Vento's words, so a housekeeping-only member still gets the
  // other parts of today at the hotel beside a plain reason.
  gate(ctx.access, {
    area: 'the front desk',
    feature: 'front_desk',
    readers: RESERVATION_READERS,
  })
  const days = await Promise.all(scope.hotels.map((h) => frontDeskDay(ctx.db, ctx.access, h.id)))
  return {
    output: {
      hotels: days.map((d) => ({
        hotel: d.hotel.name,
        businessDate: d.hotel.businessDate,
        arrivals: d.arrivals,
        departures: d.departures,
        inHouse: d.inHouse,
        roomsOutOfOrder: d.outOfOrder,
      })),
    },
    links: scope.propertyId
      ? [
          {
            label: `Open Front desk, ${scope.name}`,
            to: '/front-desk',
            search: {},
            propertyId: scope.propertyId,
          },
        ]
      : [],
  }
}
