// Stores (spec: "More lookups"): items below their reorder level, stock value by store (only for
// those who see values), requisitions waiting and purchase orders due, from the services the Stores,
// Requisitions and Purchase orders pages use. Requisitions and orders each need their own read
// permission; a section the person can't see is left out and named.
import {
  PURCHASE_ORDER_READERS,
  type PurchaseOrderStatus,
  REQUISITION_READERS,
  type RequisitionStatus,
  STORE_READERS,
} from '@vento/shared'
import type { Hotel } from '../../finance/context.ts'
import { listOrders } from '../../purchase-orders/view.ts'
import { listRequisitions } from '../../requisitions/view.ts'
import { storeDetail, storesOverview } from '../../stores/read.ts'
import { naira } from '../figures.ts'
import type { Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { allows, capped, gate, hotelLink, idsNamed, inBatches } from './common.ts'

const PAGE = 100

async function waiting(ctx: ToolContext, hotel: Hotel) {
  if (!allows(ctx.access, REQUISITION_READERS)) return null
  const count = async (status: RequisitionStatus) =>
    (await listRequisitions(ctx.db, ctx.access, { propertyId: hotel.id, status, pageSize: 1 }))
      .total
  const [toApprove, toIssue] = await Promise.all([count('submitted'), count('approved')])
  return { toApprove, toIssue }
}

async function ordersDue(ctx: ToolContext, hotel: Hotel) {
  if (!allows(ctx.access, PURCHASE_ORDER_READERS)) return null
  const open = async (status: PurchaseOrderStatus) =>
    (await listOrders(ctx.db, ctx.access, { propertyId: hotel.id, status, pageSize: PAGE })).items
  const rows = (await Promise.all([open('sent'), open('partially_received')])).flat()
  const due = rows
    .filter((o) => o.expectedDate !== null && o.expectedDate <= hotel.businessDate)
    .sort((a, z) => (a.expectedDate ?? '').localeCompare(z.expectedDate ?? ''))
  const list = capped(
    due.map((o) => ({
      order: o.number,
      supplier: o.supplierName,
      store: o.storeName,
      expected: o.expectedDate,
      total: naira(o.total),
    })),
  )
  return {
    due: due.length,
    late: due.filter((o) => (o.expectedDate ?? '') < hotel.businessDate).length,
    orders: list.items,
    more: list.more,
  }
}

async function belowReorder(ctx: ToolContext, storeIds: string[]) {
  const details = await inBatches(storeIds, (id) => storeDetail(ctx.db, ctx.access, id))
  return capped(
    details.flatMap((d) =>
      d.lines
        .filter((l) => l.below && !l.archived)
        .map((l) => ({
          item: l.name,
          store: d.name,
          onHand: l.onHand,
          reorderAt: l.reorder,
          unit: l.issueUnit,
        })),
    ),
  )
}

export async function storesAndOrders(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  gate(ctx.access, { area: 'stores', feature: 'inventory', readers: STORE_READERS })
  const hotels = await inBatches(scope.hotels, async (hotel) => {
    const view = await storesOverview(ctx.db, ctx.access, hotel.id)
    const live = view.stores.filter((s) => !s.archived)
    const [low, requisitions, orders] = await Promise.all([
      belowReorder(
        ctx,
        live.filter((s) => s.belowReorder > 0).map((s) => s.id),
      ),
      waiting(ctx, hotel),
      ordersDue(ctx, hotel),
    ])
    return {
      hotel: view.hotelName,
      itemsBelowReorder: live.reduce((sum, s) => sum + s.belowReorder, 0),
      belowReorder: low.items,
      moreBelowReorder: low.more,
      stockValueByStore: live.map((s) => ({ store: s.name, value: naira(s.value) })),
      requisitionsWaiting: requisitions ?? "You don't have access to requisitions.",
      purchaseOrdersDue: orders ?? "You don't have access to purchase orders.",
    }
  })
  // The hotels with something to act on: stock to reorder, requisitions or orders waiting.
  const busy = hotels
    .filter(
      (h) =>
        h.itemsBelowReorder > 0 ||
        (typeof h.requisitionsWaiting === 'object' &&
          h.requisitionsWaiting.toApprove + h.requisitionsWaiting.toIssue > 0) ||
        (typeof h.purchaseOrdersDue === 'object' && h.purchaseOrdersDue.due > 0),
    )
    .map((h) => h.hotel)
  return {
    output: { hotels },
    links: hotelLink('Open Stores', '/stores', scope, {}, idsNamed(scope, busy)),
  }
}
