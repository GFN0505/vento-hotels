// The storekeeper's day (and the F&B manager's and GM's kitchen and bar requisitions): requisitions
// to approve and to issue, deliveries due today, late or short, items below their reorder level and
// counts waiting for approval. Counts on the requisition, purchase order and store pages' own rows.
import {
  type HomeWork,
  PURCHASE_ORDER_READERS,
  REQUISITION_READERS,
  STORE_READERS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { storesOverview } from '../../stores/read.ts'
import type { Access } from '../../tenancy/access.ts'
import { canAny, type Db, isOn, orNull, type WorkHotel } from './gate.ts'

type StoresWork = NonNullable<HomeWork['stores']>

export async function storesWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
): Promise<StoresWork | null> {
  if (!isOn(access, 'inventory')) return null
  const requisitions = canAny(access, REQUISITION_READERS)
  const orders = canAny(access, PURCHASE_ORDER_READERS)
  const stores = canAny(access, STORE_READERS)
  if (!requisitions && !orders && !stores) return null
  const org = access.organizationId
  const bd = hotel.businessDate
  const [req, po, overview] = await Promise.all([
    requisitions
      ? db.execute<{ issue: number; late: number; approve: number; kb: number }>(
          sql`select count(*) filter (where status = 'approved')::int as issue,
                count(*) filter (where status = 'approved' and request_date < ${bd}::date)::int as late,
                count(*) filter (where status = 'submitted')::int as approve,
                count(*) filter (where department in ('kitchen', 'bar'))::int as kb
              from requisitions where organization_id = ${org}::uuid
                and property_id = ${hotel.id}::uuid and status in ('submitted', 'approved')`,
        )
      : null,
    orders
      ? db.execute<{ due: number; late: number; short: number }>(
          sql`select count(*) filter (where expected_date = ${bd}::date)::int as due,
                count(*) filter (where expected_date < ${bd}::date)::int as late,
                count(*) filter (where status = 'partially_received')::int as short
              from purchase_orders where organization_id = ${org}::uuid
                and property_id = ${hotel.id}::uuid and status in ('sent', 'partially_received')`,
        )
      : null,
    stores ? orNull(() => storesOverview(db, access, hotel.id)) : null,
  ])
  const r = req?.rows[0]
  const p = po?.rows[0]
  const live = overview?.stores.filter((store) => !store.archived) ?? null
  return {
    requisitions: req
      ? {
          toIssue: r?.issue ?? 0,
          toIssueLate: r?.late ?? 0,
          toApprove: r?.approve ?? 0,
          kitchenAndBar: r?.kb ?? 0,
        }
      : null,
    deliveries: po ? { due: p?.due ?? 0, late: p?.late ?? 0, short: p?.short ?? 0 } : null,
    belowReorder: live ? live.reduce((sum, store) => sum + store.belowReorder, 0) : null,
    countsWaiting: live ? live.filter((store) => store.waiting).length : null,
  }
}
