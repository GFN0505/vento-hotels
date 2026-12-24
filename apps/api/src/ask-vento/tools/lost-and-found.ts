// Lost and found (brick 1g, the `lostAndFound` part of today_at_hotel): items still stored at each
// hotel, the oldest one's age in days, how many were found in a room or elsewhere, how many are ID
// documents, how many owners have been contacted, and how many are due (past their keep-until date,
// or ID documents, which are never kept), by the hotel's business date, as the Lost and found page
// counts them. Gated as that page is (requireRead). Vento keeps no kind of item beyond ID documents,
// and the description staff typed is never given (it can name the guest), nor who it belonged to.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { lostItems } from '../../db/schema/lost-and-found.ts'
import { requireRead } from '../../lost-and-found/context.ts'
import type { Scope } from '../scope.ts'
import { ScopeProblem } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, daysBetween, guard, hotelLink } from './common.ts'

export async function lostAndFoundNow(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  if (!ctx.access.features.includes('housekeeping')) {
    throw new ScopeProblem("You don't have lost and found in Vento.")
  }
  guard(ctx.access, 'lost and found', requireRead)
  const ids = scope.hotels.map((h) => h.id)
  const rows = ids.length
    ? await ctx.db
        .select({
          propertyId: lostItems.propertyId,
          stored: sql<number>`count(*)::int`,
          inRooms: sql<number>`count(*) filter (where ${lostItems.roomId} is not null)::int`,
          idDocuments: sql<number>`count(*) filter (where ${lostItems.idDocuments})::int`,
          contacted: sql<number>`count(*) filter (where ${lostItems.contactedAt} is not null)::int`,
          oldestFound: sql<string>`min(${lostItems.foundBusinessDate})::text`,
          // Past keep-until by each hotel's own business date.
          pastKeptUntil: sql<number>`count(*) filter (where ${lostItems.keptUntil} < (select p.business_date from properties p where p.id = ${lostItems.propertyId}))::int`,
          due: sql<number>`count(*) filter (where ${lostItems.idDocuments} or ${lostItems.keptUntil} < (select p.business_date from properties p where p.id = ${lostItems.propertyId}))::int`,
        })
        .from(lostItems)
        .where(
          and(
            eq(lostItems.organizationId, ctx.access.organizationId),
            inArray(lostItems.propertyId, ids),
            eq(lostItems.status, 'stored'),
          ),
        )
        .groupBy(lostItems.propertyId)
    : []
  const hotels = capped(
    scope.hotels.map((h) => {
      const r = rows.find((row) => row.propertyId === h.id)
      if (!r) return { hotel: h.name, notClaimed: 0 }
      return {
        hotel: h.name,
        notClaimed: r.stored,
        foundInRooms: r.inRooms,
        foundElsewhere: r.stored - r.inRooms,
        idDocuments: r.idDocuments,
        ownerContacted: r.contacted,
        oldestDaysAgo: daysBetween(r.oldestFound, h.businessDate),
        pastKeepUntil: r.pastKeptUntil,
        dueToReturnOrDispose: r.due,
      }
    }),
  )
  return {
    output: {
      hotels: hotels.items,
      moreHotels: hotels.more,
      note: 'Vento records whether an item is an ID document, not other kinds of item.',
    },
    links: hotelLink(
      'Open Lost and found',
      '/lost-and-found',
      scope,
      {},
      rows.map((r) => r.propertyId),
    ),
    empty: rows.length === 0,
  }
}
