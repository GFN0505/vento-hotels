// A hotel's menu (spec: docs/specs/stage-3-outlets-and-menus.md, plan ⚑ 2): ordered categories, and
// items with a price at each outlet that sells it, modifier groups, one station, a tax category and
// Available. An item is saved whole in one transaction: its prices are replaced as a set, its groups
// and choices updated by id, and those taken off archived (a later order line may still name them).
// Every change is audited with the item as it was and as it is; archived items can be restored.
import {
  type ArchiveInput,
  archiveInputSchema,
  type MenuCategory,
  type MenuItem,
  moveCategoryInputSchema,
  POS_MAX_CATEGORIES,
  POS_MAX_ITEMS,
  type SaveCategoryInput,
  type SaveItemInput,
  type SetAvailableInput,
  saveCategoryInputSchema,
  saveItemInputSchema,
  setAvailableInputSchema,
} from '@vento/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  max,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import {
  posCategories,
  posItemPrices,
  posItems,
  posModifierGroups,
  posModifierOptions,
  posOutlets,
  posStations,
} from '../db/schema/pos.ts'
import { type BookingHotel, holdBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  nameTaken,
  notFound,
  requireAvailable,
  requireSetup,
  restoreBlocked,
  stillUsed,
  tooMany,
} from './context.ts'
import { itemViews } from './read.ts'

type Writer = Pick<Database, 'transaction'>
type ItemAsk = z.output<typeof saveItemInputSchema>

const auditAt = (hotel: BookingHotel, entityType: string) => ({
  propertyId: hotel.id,
  businessDate: hotel.businessDate,
  entityType,
})

async function lockCategory(tx: Tx, access: Access, hotel: BookingHotel, id: string) {
  const [row] = await tx
    .select()
    .from(posCategories)
    .where(
      and(
        eq(posCategories.id, id),
        eq(posCategories.organizationId, access.organizationId),
        eq(posCategories.propertyId, hotel.id),
        isNull(posCategories.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw notFound('category')
  return row
}

async function itemCount(tx: Tx, categoryId: string) {
  const [row] = await tx
    .select({ n: count() })
    .from(posItems)
    .where(and(eq(posItems.categoryId, categoryId), isNull(posItems.archivedAt)))
  return row?.n ?? 0
}

export async function saveCategory(
  db: Writer,
  access: Access,
  input: SaveCategoryInput,
): Promise<MenuCategory> {
  requireSetup(access)
  const ask = saveCategoryInputSchema.parse(input)
  try {
    return await db.transaction(async (tx) => {
      const hotel = await holdBookingHotel(tx, access, ask.propertyId)
      const same = and(
        eq(posCategories.propertyId, hotel.id),
        isNull(posCategories.archivedAt),
        sql`lower(${posCategories.name}) = lower(${ask.name})`,
        ask.id ? ne(posCategories.id, ask.id) : undefined,
      )
      if ((await tx.select({ id: posCategories.id }).from(posCategories).where(same)).length) {
        throw nameTaken('category', ask.name)
      }
      if (ask.id) {
        const before = await lockCategory(tx, access, hotel, ask.id)
        await tx
          .update(posCategories)
          .set({ name: ask.name })
          .where(eq(posCategories.id, before.id))
        await recordAudit(tx, access, {
          action: 'pos_category.changed',
          ...auditAt(hotel, 'pos_category'),
          entityId: before.id,
          before: { name: before.name },
          after: { name: ask.name },
        })
        return { id: before.id, name: ask.name, items: await itemCount(tx, before.id) }
      }
      const [live] = await tx
        .select({ n: count(), last: max(posCategories.position) })
        .from(posCategories)
        .where(and(eq(posCategories.propertyId, hotel.id), isNull(posCategories.archivedAt)))
      if ((live?.n ?? 0) >= POS_MAX_CATEGORIES) throw tooMany('categories', POS_MAX_CATEGORIES)
      const [row] = await tx
        .insert(posCategories)
        .values({
          organizationId: access.organizationId,
          propertyId: hotel.id,
          name: ask.name,
          // Last on the menu.
          position: (live?.last ?? 0) + 1,
        })
        .returning()
      if (!row) throw new Error('category not saved')
      await recordAudit(tx, access, {
        action: 'pos_category.created',
        ...auditAt(hotel, 'pos_category'),
        entityId: row.id,
        after: { name: row.name },
      })
      return { id: row.id, name: row.name, items: 0 }
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'pos_categories_name_unique') {
      throw nameTaken('category', ask.name)
    }
    throw error
  }
}

// One place up or down the menu: swaps with its neighbour.
export function moveCategory(
  db: Writer,
  access: Access,
  input: z.input<typeof moveCategoryInputSchema>,
) {
  requireSetup(access)
  const ask = moveCategoryInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const row = await lockCategory(tx, access, hotel, ask.id)
    const up = ask.direction === 'up'
    const [neighbour] = await tx
      .select()
      .from(posCategories)
      .where(
        and(
          eq(posCategories.propertyId, hotel.id),
          isNull(posCategories.archivedAt),
          up ? lt(posCategories.position, row.position) : gt(posCategories.position, row.position),
        ),
      )
      .orderBy(up ? desc(posCategories.position) : asc(posCategories.position))
      .limit(1)
      .for('update')
    if (!neighbour) return { id: row.id }
    await tx
      .update(posCategories)
      .set({ position: neighbour.position })
      .where(eq(posCategories.id, row.id))
    await tx
      .update(posCategories)
      .set({ position: row.position })
      .where(eq(posCategories.id, neighbour.id))
    await recordAudit(tx, access, {
      action: 'pos_category.moved',
      ...auditAt(hotel, 'pos_category'),
      entityId: row.id,
      before: { name: row.name, after: up ? neighbour.name : null },
      after: { name: row.name, before: up ? neighbour.name : null, direction: ask.direction },
    })
    return { id: row.id }
  })
}

export function archiveCategory(db: Writer, access: Access, input: ArchiveInput) {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockCategory(tx, access, hotel, ask.id)
    const used = await itemCount(tx, before.id)
    if (used) throw stillUsed(before.name, used, 'category')
    await tx
      .update(posCategories)
      .set({ archivedAt: new Date() })
      .where(eq(posCategories.id, before.id))
    await recordAudit(tx, access, {
      action: 'pos_category.archived',
      ...auditAt(hotel, 'pos_category'),
      entityId: before.id,
      before: { name: before.name },
    })
    return { id: before.id }
  })
}

