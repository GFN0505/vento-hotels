// Stock items (spec: stage-5-stores "Import"): the hotel's stores' items, each row an item in a
// store at the import's hotel with its levels and, optionally, its opening stock. The store must
// already exist (named on the Stores page). An item new to the group is added; an item already in
// the group is used as it is. An item already in that store is "already in Vento". Opening stock
// posts no journal: it is in the company's ledger opening balances. Undo (undo-records.ts) reverses
// the opening (movements are append-only), takes the item out of the store, and archives an item
// the row added that no other store holds; refused once the item has been counted in that store.
import {
  dec,
  formatMoney,
  newId,
  quantitySchema,
  quantityText,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
  type StockCategory,
  stockItemFieldsSchema,
  stockValue,
  unitCostSchema,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import { stockItems, stockMovements, storeItems, stores } from '../../../db/schema/stores.ts'
import type { Reader } from '../../../folios/context.ts'
import { addToStore, insertItem, writeOpening } from '../../../stores/setup.ts'
import type { Access } from '../../../tenancy/access.ts'
import { headerOf, type Problem } from '../cells.ts'
import { checked, type Kind, plural, type Tx } from './types.ts'

export type StockItemImportRow = {
  storeId: string
  storeName: string
  item: {
    name: string
    category: StockCategory
    purchaseUnit: string
    issueUnit: string
    perPurchase: string
  }
  par: string
  reorder: string
  opening: { quantity: string; unitCost: string } | null
}

const h = (key: string) => headerOf('stock_items', key)
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '')
const plain = (text: string | undefined) => (text ?? '').replace(/[,₦\s]/g, '')

// "Food", "food", "Guest supplies", "guest_supplies".
const CATEGORY_WORDS = new Map<string, StockCategory>([
  ...STOCK_CATEGORIES.map((c) => [squash(c), c] as const),
  ...STOCK_CATEGORIES.map((c) => [squash(STOCK_CATEGORY_LABELS[c]), c] as const),
  ['drinks', 'beverage'],
  ['housekeeping', 'guest_supplies'],
  ['diesel', 'fuel'],
])

const FIELD_COLUMN: Record<string, string> = {
  name: 'item',
  category: 'category',
  purchaseUnit: 'purchaseUnit',
  issueUnit: 'issueUnit',
  perPurchase: 'perPurchase',
}

async function storesAt(db: Reader, access: Access, propertyId: string) {
  const rows = await db
    .select({ id: stores.id, name: stores.name })
    .from(stores)
    .where(
      and(
        eq(stores.organizationId, access.organizationId),
        eq(stores.propertyId, propertyId),
        isNull(stores.archivedAt),
      ),
    )
  return new Map(rows.map((r) => [r.name.toLowerCase(), r]))
}

async function heldAt(db: Reader, access: Access, propertyId: string) {
  const rows = await db
    .select({ storeId: storeItems.storeId, name: stockItems.name })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(
      and(
        eq(storeItems.organizationId, access.organizationId),
        eq(storeItems.propertyId, propertyId),
        isNull(storeItems.removedAt),
      ),
    )
  return new Set(rows.map((r) => `${r.storeId}|${r.name.toLowerCase()}`))
}

function level(text: string | undefined, column: string, errors: Problem[]): string {
  const value = plain(text)
  if (!value) return '0.000'
  const parsed = quantitySchema.safeParse(value)
  if (!parsed.success) {
    errors.push({ field: h(column), message: 'Enter a number with up to 3 decimal places' })
    return '0.000'
  }
  return parsed.data
}

function openingOf(c: Record<string, string>, errors: Problem[]) {
  const quantityText = plain(c.quantity)
  const costText = plain(c.unitCost)
  if (!quantityText && !costText) return null
  const quantity = quantitySchema.safeParse(quantityText || 'x')
  if (!quantity.success) {
    errors.push({ field: h('quantity'), message: 'Enter the quantity on the shelf, like 25' })
  }
  const cost = unitCostSchema.safeParse(costText || 'x')
  if (!cost.success) {
    errors.push({ field: h('unitCost'), message: 'Enter the cost per issue unit, like 4,800.00' })
  }
  if (!quantity.success || !cost.success) return null
  if (dec(quantity.data).isZero()) return null
  return { quantity: quantity.data, unitCost: cost.data }
}

