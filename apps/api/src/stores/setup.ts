// Setting up stores (spec: "Stores", "Items", "Per store and item", "Opening stock"): a hotel's
// stores and the group's items (archived, never deleted), an item added to a store with its par and
// reorder levels, and opening stock typed before anything else has moved the item in that store.
// Changing a level never moves stock. Opening stock posts no journal: it is already in the
// company's ledger opening balances. Every write is audited in its own transaction.
import {
  type archiveStockItemSchema,
  type archiveStoreSchema,
  type createStockItemSchema,
  type createStoreSchema,
  dec,
  newId,
  type StockItem,
  type StoreDetail,
  type setCountLimitSchema,
  stockValue,
  toAmount,
  type updateStockItemSchema,
  type updateStoreSchema,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import {
  stockCounts,
  stockItems,
  stockMovements,
  stockSettings,
  storeItems,
  stores,
} from '../db/schema/stores.ts'
import { loadHotel } from '../finance/context.ts'
import { companyById, holdLedger } from '../ledger/context.ts'
import { openingJournalOf } from '../ledger/opening.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { countLimitOf, loadStore, onHandOf, requireSetup, type Tx } from './context.ts'
import {
  alreadyInStore,
  countWaiting,
  itemArchived,
  itemChanged,
  itemNameTaken,
  itemNotFound,
  LIMIT_ONLY,
  noPermission,
  openingOverLedger,
  openingReason,
  openingSet,
  stockAlreadyOverLedger,
  storeChanged,
  storeNameTaken,
  storeNotFound,
} from './errors.ts'
import { stockAccounts, stockPositions } from './ledger.ts'
import { itemView, storeDetail } from './read.ts'

type Db = Pick<Database, 'select' | 'execute' | 'transaction'>

const nameTaken = (error: unknown, constraint: string) =>
  isUniqueViolation(error) && violatedConstraint(error) === constraint

async function writeStore<T>(run: () => Promise<T>, name: string): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (nameTaken(error, 'stores_active_name_unique')) throw storeNameTaken(name)
    throw error
  }
}

export async function createStore(
  db: Db,
  access: Access,
  input: z.output<typeof createStoreSchema>,
): Promise<StoreDetail> {
  requireSetup(access)
  const id = newId()
  await writeStore(
    () =>
      db.transaction(async (tx) => {
        const hotel = await loadHotel(tx, access, input.propertyId, { hold: true })
        await tx.insert(stores).values({
          id,
          organizationId: access.organizationId,
          propertyId: hotel.id,
          kind: input.kind,
          name: input.name,
        })
        await recordAudit(tx, access, {
          action: 'store.created',
          entityType: 'store',
          entityId: id,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          after: { name: input.name, kind: input.kind, hotelName: hotel.name },
        })
      }),
    input.name,
  )
  return storeDetail(db, access, id)
}

export async function updateStore(
  db: Db,
  access: Access,
  input: z.output<typeof updateStoreSchema>,
): Promise<StoreDetail> {
  requireSetup(access)
  await writeStore(
    () =>
      db.transaction(async (tx) => {
        const store = await loadStore(tx, access, input.storeId, { lock: true, active: true })
        if (store.version !== input.version) throw storeChanged()
        if (store.name === input.name && store.kind === input.kind) return
        await tx
          .update(stores)
          .set({ name: input.name, kind: input.kind, version: store.version + 1 })
          .where(eq(stores.id, store.id))
        await recordAudit(tx, access, {
          action: 'store.changed',
          entityType: 'store',
          entityId: store.id,
          propertyId: store.propertyId,
          businessDate: store.businessDate,
          before: { name: store.name, kind: store.kind },
          after: { name: input.name, kind: input.kind },
        })
      }),
    input.name,
  )
  return storeDetail(db, access, input.storeId)
}