export async function lockItem(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  id: string,
  archived = false,
) {
  const [row] = await tx
    .select()
    .from(posItems)
    .where(
      and(
        eq(posItems.id, id),
        eq(posItems.organizationId, access.organizationId),
        eq(posItems.propertyId, hotel.id),
        archived ? sql`${posItems.archivedAt} is not null` : isNull(posItems.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw notFound('item')
  return row
}

export async function viewOf(tx: Tx, id: string): Promise<MenuItem> {
  const [row] = await tx.select().from(posItems).where(eq(posItems.id, id))
  if (!row) throw notFound('item')
  const [view] = await itemViews(tx, [row])
  if (!view) throw notFound('item')
  return view
}

// The item as the audit keeps it: names, not only ids, so the log reads on its own.
async function auditView(tx: Tx, item: MenuItem) {
  const [category] = await tx
    .select({ name: posCategories.name })
    .from(posCategories)
    .where(eq(posCategories.id, item.categoryId))
  const [station] = await tx
    .select({ name: posStations.name })
    .from(posStations)
    .where(eq(posStations.id, item.stationId))
  const outlets = await tx
    .select({ id: posOutlets.id, name: posOutlets.name })
    .from(posOutlets)
    .where(
      inArray(
        posOutlets.id,
        item.prices.map((price) => price.outletId),
      ),
    )
  const outletName = new Map(outlets.map((outlet) => [outlet.id, outlet.name]))
  return {
    name: item.name,
    category: category?.name ?? null,
    station: station?.name ?? null,
    taxCategory: item.taxCategory,
    available: item.available,
    currency: 'NGN',
    prices: item.prices.map((p) => ({
      outlet: outletName.get(p.outletId) ?? p.outletId,
      price: p.price,
    })),
    groups: item.groups.map((g) => ({
      name: g.name,
      rule: g.rule,
      options: g.options.map((o) => ({ name: o.name, price: o.price })),
    })),
  }
}

// The category, station and outlets the item points at must be live at this hotel.
async function checkRefs(tx: Tx, access: Access, hotel: BookingHotel, ask: ItemAsk) {
  await lockCategory(tx, access, hotel, ask.categoryId)
  const [station] = await tx
    .select({ id: posStations.id })
    .from(posStations)
    .where(
      and(
        eq(posStations.id, ask.stationId),
        eq(posStations.organizationId, access.organizationId),
        eq(posStations.propertyId, hotel.id),
        isNull(posStations.archivedAt),
      ),
    )
    // Held until the item is saved, so the station or an outlet can't be archived meanwhile.
    .for('share')
  if (!station) throw notFound('station')
  const outletIds = ask.prices.map((price) => price.outletId)
  const outlets = await tx
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.organizationId, access.organizationId),
        eq(posOutlets.propertyId, hotel.id),
        inArray(posOutlets.id, outletIds),
        isNull(posOutlets.archivedAt),
      ),
    )
    .for('share')
  if (outlets.length !== outletIds.length) throw notFound('outlet')
}

