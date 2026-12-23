// What a store holds for the lines someone is asking for (a requisition, D35) or sending (a
// transfer, D39), read before anyone is asked for a PIN. It changes nothing; Send and Issue check
// again under the store's lock. Only those who see quantities (STOCK_VALUE_READERS) may ask: for
// someone whose counts are blind (a storekeeper, a housekeeping supervisor: brick 9's rule) even a
// short/not short answer to any quantity they like would give the count away by halving, so they
// are refused; they see "short" only on the lines of a requisition actually raised.
import { dec, type StockCheckInput, type StockCheckResult, stockCheckSchema } from '@vento/shared'
import { eq, inArray } from 'drizzle-orm'
import { storeItems, stores } from '../db/schema/stores.ts'
import { loadStore, onHandOf, seesQuantities } from '../stores/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import type { Reader } from './context.ts'
import { blindCount, noPermission, RAISE_ONLY } from './errors.ts'

const CHECKERS = [
  'requisition.raise',
  'requisition.approve',
  'stock.issue',
  'stock.transfer',
] as const

// On hand per store item, for the items named (unknown or other stores' items are left out).
export async function onHandFor(
  db: Reader,
  storeId: string,
  storeItemIds: readonly string[],
): Promise<Map<string, string>> {
  if (storeItemIds.length === 0) return new Map()
  // The join keeps onHandOf's column qualified ("store_items"."id"): alone, drizzle would write a
  // bare "id", which the subquery reads as the movement's own id.
  const rows = await db
    .select({ id: storeItems.id, storeId: storeItems.storeId, onHand: onHandOf })
    .from(storeItems)
    .innerJoin(stores, eq(stores.id, storeItems.storeId))
    .where(inArray(storeItems.id, [...storeItemIds]))
  return new Map(rows.filter((r) => r.storeId === storeId).map((r) => [r.id, r.onHand]))
}

export async function checkStock(
  db: Reader,
  access: Access,
  raw: StockCheckInput,
): Promise<StockCheckResult> {
  requireFeature(access, 'inventory')
  if (!CHECKERS.some((p) => can(access, p))) throw noPermission(RAISE_ONLY)
  if (!seesQuantities(access)) throw blindCount()
  const input = stockCheckSchema.parse(raw)
  const store = await loadStore(db, access, input.storeId)
  const held = await onHandFor(
    db,
    store.id,
    input.lines.map((l) => l.storeItemId),
  )
  return {
    lines: input.lines.map((l) => {
      const onHand = held.get(l.storeItemId) ?? '0'
      return {
        storeItemId: l.storeItemId,
        onHand: dec(onHand).toFixed(3),
        short: dec(l.quantity).greaterThan(onHand),
      }
    }),
  }
}