export async function archiveStore(
  db: Db,
  access: Access,
  input: z.output<typeof archiveStoreSchema>,
): Promise<StoreDetail> {
  requireSetup(access)
  await db.transaction(async (tx) => {
    const store = await loadStore(tx, access, input.storeId, { lock: true, active: true })
    const [waiting] = await tx
      .select({ id: stockCounts.id })
      .from(stockCounts)
      .where(and(eq(stockCounts.storeId, store.id), eq(stockCounts.status, 'pending_approval')))
    if (waiting) throw countWaiting(store.name)
    await tx
      .update(stores)
      .set({ archivedAt: new Date(), archiveReason: input.reason, version: store.version + 1 })
      .where(eq(stores.id, store.id))
    await recordAudit(tx, access, {
      action: 'store.archived',
      entityType: 'store',
      entityId: store.id,
      propertyId: store.propertyId,
      businessDate: store.businessDate,
      reason: input.reason,
      before: { archived: false },
      after: { archived: true, name: store.name },
    })
  })
  return storeDetail(db, access, input.storeId)
}

// --- Items (group-wide) ----------------------------------------------------------------------------

async function lockItem(tx: Tx, access: Access, itemId: string) {
  const [item] = await tx
    .select()
    .from(stockItems)
    .where(and(eq(stockItems.id, itemId), eq(stockItems.organizationId, access.organizationId)))
    .for('update')
  if (!item) throw itemNotFound()
  return item
}

async function writeItem<T>(run: () => Promise<T>, name: string): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (nameTaken(error, 'stock_items_active_name_unique')) throw itemNameTaken(name)
    throw error
  }
}

const itemFields = (input: z.output<typeof createStockItemSchema>) => ({
  name: input.name,
  category: input.category,
  purchaseUnit: input.purchaseUnit,
  issueUnit: input.issueUnit,
  perPurchase: input.perPurchase,
})

export async function insertItem(
  tx: Tx,
  access: Access,
  input: z.output<typeof createStockItemSchema>,
  extra: { importJobId?: string } = {},
) {
  const id = newId()
  const [made] = await tx
    .insert(stockItems)
    .values({
      id,
      organizationId: access.organizationId,
      ...itemFields(input),
      importJobId: extra.importJobId ?? null,
    })
    .returning()
  if (!made) throw itemNotFound()
  await recordAudit(tx, access, {
    action: 'stock_item.created',
    entityType: 'stock_item',
    entityId: id,
    after: { ...itemFields(input), importJobId: extra.importJobId ?? null },
  })
  return made
}

export async function createItem(
  db: Db,
  access: Access,
  input: z.output<typeof createStockItemSchema>,
): Promise<StockItem> {
  requireSetup(access)
  const made = await writeItem(
    () => db.transaction((tx) => insertItem(tx, access, input)),
    input.name,
  )
  return itemView(made)
}

export async function updateItem(
  db: Db,
  access: Access,
  input: z.output<typeof updateStockItemSchema>,
): Promise<StockItem> {
  requireSetup(access)
  const saved = await writeItem(
    () =>
      db.transaction(async (tx) => {
        const item = await lockItem(tx, access, input.itemId)
        if (item.archivedAt) throw itemArchived(item.name)
        if (item.version !== input.version) throw itemChanged()
        const before = {
          name: item.name,
          category: item.category,
          purchaseUnit: item.purchaseUnit,
          issueUnit: item.issueUnit,
          perPurchase: dec(item.perPurchase).toFixed(3),
        }
        const after = itemFields(input)
        if (JSON.stringify(before) === JSON.stringify(after)) return item
        const [row] = await tx
          .update(stockItems)
          .set({ ...after, version: item.version + 1 })
          .where(eq(stockItems.id, item.id))
          .returning()
        await recordAudit(tx, access, {
          action: 'stock_item.changed',
          entityType: 'stock_item',
          entityId: item.id,
          before,
          after,
        })
        return row ?? item
      }),
    input.name,
  )
  return itemView(saved)
}

