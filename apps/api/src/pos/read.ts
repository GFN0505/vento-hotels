// Reading a hotel's outlets and menu (spec: docs/specs/stage-3-outlets-and-menus.md): the Menu page's
// frame (outlets, stations, categories and counts), its items a page at a time, an outlet's tables,
// and the whole menu as a POS device keeps it for offline selling. Archived rows never show, except
// archived items when asked for; prices at an archived outlet are left out.

import { ORPCError } from '@orpc/server'
import {
  type ItemsInput,
  type ItemsPage,
  itemsInputSchema,
  type MenuItem,
  type ModifierGroup,
  menuPhotoPath,
  type Outlet,
  type PosMenu,
  type PosSetup,
  type PosTable,
  type PosTables,
  pageOffset,
  posHotelInputSchema,
  type Station,
  tablesInputSchema,
  toPage,
} from '@vento/shared'
import { and, asc, count, eq, ilike, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  posCategories,
  posItemPrices,
  posItems,
  posModifierGroups,
  posModifierOptions,
  posOutlets,
  posStationOutlets,
  posStations,
  posTables,
} from '../db/schema/pos.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import { loadBookingHotel, type Reader } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { canSetUp, notFound, requireMenuRead, requireSetupRead, type Scope } from './context.ts'

type ItemRow = typeof posItems.$inferSelect
type TableRow = typeof posTables.$inferSelect

const inHotel = (table: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }, scope: Scope) =>
  and(eq(table.organizationId, scope.organizationId), eq(table.propertyId, scope.propertyId))

// Natural order for table names: 2 before 10, "Bar 1" after "8".
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })

export const tableView = (row: TableRow): PosTable => ({
  id: row.id,
  area: row.area,
  name: row.name,
  seats: row.seats,
  shape: row.shape as PosTable['shape'],
})

// Live tables of the given outlets, by area (in the order each was first used), then by name.
export async function tablesOf(
  db: Reader,
  scope: Scope,
  outletIds: readonly string[],
): Promise<Map<string, PosTable[]>> {
  const byOutlet = new Map<string, PosTable[]>()
  if (outletIds.length === 0) return byOutlet
  const rows = await db
    .select()
    .from(posTables)
    .where(
      and(
        inHotel(posTables, scope),
        inArray(posTables.outletId, [...outletIds]),
        isNull(posTables.archivedAt),
      ),
    )
    .orderBy(asc(posTables.createdAt))
  const areaOrder = new Map<string, number>()
  for (const row of rows) {
    const key = `${row.outletId}:${row.area.toLowerCase()}`
    if (!areaOrder.has(key)) areaOrder.set(key, areaOrder.size)
  }
  const area = (row: TableRow) => areaOrder.get(`${row.outletId}:${row.area.toLowerCase()}`) ?? 0
  for (const row of [...rows].sort((a, b) => area(a) - area(b) || byName(a, b))) {
    const list = byOutlet.get(row.outletId) ?? []
    list.push(tableView(row))
    byOutlet.set(row.outletId, list)
  }
  return byOutlet
}

// In the order they were added. The id (UUID v7, time-ordered) breaks ties between outlets added in
// one transaction, whose created times are equal; without it a later change could reorder them.
export async function outletsOf(db: Reader, scope: Scope) {
  return db
    .select()
    .from(posOutlets)
    .where(and(inHotel(posOutlets, scope), isNull(posOutlets.archivedAt)))
    .orderBy(asc(posOutlets.createdAt), asc(posOutlets.id))
}

export function outletView(
  row: typeof posOutlets.$inferSelect,
  tables: readonly PosTable[],
): Outlet {
  const areas: string[] = []
  for (const table of tables) if (!areas.includes(table.area)) areas.push(table.area)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as Outlet['kind'],
    closesAt: row.closesAt,
    pricesIncludeTaxes: row.pricesIncludeTaxes,
    tables: tables.length,
    areas,
    guestMenu: { on: row.guestMenuOn, slug: row.guestMenuSlug },
  }
}