export const stockItemsKind: Kind<StockItemImportRow> = {
  async check({ db, access, hotel }, rows) {
    const named = await storesAt(db, access, hotel.id)
    const held = await heldAt(db, access, hotel.id)
    const seen = new Map<string, number>()
    return rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const store = named.get((c.store ?? '').trim().toLowerCase())
      if (!store) {
        errors.push({
          field: h('store'),
          message: `${hotel.name} has no store called ${(c.store ?? '').trim() || 'that'}. Add it on the Stores page first.`,
        })
      }
      const category = CATEGORY_WORDS.get(squash(c.category ?? ''))
      if (!category) {
        errors.push({ field: h('category'), message: 'Enter a category, like Food or Beverage' })
      }
      const parsed = stockItemFieldsSchema.safeParse({
        name: c.item ?? '',
        category: category ?? 'food',
        purchaseUnit: c.purchaseUnit ?? '',
        issueUnit: c.issueUnit ?? '',
        perPurchase: plain(c.perPurchase),
      })
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            field: h(FIELD_COLUMN[String(issue.path[0])] ?? 'item'),
            message: issue.message,
          })
        }
      }
      const par = level(c.par, 'par', errors)
      const reorder = level(c.reorder, 'reorder', errors)
      if (dec(reorder).greaterThan(par)) {
        errors.push({ field: h('reorder'), message: 'Reorder at must be at or below par' })
      }
      const opening = openingOf(c, errors)
      const key = store && parsed.success ? `${store.id}|${parsed.data.name.toLowerCase()}` : ''
      const twin = key ? seen.get(key) : undefined
      if (twin) errors.push({ field: h('item'), message: `Same item and store as row ${twin}` })
      else if (key) seen.set(key, row.rowNumber)
      if (errors.length || !parsed.success || !store) return checked(row, errors, null)
      const normalized: StockItemImportRow = {
        storeId: store.id,
        storeName: store.name,
        item: parsed.data,
        par,
        reorder,
        opening,
      }
      return checked(
        row,
        [],
        normalized,
        held.has(key) ? `Already in Vento: ${parsed.data.name} in ${store.name}` : undefined,
      )
    })
  },

  async apply({ tx, access, jobId }, row) {
    const created: { kind: string; id: string; version?: number }[] = []
    const [found] = await tx
      .select()
      .from(stockItems)
      .where(
        and(
          eq(stockItems.organizationId, access.organizationId),
          isNull(stockItems.archivedAt),
          sql`lower(${stockItems.name}) = lower(${row.item.name})`,
        ),
      )
    // Added to the store since the preview (or the same file applied again): skipped, never the
    // batch failed, and its levels and opening stock are left as they are.
    if (found) {
      const [held] = await tx
        .select({ id: storeItems.id })
        .from(storeItems)
        .where(
          and(
            eq(storeItems.storeId, row.storeId),
            eq(storeItems.itemId, found.id),
            isNull(storeItems.removedAt),
          ),
        )
      if (held) return { duplicate: `Already in Vento: ${found.name} in ${row.storeName}` }
    }
    const item = found ?? (await insertItem(tx, access, row.item, { importJobId: jobId }))
    const added = await addToStore(tx, access, {
      storeId: row.storeId,
      itemId: item.id,
      par: row.par,
      reorder: row.reorder,
      importJobId: jobId,
    })
    created.push({ kind: 'store_item', id: added.id })
    if (row.opening) {
      const opened = await writeOpening(tx, access, {
        storeItemId: added.id,
        quantity: row.opening.quantity,
        unitCost: row.opening.unitCost,
        idempotencyKey: newId(),
        importJobId: jobId,
      })
      created.push({ kind: 'stock_opening', id: opened.movementId })
    }
    if (!found) created.push({ kind: 'stock_item', id: item.id })
    return { created }
  },

  previewHeaders: ['Store', 'Item', 'Category', 'Par / reorder', 'Opening stock', 'Value'],
  previewCells: (row) => [
    row.storeName,
    row.item.name,
    STOCK_CATEGORY_LABELS[row.item.category],
    `${quantityText(row.par)} / ${quantityText(row.reorder)} ${row.item.issueUnit}`,
    row.opening ? `${quantityText(row.opening.quantity)} ${row.item.issueUnit}` : 'None',
    row.opening ? naira(stockValue(row.opening.quantity, row.opening.unitCost)) : '',
  ],
  summary(list) {
    const value = list.reduce(
      (sum, r) => (r.opening ? sum.plus(stockValue(r.opening.quantity, r.opening.unitCost)) : sum),
      dec('0'),
    )
    return [
      { label: 'Rows', value: plural(list.length, 'item', 'items') },
      {
        label: 'With opening stock',
        value: plural(list.filter((r) => r.opening).length, 'item', 'items'),
      },
      { label: 'Opening value', value: naira(value.toFixed(2)) },
    ]
  },
}

