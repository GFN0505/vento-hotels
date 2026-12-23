// Room checks (owner, 23 Dec 2026): sleepers (vacant at the front desk, found occupied) and skippers
// (the reverse) found in a period by hotel, open or resolved, the open ones oldest first (room,
// kind, when and who checked; never the guest on the stay or the resolution's words), and today's
// checks sent and late. Gated as Leakage reads them (requireDiscrepancyRead: the front desk switch
// and leakage.view or room_discrepancy.resolve). No money is stored on a discrepancy, so none is
// given.
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { roomChecks, roomDiscrepancies } from '../../db/schema/room-checks.ts'
import { requireDiscrepancyRead } from '../../room-checks/context.ts'
import { lateChecks } from '../../room-checks/due.ts'
import { type Period, type Scope, ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { guard, inBatches, LIST_CAP, linkTo } from './common.ts'

export async function roomChecksFound(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  const { access, db } = ctx
  if (!access.features.includes('front_desk')) {
    throw new ScopeProblem("You don't have room checks in Vento.")
  }
  guard(access, 'room checks', requireDiscrepancyRead)
  const org = access.organizationId
  const ids = scope.hotels.map((h) => h.id)
  const found = ids.length
    ? await db
        .select({
          propertyId: roomDiscrepancies.propertyId,
          kind: roomDiscrepancies.kind,
          status: roomDiscrepancies.status,
          n: sql<number>`count(*)::int`,
        })
        .from(roomDiscrepancies)
        .where(
          and(
            eq(roomDiscrepancies.organizationId, org),
            inArray(roomDiscrepancies.propertyId, ids),
            gte(roomDiscrepancies.businessDate, period.from),
            lte(roomDiscrepancies.businessDate, period.to),
          ),
        )
        .groupBy(roomDiscrepancies.propertyId, roomDiscrepancies.kind, roomDiscrepancies.status)
    : []
  // Open now, whenever found (night audit lists them too): counted apart, so the list read per hotel
  // stops at the cap.
  const openCounts = ids.length
    ? await db
        .select({ propertyId: roomDiscrepancies.propertyId, n: sql<number>`count(*)::int` })
        .from(roomDiscrepancies)
        .where(
          and(
            eq(roomDiscrepancies.organizationId, org),
            inArray(roomDiscrepancies.propertyId, ids),
            eq(roomDiscrepancies.status, 'open'),
          ),
        )
        .groupBy(roomDiscrepancies.propertyId)
    : []
  const openAt = (propertyId: string) =>
    db
      .select({
        kind: roomDiscrepancies.kind,
        room: roomDiscrepancies.roomNumber,
        roomType: roomDiscrepancies.roomTypeName,
        time: roomDiscrepancies.slot,
        businessDate: roomDiscrepancies.businessDate,
        checkedBy: roomDiscrepancies.checkedByName,
      })
      .from(roomDiscrepancies)
      .where(
        and(
          eq(roomDiscrepancies.organizationId, org),
          eq(roomDiscrepancies.propertyId, propertyId),
          eq(roomDiscrepancies.status, 'open'),
        ),
      )
      .orderBy(asc(roomDiscrepancies.checkedAt), asc(roomDiscrepancies.roomNumber))
      .limit(LIST_CAP)
  const hotels = await inBatches(scope.hotels, async (hotel) => {
    const hotelScope = { organizationId: org, propertyId: hotel.id }
    const openTotal = openCounts.find((o) => o.propertyId === hotel.id)?.n ?? 0
    const [late, [sent], openNow] = await Promise.all([
      lateChecks(db, hotelScope, hotel),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(roomChecks)
        .where(
          and(
            eq(roomChecks.organizationId, org),
            eq(roomChecks.propertyId, hotel.id),
            eq(roomChecks.businessDate, hotel.businessDate),
          ),
        ),
      openTotal ? openAt(hotel.id) : [],
    ])
    const count = (kind: string, status?: string) =>
      found
        .filter(
          (f) => f.propertyId === hotel.id && f.kind === kind && (!status || f.status === status),
        )
        .reduce((sum, f) => sum + f.n, 0)
    return {
      hotel: hotel.name,
      sleepers: { found: count('sleeper'), stillOpen: count('sleeper', 'open') },
      skippers: { found: count('skipper'), stillOpen: count('skipper', 'open') },
      openNowOldestFirst: openNow,
      moreOpen: Math.max(0, openTotal - openNow.length),
      today: {
        businessDate: hotel.businessDate,
        floorChecksSent: sent?.n ?? 0,
        lateNow: late.map((l) => ({ time: l.time, floor: l.floor })),
      },
    }
  })
  return {
    output: { dates: period.label, hotels },
    links: [linkTo('Open Leakage', '/leakage', scope, { date: period.to })],
    empty: found.length === 0 && openCounts.length === 0,
  }
}