export async function archiveItem(
  db: Db,
  access: Access,
  input: z.output<typeof archiveStockItemSchema>,
): Promise<StockItem> {
  requireSetup(access)
  const saved = await db.transaction(async (tx) => {
    const item = await lockItem(tx, access, input.itemId)
    if (item.archivedAt) throw itemArchived(item.name)
    const [row] = await tx
      .update(stockItems)
      .set({ archivedAt: new Date(), archiveReason: input.reason, version: item.version + 1 })
      .where(eq(stockItems.id, item.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'stock_item.archived',
      entityType: 'stock_item',
      entityId: item.id,
      reason: input.reason,
      before: { archived: false },
      after: { archived: true, name: item.name },
    })
    return row ?? item
  })
  return itemView(saved)
}

// --- Items in a store -----------------------------------------------------------------------------

export async function addToStore(
  tx: Tx,
  access: Access,
  input: { storeId: string; itemId: string; par: string; reorder: string; importJobId?: string },
) {
  const store = await loadStore(tx, access, input.storeId, { lock: true, active: true })
  const item = await lockItem(tx, access, input.itemId)
  if (item.archivedAt) throw itemArchived(item.name)
  const [held] = await tx
    .select({ id: storeItems.id, removedAt: storeItems.removedAt })
    .from(storeItems)
    .where(and(eq(storeItems.storeId, store.id), eq(storeItems.itemId, item.id)))
    .for('update')
  if (held && !held.removedAt) throw alreadyInStore(item.name, store.name)
  const id = held?.id ?? newId()
  if (held) {
    // Taken out by an undone import: back in the store with the new levels.
    await tx
      .update(storeItems)
      .set({
        removedAt: null,
        parLevel: input.par,
        reorderLevel: input.reorder,
        importJobId: input.importJobId ?? null,
        updatedAt: new Date(),
      })
      .where(eq(storeItems.id, id))
  } else {
    await tx.insert(storeItems).values({
      id,
      organizationId: access.organizationId,
      propertyId: store.propertyId,
      storeId: store.id,
      itemId: item.id,
      parLevel: input.par,
      reorderLevel: input.reorder,
      importJobId: input.importJobId ?? null,
    })
  }
  await recordAudit(tx, access, {
    action: 'stock_levels.changed',
    entityType: 'store_item',
    entityId: id,
    propertyId: store.propertyId,
    businessDate: store.businessDate,
    before: null,
    after: {
      storeName: store.name,
      itemName: item.name,
      par: input.par,
      reorder: input.reorder,
      added: true,
      importJobId: input.importJobId ?? null,
    },
  })
  return { id, store, item }
}

export async function addItem(
  db: Db,
  access: Access,
  input: { storeId: string; itemId: string; par: string; reorder: string },
): Promise<StoreDetail> {
  requireSetup(access)
  await db.transaction((tx) => addToStore(tx, access, input))
  return storeDetail(db, access, input.storeId)
}

