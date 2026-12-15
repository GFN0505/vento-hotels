// Reading stores (spec: "User flow" 1, "Below reorder level"): a hotel's stores with their items,
// value and how many are at or below their reorder level; one store's items with on hand, levels,
// average cost and value (below reorder first) and its counts; the group's items. Without
// STOCK_VALUE_READERS (the storekeeper and F&B manager included) a member sees names, units, levels
// and the Below reorder level flag, never a quantity on hand, a cost or a value (the count is blind).

import type { listStockItemsSchema } from '@vento/shared'
import {
  dec,
  isBelowReorder,
  type Page,
  type StockItem,
  type StoreDetail,
  type StoresView,
  stockValue,
  toAmount,
} from '@vento/shared'
import { and, asc, count, desc, eq, ilike, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { stockCounts, stockItems, stockMovements, storeItems, stores } from '../db/schema/stores.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, can, requireListableHotel } from '../tenancy/access.ts'
import {
  countLimitOf,
  loadStore,
  onHandOf,
  type Reader,
  requireStoresRead,
  seesQuantities,
} from './context.ts'
import { storesAgainstLedger } from './ledger.ts'

type Db = Pick<Database, 'select' | 'execute' | 'transaction'>

// Only movements other than opening stock close the store item's opening (spec: "Opening stock").
const openingOpen = sql<boolean>`not exists (
  select 1 from ${stockMovements} m where m.store_item_id = ${storeItems.id} and m.kind <> 'opening'
)`

type Held = {
  storeItemId: string
  storeId: string
  itemId: string
  name: string
  category: StockItem['category']
  issueUnit: string
  par: string
  reorder: string
  onHand: string
  averageCost: string
  openingOpen: boolean
  archived: boolean
}

async function heldIn(db: Reader, access: Access, storeIds: string[]): Promise<Held[]> {
  if (storeIds.length === 0) return []
  return db
    .select({
      storeItemId: storeItems.id,
      storeId: storeItems.storeId,
      itemId: stockItems.id,
      name: stockItems.name,
      category: stockItems.category,
      issueUnit: stockItems.issueUnit,
      par: storeItems.parLevel,
      reorder: storeItems.reorderLevel,
      onHand: onHandOf,
      averageCost: storeItems.averageCost,
      openingOpen,
      // An archived item, or one taken out of the store, is history only.
      archived: sql<boolean>`(${stockItems.archivedAt} is not null or ${storeItems.removedAt} is not null)`,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(
      and(
        eq(storeItems.organizationId, access.organizationId),
        inArray(storeItems.storeId, storeIds),
      ),
    )
    .orderBy(asc(sql`lower(${stockItems.name})`))
}

const sum = (values: string[]) => toAmount(values.reduce((s, v) => s.plus(v), dec('0')))

export async function storesOverview(
  db: Db,
  access: Access,
  propertyId: string,
): Promise<StoresView> {
  requireStoresRead(access)
  const hotel = await requireListableHotel(db, access, propertyId)
  const [named] = await db
    .select({ name: properties.name })
    .from(properties)
    .where(eq(properties.id, hotel.id))
  const list = await db
    .select({
      id: stores.id,
      name: stores.name,
      kind: stores.kind,
      archivedAt: stores.archivedAt,
      // Spelled out: in a one-table select Drizzle leaves the column unqualified.
      waiting: sql<boolean>`exists (select 1 from stock_counts c
        where c.store_id = "stores"."id" and c.status = 'pending_approval')`,
    })
    .from(stores)
    .where(and(eq(stores.organizationId, access.organizationId), eq(stores.propertyId, hotel.id)))
    .orderBy(sql`${stores.archivedAt} is not null`, asc(sql`lower(${stores.name})`))
  const shows = seesQuantities(access)
  const held = await heldIn(
    db,
    access,
    list.map((s) => s.id),
  )
  const live = held.filter((h) => !h.archived)
  return {
    propertyId: hotel.id,
    hotelName: named?.name ?? '',
    stores: list.map((store) => {
      const its = live.filter((h) => h.storeId === store.id)
      return {
        id: store.id,
        name: store.name,
        kind: store.kind,
        archived: store.archivedAt !== null,
        items: its.length,
        // The flag is for everyone: the storekeeper reorders from it.
        belowReorder: its.filter((h) => isBelowReorder(h.onHand, h.reorder)).length,
        value: shows ? sum(its.map((h) => stockValue(h.onHand, h.averageCost))) : null,
        waiting: store.waiting,
      }
    }),
    countLimit: await countLimitOf(db, hotel.id),
    canSetUp: can(access, 'stock.setup'),
    canCount: can(access, 'stock.count'),
    canChangeLimit: can(access, 'permissions.manage') && !access.deviceId,
    ledger: await storesAgainstLedger(db, access, hotel.entityId),
  }
}

export async function storeDetail(db: Db, access: Access, storeId: string): Promise<StoreDetail> {
  requireStoresRead(access)
  const store = await loadStore(db, access, storeId)
  const shows = seesQuantities(access)
  const held = await heldIn(db, access, [store.id])
  const lines = held.map((h) => {
    const below = isBelowReorder(h.onHand, h.reorder)
    return {
      storeItemId: h.storeItemId,
      itemId: h.itemId,
      name: h.name,
      category: h.category,
      issueUnit: h.issueUnit,
      par: dec(h.par).toFixed(3),
      reorder: dec(h.reorder).toFixed(3),
      onHand: shows ? dec(h.onHand).toFixed(3) : null,
      averageCost: shows ? dec(h.averageCost).toFixed(4) : null,
      value: shows ? stockValue(h.onHand, h.averageCost) : null,
      below: h.archived ? null : below,
      openingOpen: h.openingOpen,
      archived: h.archived,
    }
  })
  // Below reorder level on top (tilapia first), then by name; archived items last.
  lines.sort((a, b) => Number(!a.below) - Number(!b.below))
  lines.sort((a, b) => Number(a.archived) - Number(b.archived))
  const counts = await db
    .select({
      id: stockCounts.id,
      status: stockCounts.status,
      businessDate: stockCounts.businessDate,
      total: stockCounts.total,
      submittedByName: stockCounts.submittedByName,
      approverName: stockCounts.approverName,
      counted: sql<number>`(select count(*)::int from stock_count_lines l
        where l.count_id = "stock_counts"."id" and l.counted is not null)`,
    })
    .from(stockCounts)
    .where(
      and(
        eq(stockCounts.organizationId, access.organizationId),
        eq(stockCounts.storeId, store.id),
        // Someone who only counts sees their own counts: another's shows what was expected.
        shows ? undefined : eq(stockCounts.submittedByMemberId, access.memberId),
      ),
    )
    .orderBy(desc(stockCounts.createdAt))
    .limit(20)
  const live = lines.filter((l) => !l.archived)
  return {
    id: store.id,
    propertyId: store.propertyId,
    hotelName: store.hotelName,
    name: store.name,
    kind: store.kind,
    archived: store.archivedAt !== null,
    version: store.version,
    lines,
    belowReorder: live.filter((l) => l.below).length,
    value: shows ? sum(live.map((l) => l.value ?? '0')) : null,
    counts: counts.map((c) => ({ ...c, total: shows ? toAmount(c.total) : null })),
    canSetUp: can(access, 'stock.setup'),
    canCount: can(access, 'stock.count'),
    live: store.liveSince !== null,
  }
}

// The group's items, by name, with how many of the member's hotels' stores hold each.
export async function listItems(
  db: Reader,
  access: Access,
  input: z.output<typeof listStockItemsSchema>,
): Promise<Page<StockItem>> {
  requireStoresRead(access)
  const where = and(
    eq(stockItems.organizationId, access.organizationId),
    input.search ? ilike(stockItems.name, `%${input.search.replace(/[%_\\]/g, '')}%`) : undefined,
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: stockItems.id,
        name: stockItems.name,
        category: stockItems.category,
        purchaseUnit: stockItems.purchaseUnit,
        issueUnit: stockItems.issueUnit,
        perPurchase: stockItems.perPurchase,
        archivedAt: stockItems.archivedAt,
        version: stockItems.version,
        stores: sql<number>`(select count(*)::int from store_items si
          where si.item_id = "stock_items"."id" and si.removed_at is null)`,
      })
      .from(stockItems)
      .where(where)
      .orderBy(sql`${stockItems.archivedAt} is not null`, asc(sql`lower(${stockItems.name})`))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ n: count() }).from(stockItems).where(where),
  ])
  return {
    items: rows.map(itemView),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
  }
}

export function itemView(row: {
  id: string
  name: string
  category: StockItem['category']
  purchaseUnit: string
  issueUnit: string
  perPurchase: string
  archivedAt: Date | null
  version: number
  stores?: number
}): StockItem {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    purchaseUnit: row.purchaseUnit,
    issueUnit: row.issueUnit,
    perPurchase: dec(row.perPurchase).toFixed(3),
    archived: row.archivedAt !== null,
    version: row.version,
    stores: row.stores ?? 0,
  }
}

// Active items of the group, for Add item.
export const activeItems = (access: Access) =>
  and(eq(stockItems.organizationId, access.organizationId), isNull(stockItems.archivedAt))
