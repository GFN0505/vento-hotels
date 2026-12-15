// What every stores procedure does first (spec: "Permissions", "Property scoping"): the inventory
// switch, the procedure's permission, then the store or hotel in the member's organization and
// hotels (else "not found"). Items are group-wide. Quantities on hand, average cost and values are
// shown only to people who approve counts or read the ledger (GM, finance, owner): the storekeeper
// and F&B manager set up and count, and the count must stay blind to them.
import {
  DEFAULT_COUNT_LIMIT,
  type Permission,
  STOCK_VALUE_READERS,
  STORE_READERS,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { stockMovements, stockSettings, storeItems, stores } from '../db/schema/stores.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Access, can, requireFeature, scopeToProperties } from '../tenancy/access.ts'
import {
  COUNT_ONLY,
  noPermission,
  READ_ONLY,
  SETUP_ONLY,
  storeArchived,
  storeNotFound,
} from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'inventory')
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
}

export const requireStoresRead = (access: Access) => needs(access, STORE_READERS, READ_ONLY)
export const requireSetup = (access: Access) => needs(access, ['stock.setup'], SETUP_ONLY)
export const requireCount = (access: Access) => needs(access, ['stock.count'], COUNT_ONLY)

// The count is blind: on hand, cost and value only for STOCK_VALUE_READERS.
export const seesQuantities = (access: Access): boolean =>
  STOCK_VALUE_READERS.some((p) => can(access, p))

// A store item's quantity on hand: the sum of its movements (spec: "Movements").
export const onHandOf = sql<string>`coalesce((
  select sum(m.quantity) from ${stockMovements} m where m.store_item_id = ${storeItems.id}
), 0)::text`

export type StoreRow = {
  id: string
  propertyId: string
  name: string
  kind: (typeof stores.$inferSelect)['kind']
  archivedAt: Date | null
  version: number
  hotelName: string
  businessDate: string
  timeZone: string
  entityId: string
  entityName: string
  liveSince: string | null
  hotelArchivedAt: Date | null
}

const storeColumns = {
  id: stores.id,
  propertyId: stores.propertyId,
  name: stores.name,
  kind: stores.kind,
  archivedAt: stores.archivedAt,
  version: stores.version,
  hotelName: properties.name,
  businessDate: properties.businessDate,
  timeZone: properties.timeZone,
  entityId: properties.entityId,
  entityName: entities.name,
  liveSince: properties.liveSince,
  hotelArchivedAt: properties.archivedAt,
}

// The store named, at a hotel of the member's: another group's or hotel's store is "not found".
// `lock` holds the hotel FOR SHARE (its business date can't roll, nor can it be archived) and the
// store FOR UPDATE, in that order, until the transaction ends.
export async function loadStore(
  db: Pick<Database, 'select'> | Tx,
  access: Access,
  storeId: string,
  options: { lock?: boolean; active?: boolean } = {},
): Promise<StoreRow> {
  const query = db
    .select(storeColumns)
    .from(stores)
    .innerJoin(properties, eq(properties.id, stores.propertyId))
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(
      and(
        eq(stores.id, storeId),
        eq(stores.organizationId, access.organizationId),
        scopeToProperties(access, stores.propertyId),
      ),
    )
  let row: StoreRow | undefined
  if (options.lock) {
    ;[row] = await query.for('share', { of: properties })
    if (row)
      await db.select({ id: stores.id }).from(stores).where(eq(stores.id, row.id)).for('update')
  } else {
    ;[row] = await query
  }
  if (!row) throw storeNotFound()
  if (options.active && (row.archivedAt || row.hotelArchivedAt)) throw storeArchived(row.name)
  return row
}

// The hotel's count approval limit: its own setting, else ₦50,000.00 (plan ⚑ 10).
export async function countLimitOf(
  db: Pick<Database, 'select'>,
  propertyId: string,
): Promise<string> {
  const [row] = await db
    .select({ limit: stockSettings.countLimit })
    .from(stockSettings)
    .where(eq(stockSettings.propertyId, propertyId))
  return toAmount(row?.limit ?? DEFAULT_COUNT_LIMIT)
}
