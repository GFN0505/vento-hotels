// The minibar price list per hotel (spec: docs/specs/stage-2-minibar.md, rule 1): read by whoever
// posts or sets up housekeeping, edited in Settings › Housekeeping with housekeeping.assign. Prices
// include taxes and service charge, always (decision 0032). Items are archived, never deleted, and
// every change is audited with before and after.
import {
  archiveMinibarItemInputSchema,
  boardInputSchema,
  MINIBAR_MAX_ITEMS,
  type MinibarItem,
  type MinibarList,
  type SaveMinibarItemInput,
  saveMinibarItemInputSchema,
} from '@vento/shared'
import { and, asc, count, desc, eq, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { minibarItems } from '../db/schema/minibar.ts'
import {
  holdBookingHotel,
  loadBookingHotel,
  type Reader,
  type Tx,
} from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  canEditPrices,
  itemNotFound,
  listFull,
  nameTaken,
  requireEdit,
  requireRead,
  type Scope,
} from './context.ts'

type Row = typeof minibarItems.$inferSelect

const toView = (row: Row): MinibarItem => ({
  id: row.id,
  name: row.name,
  price: row.price,
  taxCategory: row.taxCategory as MinibarItem['taxCategory'],
  active: row.active,
})

// The hotel's items not archived: active first, then by name.
export async function itemsOf(db: Reader, scope: Scope, onlyActive = false): Promise<Row[]> {
  return db
    .select()
    .from(minibarItems)
    .where(
      and(
        eq(minibarItems.organizationId, scope.organizationId),
        eq(minibarItems.propertyId, scope.propertyId),
        isNull(minibarItems.archivedAt),
        onlyActive ? eq(minibarItems.active, true) : undefined,
      ),
    )
    .orderBy(desc(minibarItems.active), asc(sql`lower(${minibarItems.name})`))
}

export async function listMinibarItems(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<MinibarList> {
  requireRead(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const rows = await itemsOf(db, { organizationId: access.organizationId, propertyId: hotel.id })
  return {
    hotel: { id: hotel.id, name: hotel.name },
    canEdit: canEditPrices(access),
    items: rows.map(toView),
  }
}

async function lockItem(tx: Tx, scope: Scope, id: string): Promise<Row> {
  const [row] = await tx
    .select()
    .from(minibarItems)
    .where(
      and(
        eq(minibarItems.id, id),
        eq(minibarItems.organizationId, scope.organizationId),
        eq(minibarItems.propertyId, scope.propertyId),
        isNull(minibarItems.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw itemNotFound()
  return row
}

async function sameName(tx: Tx, scope: Scope, name: string, except?: string) {
  const [row] = await tx
    .select({ id: minibarItems.id })
    .from(minibarItems)
    .where(
      and(
        eq(minibarItems.propertyId, scope.propertyId),
        isNull(minibarItems.archivedAt),
        sql`lower(${minibarItems.name}) = lower(${name})`,
        except ? ne(minibarItems.id, except) : undefined,
      ),
    )
  return Boolean(row)
}

export async function saveMinibarItem(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: SaveMinibarItemInput,
): Promise<MinibarItem> {
  requireEdit(access)
  const ask = saveMinibarItemInputSchema.parse(input)
  try {
    return await saveInTx(db, access, ask)
  } catch (error) {
    // The same name saved twice at once: the unique index keeps one.
    if (isUniqueViolation(error) && violatedConstraint(error) === 'minibar_items_name_unique') {
      throw nameTaken(ask.name)
    }
    throw error
  }
}

function saveInTx(
  db: Pick<Database, 'transaction'>,
  access: Access,
  ask: ReturnType<typeof saveMinibarItemInputSchema.parse>,
): Promise<MinibarItem> {
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const fields = {
      name: ask.name,
      price: ask.price,
      taxCategory: ask.taxCategory,
      active: ask.active,
    }
    const at = {
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      entityType: 'minibar_item',
    }
    if (ask.id) {
      const before = await lockItem(tx, scope, ask.id)
      if (await sameName(tx, scope, ask.name, before.id)) throw nameTaken(ask.name)
      const [row] = await tx
        .update(minibarItems)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(minibarItems.id, before.id))
        .returning()
      if (!row) throw itemNotFound()
      await recordAudit(tx, access, {
        action: 'minibar_item.changed',
        ...at,
        entityId: row.id,
        before: toView(before),
        after: toView(row),
      })
      return toView(row)
    }
    if (await sameName(tx, scope, ask.name)) throw nameTaken(ask.name)
    const [counted] = await tx
      .select({ n: count() })
      .from(minibarItems)
      .where(and(eq(minibarItems.propertyId, hotel.id), isNull(minibarItems.archivedAt)))
    if ((counted?.n ?? 0) >= MINIBAR_MAX_ITEMS) throw listFull(MINIBAR_MAX_ITEMS)
    const [row] = await tx
      .insert(minibarItems)
      .values({ ...scope, ...fields })
      .returning()
    if (!row) throw new Error('minibar item not saved')
    await recordAudit(tx, access, {
      action: 'minibar_item.created',
      ...at,
      entityId: row.id,
      after: toView(row),
    })
    return toView(row)
  })
}

export async function archiveMinibarItem(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: { propertyId: string; id: string },
): Promise<{ id: string }> {
  requireEdit(access)
  const ask = archiveMinibarItemInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockItem(
      tx,
      { organizationId: access.organizationId, propertyId: hotel.id },
      ask.id,
    )
    await tx
      .update(minibarItems)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(eq(minibarItems.id, before.id))
    await recordAudit(tx, access, {
      action: 'minibar_item.archived',
      entityType: 'minibar_item',
      entityId: before.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: toView(before),
      after: { ...toView(before), archived: true },
    })
    return { id: before.id }
  })
}
