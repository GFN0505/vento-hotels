// Exceptions (spec: "More lookups"): the owner's daily report's exceptions for a day or a few days,
// counted by kind with their naira, plus late check-outs charged and room moves, from the same
// exceptionsOf the report and the Leakage page use. Counts and money only: no titles, no reasons.
import { dec, EXCEPTION_LABELS, nightsBetween, toAmount } from '@vento/shared'
import { and, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import { folioPostings } from '../../db/schema/folios.ts'
import { reservationChanges } from '../../db/schema/reservations.ts'
import { exceptionsOf } from '../../owner-report/exceptions.ts'
import { requireOwnerReport } from '../../owner-report/read.ts'
import { datesBetween } from '../../reports/context.ts'
import { naira } from '../figures.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { gate, inBatches, linkTo } from './common.ts'

const MAX_DAYS = 7

async function lateAndMoves(ctx: ToolContext, ids: string[], period: Period) {
  const org = ctx.access.organizationId
  const [late, moves] = await Promise.all([
    ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(folioPostings)
      .where(
        and(
          eq(folioPostings.organizationId, org),
          inArray(folioPostings.propertyId, ids),
          eq(folioPostings.chargeCode, 'late_check_out'),
          isNull(folioPostings.reversesId),
          gte(folioPostings.businessDate, period.from),
          lte(folioPostings.businessDate, period.to),
          sql`not exists (select 1 from folio_postings r where r.reverses_id = ${folioPostings.id})`,
        ),
      ),
    ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(reservationChanges)
      .where(
        and(
          eq(reservationChanges.organizationId, org),
          inArray(reservationChanges.propertyId, ids),
          eq(reservationChanges.kind, 'room'),
          gte(reservationChanges.businessDate, period.from),
          lte(reservationChanges.businessDate, period.to),
        ),
      ),
  ])
  return { lateCheckOutsCharged: late[0]?.n ?? 0, roomMoves: moves[0]?.n ?? 0 }
}

export async function dailyExceptions(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, {
    area: "the owner's daily report",
    feature: 'front_desk',
    readers: ['leakage.view'],
  })
  requireOwnerReport(ctx.access)
  if (nightsBetween(period.from, period.to) >= MAX_DAYS) {
    throw new ScopeProblem('Ask for a week or less of exceptions.')
  }
  const live = scope.hotels.filter((h) => h.live)
  const days = datesBetween(period.from, period.to)
  const groups = (
    await inBatches(
      live.flatMap((h) => days.map((d) => ({ h, d }))),
      ({ h, d }) => exceptionsOf(ctx.db, ctx.access, h, d),
    )
  ).flat()
  const byKind = new Map<string, { count: number; amount: ReturnType<typeof dec> }>()
  // Amounts in dollars or pounds aren't added to the naira; they are counted apart.
  let foreignCurrencyItems = 0
  for (const g of groups) {
    const label = EXCEPTION_LABELS[g.type].many
    const slot = byKind.get(label) ?? { count: 0, amount: dec('0') }
    slot.count += g.items.length
    for (const item of g.items) {
      if (!item.amount) continue
      if (item.currency === 'NGN') slot.amount = slot.amount.plus(item.amount)
      else foreignCurrencyItems += 1
    }
    byKind.set(label, slot)
  }
  const ids = live.map((h) => h.id)
  return {
    output: {
      hotels: scope.name,
      dates: period.label,
      exceptions: [...byKind.entries()]
        .sort(([, a], [, z]) => z.count - a.count)
        .map(([kind, s]) => ({
          kind,
          count: s.count,
          amount: s.amount.isZero() ? null : naira(toAmount(s.amount)),
        })),
      foreignCurrencyItems,
      ...(ids.length
        ? await lateAndMoves(ctx, ids, period)
        : { lateCheckOutsCharged: 0, roomMoves: 0 }),
    },
    links: [linkTo('Open Leakage', '/leakage', scope, { date: period.to })],
  }
}