export async function stationsOf(db: Reader, scope: Scope): Promise<Station[]> {
  const rows = await db
    .select({ id: posStations.id, name: posStations.name })
    .from(posStations)
    .where(and(inHotel(posStations, scope), isNull(posStations.archivedAt)))
    .orderBy(asc(posStations.name))
  if (rows.length === 0) return []
  const links = await db
    .select({ stationId: posStationOutlets.stationId, outletId: posStationOutlets.outletId })
    .from(posStationOutlets)
    .innerJoin(posOutlets, eq(posOutlets.id, posStationOutlets.outletId))
    .where(
      and(
        inArray(
          posStationOutlets.stationId,
          rows.map((row) => row.id),
        ),
        isNull(posOutlets.archivedAt),
      ),
    )
    .orderBy(asc(posOutlets.createdAt), asc(posOutlets.id))
  return rows.map((row) => ({
    ...row,
    outletIds: links.filter((link) => link.stationId === row.id).map((link) => link.outletId),
  }))
}

// Each item with its prices at live outlets and its live modifier groups and choices, in order.
export async function itemViews(db: Reader, rows: readonly ItemRow[]): Promise<MenuItem[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  // One after the other: inside a transaction they share one connection.
  const prices = await db
    .select({
      itemId: posItemPrices.itemId,
      outletId: posItemPrices.outletId,
      price: posItemPrices.price,
    })
    .from(posItemPrices)
    .innerJoin(posOutlets, eq(posOutlets.id, posItemPrices.outletId))
    .where(and(inArray(posItemPrices.itemId, ids), isNull(posOutlets.archivedAt)))
    .orderBy(asc(posOutlets.createdAt), asc(posOutlets.id))
  const groups = await db
    .select()
    .from(posModifierGroups)
    .where(and(inArray(posModifierGroups.itemId, ids), isNull(posModifierGroups.archivedAt)))
    .orderBy(asc(posModifierGroups.position))
  const options =
    groups.length === 0
      ? []
      : await db
          .select()
          .from(posModifierOptions)
          .where(
            and(
              inArray(
                posModifierOptions.groupId,
                groups.map((group) => group.id),
              ),
              isNull(posModifierOptions.archivedAt),
            ),
          )
          .orderBy(asc(posModifierOptions.position))
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    stationId: row.stationId,
    taxCategory: row.taxCategory as MenuItem['taxCategory'],
    available: row.available,
    archived: row.archivedAt !== null,
    photoUrl: row.photo ? menuPhotoPath(row.photo) : null,
    prices: prices
      .filter((price) => price.itemId === row.id)
      .map(({ outletId, price }) => ({ outletId, price })),
    groups: groups
      .filter((group) => group.itemId === row.id)
      .map(
        (group): ModifierGroup => ({
          id: group.id,
          name: group.name,
          rule: group.rule as ModifierGroup['rule'],
          options: options
            .filter((option) => option.groupId === group.id)
            .map(({ id, name, price }) => ({ id, name, price })),
        }),
      ),
  }))
}

export async function getPosSetup(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<PosSetup> {
  requireSetupRead(access)
  const ask = posHotelInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const outlets = await outletsOf(db, scope)
  const [tables, stations, categories, counts] = await Promise.all([
    tablesOf(
      db,
      scope,
      outlets.map((outlet) => outlet.id),
    ),
    stationsOf(db, scope),
    db
      .select({
        id: posCategories.id,
        name: posCategories.name,
        items: sql<number>`count(${posItems.id})::int`,
      })
      .from(posCategories)
      .leftJoin(
        posItems,
        and(eq(posItems.categoryId, posCategories.id), isNull(posItems.archivedAt)),
      )
      .where(and(inHotel(posCategories, scope), isNull(posCategories.archivedAt)))
      .groupBy(posCategories.id)
      .orderBy(asc(posCategories.position), asc(posCategories.createdAt)),
    db
      .select({
        items: count(),
        unavailable: sql<number>`count(*) filter (where not ${posItems.available})::int`,
      })
      .from(posItems)
      .where(and(inHotel(posItems, scope), isNull(posItems.archivedAt))),
  ])
  return {
    hotel: { id: hotel.id, name: hotel.name },
    canEdit: canSetUp(access) && !access.deviceId,
    outlets: outlets.map((row) => outletView(row, tables.get(row.id) ?? [])),
    stations,
    categories,
    items: counts[0]?.items ?? 0,
    unavailable: counts[0]?.unavailable ?? 0,
  }
}

function showFilter(show: ReturnType<typeof itemsInputSchema.parse>['show']): SQL | undefined {
  switch (show) {
    case 'archived':
      return isNotNull(posItems.archivedAt)
    case 'food':
    case 'beverage':
      return and(isNull(posItems.archivedAt), eq(posItems.taxCategory, show))
    case 'unavailable':
      return and(isNull(posItems.archivedAt), eq(posItems.available, false))
    default:
      return isNull(posItems.archivedAt)
  }
}

// The Menu page's items, in menu order: by category, then by name.
export async function listPosItems(
  db: Reader,
  access: Access,
  input: ItemsInput,
): Promise<ItemsPage> {
  requireSetupRead(access)
  const ask = itemsInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const where = and(
    inHotel(posItems, scope),
    showFilter(ask.show),
    ask.search ? ilike(posItems.name, `%${ask.search.replace(/[%_\\]/g, '\\$&')}%`) : undefined,
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({ item: posItems })
      .from(posItems)
      .innerJoin(posCategories, eq(posCategories.id, posItems.categoryId))
      .where(where)
      .orderBy(asc(posCategories.position), asc(sql`lower(${posItems.name})`), asc(posItems.id))
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    db.select({ n: count() }).from(posItems).where(where),
  ])
  return toPage(
    await itemViews(
      db,
      rows.map((row) => row.item),
    ),
    total?.n ?? 0,
    ask,
  )
}