// The store item, its store (locked, hotel FOR SHARE first) and itself FOR UPDATE.
export async function lockStoreItem(tx: Tx, access: Access, storeItemId: string) {
  const [peek] = await tx
    .select({ storeId: storeItems.storeId })
    .from(storeItems)
    .where(
      and(eq(storeItems.id, storeItemId), eq(storeItems.organizationId, access.organizationId)),
    )
  if (!peek) throw storeNotFound()
  const store = await loadStore(tx, access, peek.storeId, { lock: true, active: true })
  const [row] = await tx
    .select({
      id: storeItems.id,
      itemId: storeItems.itemId,
      par: storeItems.parLevel,
      reorder: storeItems.reorderLevel,
      averageCost: storeItems.averageCost,
      onHand: onHandOf,
      name: stockItems.name,
      archivedAt: stockItems.archivedAt,
      removedAt: storeItems.removedAt,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(eq(storeItems.id, storeItemId))
    .for('update', { of: storeItems })
  if (!row || row.removedAt) throw itemNotFound()
  return { store, row }
}

export async function setLevels(
  db: Db,
  access: Access,
  input: { storeItemId: string; par: string; reorder: string },
): Promise<StoreDetail> {
  requireSetup(access)
  const storeId = await db.transaction(async (tx) => {
    const { store, row } = await lockStoreItem(tx, access, input.storeItemId)
    if (row.archivedAt) throw itemArchived(row.name)
    const before = { par: dec(row.par).toFixed(3), reorder: dec(row.reorder).toFixed(3) }
    if (before.par === input.par && before.reorder === input.reorder) return store.id
    await tx
      .update(storeItems)
      .set({ parLevel: input.par, reorderLevel: input.reorder })
      .where(eq(storeItems.id, row.id))
    await recordAudit(tx, access, {
      action: 'stock_levels.changed',
      entityType: 'store_item',
      entityId: row.id,
      propertyId: store.propertyId,
      businessDate: store.businessDate,
      before,
      after: { storeName: store.name, itemName: row.name, par: input.par, reorder: input.reorder },
    })
    return store.id
  })
  return storeDetail(db, access, storeId)
}

// Opening stock in one store item (the store page or the import): refused once anything but opening
// stock has moved it. Typed again before then, the earlier opening is reversed and the new one
// written, so movements stay append-only. Average cost becomes the unit cost. Once the hotel is
// live it changes stock the books already hold: typed, it needs a reason, and either way it is a
// setup_changed exception on the owner's report. It never posts a journal: the company's opening
// trial balance holds it, so once that is loaded, opening stock can't take a stock account's
// stores past the ledger (ledger/opening.ts).
export async function writeOpening(
  tx: Tx,
  access: Access,
  input: {
    storeItemId: string
    quantity: string
    unitCost: string
    idempotencyKey: string
    importJobId?: string
    reason?: string | undefined
    // The demo seed only: its opening stock is the go-live stock its ledger opening balances hold,
    // written after the demo hotel's go-live date. Never reachable from a procedure.
    atGoLive?: true
  },
): Promise<{ storeId: string; movementId: string }> {
  const { store, row } = await lockStoreItem(tx, access, input.storeItemId)
  if (row.archivedAt) throw itemArchived(row.name)
  // After the store item, as a count does: the opening trial balance's check reads the stores.
  await holdLedger(tx, store.entityId)
  const live = store.liveSince !== null && !input.atGoLive
  if (live && !input.importJobId && !input.reason) throw openingReason()
  const [other] = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(and(eq(stockMovements.storeItemId, row.id), ne(stockMovements.kind, 'opening')))
    .limit(1)
  if (other) throw openingSet()
  // Openings not yet reversed (one at most).
  const earlier = await tx
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.storeItemId, row.id),
        isNull(stockMovements.reversesId),
        sql`not exists (select 1 from stock_movements r where r.reverses_id = ${stockMovements.id})`,
      ),
    )
  const by = {
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: store.businessDate,
    organizationId: access.organizationId,
    propertyId: store.propertyId,
    storeId: store.id,
    itemId: row.itemId,
    storeItemId: row.id,
    kind: 'opening' as const,
  }
  for (const movement of earlier) {
    await tx.insert(stockMovements).values({
      ...by,
      quantity: dec(movement.quantity).negated().toFixed(3),
      unitCost: movement.unitCost,
      value: toAmount(dec(movement.value).negated()),
      reversesId: movement.id,
      importJobId: input.importJobId ?? null,
    })
  }
  const movementId = newId()
  const value = stockValue(input.quantity, input.unitCost)
  await tx.insert(stockMovements).values({
    ...by,
    id: movementId,
    quantity: input.quantity,
    unitCost: input.unitCost,
    value,
    importJobId: input.importJobId ?? null,
    idempotencyKey: input.idempotencyKey,
  })
  await tx.update(storeItems).set({ averageCost: input.unitCost }).where(eq(storeItems.id, row.id))
  const added = earlier.reduce((sum, m) => sum.minus(m.value), dec(value))
  if (added.greaterThan(0)) {
    await requireWithinLedger(tx, access, store.entityId, row.itemId, toAmount(added))
  }
  const previous = earlier[0]
  await recordAudit(tx, access, {
    action: 'opening_stock.set',
    entityType: 'store_item',
    entityId: row.id,
    propertyId: store.propertyId,
    businessDate: store.businessDate,
    reason: input.reason ?? (live && input.importJobId ? 'Stock items import' : null),
    before: previous
      ? { quantity: dec(previous.quantity).toFixed(3), unitCost: previous.unitCost }
      : null,
    after: {
      storeName: store.name,
      itemName: row.name,
      quantity: input.quantity,
      unitCost: input.unitCost,
      value,
      importJobId: input.importJobId ?? null,
      ...(live ? { exception: 'setup_changed', liveProperty: true } : {}),
    },
  })
  return { storeId: store.id, movementId }
}

