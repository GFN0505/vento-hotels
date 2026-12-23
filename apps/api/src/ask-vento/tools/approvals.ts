// Approvals (spec: "More lookups"): what is waiting for this person's approval, by kind, oldest
// first, from the list the Approvals page shows. Approvals have no switch or read permission of
// their own: each person reads only the requests asked of them (decision 0021's switches gate the
// answering, by kind). The subject (a guest, supplier or account) and comments are never given.
import { APPROVAL_KIND_LABELS, listApprovalsSchema } from '@vento/shared'
import { listApprovals } from '../../approvals/service.ts'
import type { Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, hoursSince, linkTo } from './common.ts'

export async function approvalsWaiting(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  const page = await listApprovals(
    ctx.db,
    ctx.access,
    listApprovalsSchema.parse({
      view: 'waiting',
      pageSize: 100,
      ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
    }),
  )
  const hotelName = new Map(scope.hotels.map((h) => [h.id, h.name]))
  const now = new Date()
  const byKind = new Map<string, number>()
  for (const a of page.items) {
    const label = APPROVAL_KIND_LABELS[a.kind]
    byKind.set(label, (byKind.get(label) ?? 0) + 1)
  }
  const oldest = capped(
    page.items.map((a) => ({
      kind: APPROVAL_KIND_LABELS[a.kind],
      hotel: hotelName.get(a.propertyId) ?? null,
      askedBy: a.requester.name,
      waitingHours: hoursSince(new Date(a.requestedAt), now),
    })),
  )
  return {
    empty: page.total === 0,
    output: {
      hotels: scope.name,
      waitingForYou: page.total,
      byKind: [...byKind.entries()].map(([kind, count]) => ({ kind, count })),
      ...(page.total > page.items.length ? { byKindCoversOldest: page.items.length } : {}),
      oldestFirst: oldest.items,
      more: Math.max(0, page.total - oldest.items.length),
    },
    links: [linkTo('Open Approvals', '/approvals', scope)],
  }
}