export async function getPosTables(
  db: Reader,
  access: Access,
  input: { propertyId: string; outletId: string },
): Promise<PosTables> {
  requireSetupRead(access)
  const ask = tablesInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [outlet] = await db
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(
      and(
        inHotel(posOutlets, scope),
        eq(posOutlets.id, ask.outletId),
        isNull(posOutlets.archivedAt),
      ),
    )
  if (!outlet) throw notFound('outlet')
  const tables = await tablesOf(db, scope, [outlet.id])
  return { outletId: outlet.id, tables: tables.get(outlet.id) ?? [] }
}

// The whole menu as a POS device keeps it (decision 0009): every live outlet with its tables, the
// stations, the categories in order and every live item, available or not.
export async function getPosMenu(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<PosMenu> {
  requireMenuRead(access)
  const ask = posHotelInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const outlets = await outletsOf(db, scope)
  const [tables, stations, categories, rows] = await Promise.all([
    tablesOf(
      db,
      scope,
      outlets.map((outlet) => outlet.id),
    ),
    stationsOf(db, scope),
    db
      .select({ id: posCategories.id, name: posCategories.name })
      .from(posCategories)
      .where(and(inHotel(posCategories, scope), isNull(posCategories.archivedAt)))
      .orderBy(asc(posCategories.position), asc(posCategories.createdAt)),
    db
      .select({ item: posItems })
      .from(posItems)
      .innerJoin(posCategories, eq(posCategories.id, posItems.categoryId))
      .where(and(inHotel(posItems, scope), isNull(posItems.archivedAt)))
      .orderBy(asc(posCategories.position), asc(sql`lower(${posItems.name})`), asc(posItems.id)),
  ])
  const items = await itemViews(
    db,
    rows.map((row) => row.item),
  )
  // The bill's includes lines on the tablet (D10). No taxes page permission needed: what a bill says
  // it includes is printed for the guest anyway.
  const taxRules = await rulesInForceFor(db, access, hotel, hotel.businessDate).catch(
    (error: unknown) => {
      if (error instanceof ORPCError && error.status < 500) return null
      throw error
    },
  )
  return {
    hotel: { id: hotel.id, name: hotel.name },
    outlets: outlets.map((row) => {
      const own = tables.get(row.id) ?? []
      const view = outletView(row, own)
      // The guest menu's link only for people who set it up (brick 2b): a waiter's tablet keeps this
      // menu, and New link must revoke what staff could have copied, not just the printed cards.
      const guestMenu = canSetUp(access) ? view.guestMenu : { on: view.guestMenu.on, slug: null }
      return { ...view, guestMenu, tables: own }
    }),
    stations,
    categories,
    items: items.map(({ archived: _, photoUrl: __, ...item }) => item),
    taxRules,
    taxRulesDate: hotel.businessDate,
  }
}