// `added`: what this opening adds to the stores (new value less the opening it replaces).
async function requireWithinLedger(
  tx: Tx,
  access: Access,
  entityId: string,
  itemId: string,
  added: string,
) {
  if (!(await openingJournalOf(tx, entityId))) return
  const company = await companyById(tx, access.organizationId, entityId)
  if (!company) return
  const [item] = await tx
    .select({ category: stockItems.category })
    .from(stockItems)
    .where(eq(stockItems.id, itemId))
  if (!item) return
  const target = (await stockAccounts(tx, entityId))[item.category].stock
  if (!target.mapped) return
  const positions = await stockPositions(tx, access.organizationId, company)
  const position = positions.find((p) => p.accountId === target.accountId)
  if (!position || !dec(position.stores).greaterThan(position.ledger)) return
  const account = `${position.number} ${position.name}`
  const before = toAmount(dec(position.stores).minus(added))
  // Already over before this opening (a count or a change elsewhere): say so, not blame this one.
  if (dec(before).greaterThan(position.ledger)) {
    throw stockAlreadyOverLedger(account, before, position.ledger)
  }
  throw openingOverLedger(account, position.stores, position.ledger)
}

export async function setOpening(
  db: Db,
  access: Access,
  input: {
    storeItemId: string
    quantity: string
    unitCost: string
    reason?: string | undefined
    idempotencyKey: string
  },
): Promise<StoreDetail> {
  requireSetup(access)
  // A double tap with the same key: the opening already written.
  const [replayed] = await db
    .select({ storeId: stockMovements.storeId })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.organizationId, access.organizationId),
        eq(stockMovements.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (replayed) return storeDetail(db, access, replayed.storeId)
  const done = await db.transaction((tx) => writeOpening(tx, access, input))
  return storeDetail(db, access, done.storeId)
}

// --- The hotel's count approval limit ---------------------------------------------------------------

// A limit like any other: only whoever changes permissions and limits (the owner), with a reason.
export async function setCountLimit(
  db: Db,
  access: Access,
  input: z.output<typeof setCountLimitSchema>,
): Promise<{ limit: string }> {
  requireFeature(access, 'inventory')
  if (!can(access, 'permissions.manage') || access.deviceId) throw noPermission(LIMIT_ONLY)
  await db.transaction(async (tx) => {
    const hotel = await loadHotel(tx, access, input.propertyId, { hold: true })
    const before = await countLimitOf(tx, hotel.id)
    if (before === input.limit) return
    await tx
      .insert(stockSettings)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        countLimit: input.limit,
      })
      .onConflictDoUpdate({
        target: stockSettings.propertyId,
        set: { countLimit: input.limit, updatedAt: new Date() },
      })
    await recordAudit(tx, access, {
      action: 'stock_count_limit.changed',
      entityType: 'property',
      entityId: hotel.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { limit: before },
      after: {
        limit: input.limit,
        hotelName: hotel.name,
        ...(hotel.live ? { exception: 'setup_changed', liveProperty: true } : {}),
      },
    })
  })
  return { limit: input.limit }
}