// Prices replaced as a set; groups and choices kept by id, new ones added, the rest archived.
async function writeParts(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  itemId: string,
  ask: ItemAsk,
) {
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  await tx.delete(posItemPrices).where(eq(posItemPrices.itemId, itemId))
  await tx
    .insert(posItemPrices)
    .values(ask.prices.map((p) => ({ ...scope, itemId, outletId: p.outletId, price: p.price })))
  const now = new Date()
  const existing = await tx
    .select({ id: posModifierGroups.id })
    .from(posModifierGroups)
    .where(and(eq(posModifierGroups.itemId, itemId), isNull(posModifierGroups.archivedAt)))
  const ownGroups = new Set(existing.map((group) => group.id))
  const keptGroups: string[] = []
  for (const [position, group] of ask.groups.entries()) {
    let groupId: string
    if (group.id && ownGroups.has(group.id)) {
      groupId = group.id
      await tx
        .update(posModifierGroups)
        .set({ name: group.name, rule: group.rule, position })
        .where(eq(posModifierGroups.id, groupId))
    } else {
      const [row] = await tx
        .insert(posModifierGroups)
        .values({ ...scope, itemId, name: group.name, rule: group.rule, position })
        .returning({ id: posModifierGroups.id })
      if (!row) throw new Error('modifier group not saved')
      groupId = row.id
    }
    keptGroups.push(groupId)
    const options = await tx
      .select({ id: posModifierOptions.id })
      .from(posModifierOptions)
      .where(and(eq(posModifierOptions.groupId, groupId), isNull(posModifierOptions.archivedAt)))
    const ownOptions = new Set(options.map((option) => option.id))
    const keptOptions: string[] = []
    for (const [at, option] of group.options.entries()) {
      if (option.id && ownOptions.has(option.id)) {
        keptOptions.push(option.id)
        await tx
          .update(posModifierOptions)
          .set({ name: option.name, price: option.price, position: at })
          .where(eq(posModifierOptions.id, option.id))
      } else {
        const [row] = await tx
          .insert(posModifierOptions)
          .values({ ...scope, groupId, name: option.name, price: option.price, position: at })
          .returning({ id: posModifierOptions.id })
        if (row) keptOptions.push(row.id)
      }
    }
    await tx
      .update(posModifierOptions)
      .set({ archivedAt: now })
      .where(
        and(
          eq(posModifierOptions.groupId, groupId),
          isNull(posModifierOptions.archivedAt),
          notInArray(posModifierOptions.id, keptOptions),
        ),
      )
  }
  await tx
    .update(posModifierGroups)
    .set({ archivedAt: now })
    .where(
      and(
        eq(posModifierGroups.itemId, itemId),
        isNull(posModifierGroups.archivedAt),
        keptGroups.length ? notInArray(posModifierGroups.id, keptGroups) : undefined,
      ),
    )
}

async function nameFree(tx: Tx, hotel: BookingHotel, name: string, except?: string) {
  const [row] = await tx
    .select({ id: posItems.id })
    .from(posItems)
    .where(
      and(
        eq(posItems.propertyId, hotel.id),
        isNull(posItems.archivedAt),
        sql`lower(${posItems.name}) = lower(${name})`,
        except ? ne(posItems.id, except) : undefined,
      ),
    )
  return !row
}