// --- Undo ---------------------------------------------------------------------------------------------

type UndoAt = { tx: Tx; access: Access; hotel: { businessDate: string } }

export async function assessStockRow(
  c: UndoAt,
  records: { kind: string; id: string }[],
): Promise<{ keep: string | null; money?: string }> {
  const held = records.find((r) => r.kind === 'store_item')
  if (!held) return { keep: null }
  const [moved] = await c.tx
    .select({ name: stockItems.name })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockItems.id, stockMovements.itemId))
    .where(and(eq(stockMovements.storeItemId, held.id), ne(stockMovements.kind, 'opening')))
    .limit(1)
  if (moved) return { keep: `${moved.name} has been counted since` }
  const opening = records.find((r) => r.kind === 'stock_opening')
  if (!opening) return { keep: null }
  const [row] = await c.tx
    .select({ value: stockMovements.value })
    .from(stockMovements)
    .where(eq(stockMovements.id, opening.id))
  return { keep: null, money: row?.value ?? '0.00' }
}

export async function removeStockRow(
  c: UndoAt,
  records: { kind: string; id: string }[],
  reason: string,
): Promise<string | null> {
  const held = records.find((r) => r.kind === 'store_item')
  if (held) await takeOut(c, held.id, reason)
  const item = records.find((r) => r.kind === 'stock_item')
  if (item) await archiveIfUnheld(c, item.id, reason)
  return null
}

// Reverses whatever opening stock is left (append-only) and takes the item out of the store.
async function takeOut(c: UndoAt, storeItemId: string, reason: string) {
  const [row] = await c.tx
    .select()
    .from(storeItems)
    .where(eq(storeItems.id, storeItemId))
    .for('update')
  if (!row || row.removedAt) return
  const open = await c.tx
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.storeItemId, row.id),
        isNull(stockMovements.reversesId),
        sql`not exists (select 1 from stock_movements r where r.reverses_id = ${stockMovements.id})`,
      ),
    )
  for (const movement of open) {
    await c.tx.insert(stockMovements).values({
      organizationId: row.organizationId,
      propertyId: row.propertyId,
      storeId: row.storeId,
      itemId: row.itemId,
      storeItemId: row.id,
      kind: 'opening',
      quantity: dec(movement.quantity).negated().toFixed(3),
      unitCost: movement.unitCost,
      value: dec(movement.value).negated().toFixed(2),
      businessDate: c.hotel.businessDate,
      reversesId: movement.id,
      byMemberId: c.access.memberId,
      byName: c.access.userName,
      deviceId: c.access.deviceId,
    })
  }
  const now = new Date()
  await c.tx
    .update(storeItems)
    .set({ removedAt: now, updatedAt: now })
    .where(eq(storeItems.id, row.id))
  await recordAudit(c.tx, c.access, {
    action: 'stock_levels.changed',
    entityType: 'store_item',
    entityId: row.id,
    propertyId: row.propertyId,
    businessDate: c.hotel.businessDate,
    reason,
    before: { inStore: true },
    after: { inStore: false, openingReversed: open.length > 0 },
  })
}

async function archiveIfUnheld(c: UndoAt, itemId: string, reason: string) {
  const [held] = await c.tx
    .select({ id: storeItems.id })
    .from(storeItems)
    .where(and(eq(storeItems.itemId, itemId), isNull(storeItems.removedAt)))
    .limit(1)
  if (held) return
  const [row] = await c.tx.select().from(stockItems).where(eq(stockItems.id, itemId)).for('update')
  if (!row || row.archivedAt) return
  const now = new Date()
  await c.tx
    .update(stockItems)
    .set({ archivedAt: now, archiveReason: reason, version: row.version + 1, updatedAt: now })
    .where(eq(stockItems.id, row.id))
  await recordAudit(c.tx, c.access, {
    action: 'stock_item.archived',
    entityType: 'stock_item',
    entityId: row.id,
    reason,
    before: { archived: false },
    after: { archived: true, name: row.name },
  })
}
