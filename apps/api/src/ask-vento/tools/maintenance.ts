// Maintenance (spec: "More lookups"): open jobs by priority and age, the oldest open, and jobs
// closed in a period, from the work order board the Maintenance page shows. A job is named by its
// number, area, category and room, never by the words typed when it was reported.
import { and, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import { workOrders } from '../../db/schema/maintenance.ts'
import { getWorkOrderBoard } from '../../maintenance/read.ts'
import type { Period, Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, gate, hotelLink, hoursSince } from './common.ts'

export async function maintenanceJobs(
  ctx: ToolContext,
  scope: Scope,
  period: Period,
): Promise<ToolOutput> {
  gate(ctx.access, { area: 'maintenance', feature: 'housekeeping', readers: ['work_order.manage'] })
  const now = new Date()
  const ids = scope.hotels.map((h) => h.id)
  const [boards, closed] = await Promise.all([
    Promise.all(
      scope.hotels.map((h) => getWorkOrderBoard(ctx.db, ctx.access, { propertyId: h.id })),
    ),
    ids.length
      ? ctx.db
          .select({ propertyId: workOrders.propertyId, n: sql<number>`count(*)::int` })
          .from(workOrders)
          .where(
            and(
              eq(workOrders.organizationId, ctx.access.organizationId),
              inArray(workOrders.propertyId, ids),
              isNotNull(workOrders.resolvedBusinessDate),
              gte(workOrders.resolvedBusinessDate, period.from),
              lte(workOrders.resolvedBusinessDate, period.to),
            ),
          )
          .groupBy(workOrders.propertyId)
      : [],
  ])
  const closedAt = new Map(closed.map((c) => [c.propertyId, c.n]))
  return {
    output: {
      closedIn: period.label,
      hotels: boards.map((b) => {
        const open = b.items
          .filter((i) => i.status !== 'resolved')
          .sort((a, z) => a.reportedAt.localeCompare(z.reportedAt))
        const age = (at: string) => hoursSince(new Date(at), now)
        const oldest = capped(
          open.map((i) => ({
            job: i.number,
            priority: i.priority,
            status: i.status,
            area: i.area,
            category: i.category,
            room: i.room?.number ?? null,
            ageHours: age(i.reportedAt),
            assignedTo: i.assignee?.name ?? null,
          })),
        )
        return {
          hotel: b.hotel.name,
          open: open.length,
          openUrgent: open.filter((i) => i.priority === 'urgent').length,
          openOver24Hours: open.filter((i) => age(i.reportedAt) >= 24).length,
          openOver7Days: open.filter((i) => age(i.reportedAt) >= 24 * 7).length,
          oldestOpenFirst: oldest.items,
          moreOpen: oldest.more,
          closedInPeriod: closedAt.get(b.hotel.id) ?? 0,
        }
      }),
    },
    links: hotelLink('Open Maintenance', '/maintenance', scope),
  }
}