export async function saveItem(
  db: Writer,
  access: Access,
  input: SaveItemInput,
): Promise<MenuItem> {
  requireSetup(access)
  const ask = saveItemInputSchema.parse(input)
  try {
    return await db.transaction(async (tx) => {
      const hotel = await holdBookingHotel(tx, access, ask.propertyId)
      await checkRefs(tx, access, hotel, ask)
      if (!(await nameFree(tx, hotel, ask.name, ask.id))) throw nameTaken('item', ask.name)
      const fields = {
        name: ask.name,
        categoryId: ask.categoryId,
        stationId: ask.stationId,
        taxCategory: ask.taxCategory,
      }
      if (ask.id) {
        // Available changes only through setAvailable (its own audit event), never by a save.
        const row = await lockItem(tx, access, hotel, ask.id)
        const before = await auditView(tx, await viewOf(tx, row.id))
        await tx.update(posItems).set(fields).where(eq(posItems.id, row.id))
        await writeParts(tx, access, hotel, row.id, ask)
        const view = await viewOf(tx, row.id)
        await recordAudit(tx, access, {
          action: 'pos_item.changed',
          ...auditAt(hotel, 'pos_item'),
          entityId: row.id,
          before,
          after: await auditView(tx, view),
        })
        return view
      }
      const [live] = await tx
        .select({ n: count() })
        .from(posItems)
        .where(and(eq(posItems.propertyId, hotel.id), isNull(posItems.archivedAt)))
      if ((live?.n ?? 0) >= POS_MAX_ITEMS) throw tooMany('items on the menu', POS_MAX_ITEMS)
      const [row] = await tx
        .insert(posItems)
        .values({
          organizationId: access.organizationId,
          propertyId: hotel.id,
          ...fields,
          available: ask.available,
        })
        .returning({ id: posItems.id })
      if (!row) throw new Error('item not saved')
      await writeParts(tx, access, hotel, row.id, ask)
      const view = await viewOf(tx, row.id)
      await recordAudit(tx, access, {
        action: 'pos_item.created',
        ...auditAt(hotel, 'pos_item'),
        entityId: row.id,
        after: await auditView(tx, view),
      })
      return view
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'pos_items_name_unique') {
      throw nameTaken('item', ask.name)
    }
    throw error
  }
}

export function setItemAvailable(
  db: Writer,
  access: Access,
  input: SetAvailableInput,
): Promise<MenuItem> {
  requireAvailable(access)
  const ask = setAvailableInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const row = await lockItem(tx, access, hotel, ask.id)
    if (row.available !== ask.available) {
      await tx.update(posItems).set({ available: ask.available }).where(eq(posItems.id, row.id))
      await recordAudit(tx, access, {
        action: 'pos_item.availability_changed',
        ...auditAt(hotel, 'pos_item'),
        entityId: row.id,
        before: { name: row.name, available: row.available },
        after: { name: row.name, available: ask.available },
      })
    }
    return viewOf(tx, row.id)
  })
}

export function archiveItem(db: Writer, access: Access, input: ArchiveInput) {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const row = await lockItem(tx, access, hotel, ask.id)
    const before = await auditView(tx, await viewOf(tx, row.id))
    await tx.update(posItems).set({ archivedAt: new Date() }).where(eq(posItems.id, row.id))
    await recordAudit(tx, access, {
      action: 'pos_item.archived',
      ...auditAt(hotel, 'pos_item'),
      entityId: row.id,
      before,
    })
    return { id: row.id }
  })
}

// Back on the menu as it was, if its name, category and station are still free and live.
export async function restoreItem(
  db: Writer,
  access: Access,
  input: ArchiveInput,
): Promise<MenuItem> {
  requireSetup(access)
  const ask = archiveInputSchema.parse(input)
  try {
    return await db.transaction(async (tx) => {
      const hotel = await holdBookingHotel(tx, access, ask.propertyId)
      const row = await lockItem(tx, access, hotel, ask.id, true)
      if (!(await nameFree(tx, hotel, row.name))) throw nameTaken('item', row.name)
      const [category] = await tx
        .select({ id: posCategories.id })
        .from(posCategories)
        .where(and(eq(posCategories.id, row.categoryId), isNull(posCategories.archivedAt)))
      const [station] = await tx
        .select({ id: posStations.id })
        .from(posStations)
        .where(and(eq(posStations.id, row.stationId), isNull(posStations.archivedAt)))
      if (!category || !station) {
        throw restoreBlocked(
          `${row.name}'s ${category ? 'station' : 'category'} was archived. Add the item again instead.`,
        )
      }
      const [sold] = await tx
        .select({ outletId: posItemPrices.outletId })
        .from(posItemPrices)
        .innerJoin(posOutlets, eq(posOutlets.id, posItemPrices.outletId))
        .where(and(eq(posItemPrices.itemId, row.id), isNull(posOutlets.archivedAt)))
        .limit(1)
        .for('share', { of: posOutlets })
      if (!sold) {
        throw restoreBlocked(
          `${row.name} isn't sold at any outlet now. Add the item again instead.`,
        )
      }
      await tx.update(posItems).set({ archivedAt: null }).where(eq(posItems.id, row.id))
      const view = await viewOf(tx, row.id)
      await recordAudit(tx, access, {
        action: 'pos_item.restored',
        ...auditAt(hotel, 'pos_item'),
        entityId: row.id,
        after: await auditView(tx, view),
      })
      return view
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'pos_items_name_unique') {
      throw nameTaken('item', 'An item of that name')
    }
    throw error
  }
}
