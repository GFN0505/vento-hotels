// Menu on guests' phones (Stage 3 brick 2b, spec: docs/specs/stage-3-qr-menu.md). The F&B manager
// turns an outlet's guest menu on or off and can replace its link (a printed card that leaked stops
// working); both are audited. Guests read the menu by the link's slug with no session: only what a
// printed menu shows, and the same "not found" whatever the reason it isn't there.
import { randomBytes } from 'node:crypto'
import {
  formatNaira,
  GUEST_MENU_SLUG,
  type GuestMenu,
  type ModifierRule,
  menuPhotoPath,
  type NewGuestMenuLinkInput,
  newGuestMenuLinkInputSchema,
  type Outlet,
  optionPriceWords,
  type SetGuestMenuInput,
  setGuestMenuInputSchema,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import {
  posCategories,
  posItemPrices,
  posItems,
  posModifierGroups,
  posModifierOptions,
  posOutlets,
} from '../db/schema/pos.ts'
import { properties } from '../db/schema/tenancy.ts'
import { holdBookingHotel, type Reader } from '../reservations/context.ts'
import { type Access, loadFeatures } from '../tenancy/access.ts'
import { requireSetup } from './context.ts'
import { auditAt, lockOutlet, outletOut } from './outlets.ts'

type Writer = Pick<Database, 'transaction'>

// 12 random bytes: 16 URL-safe characters, never derived from anything about the outlet.
export const newGuestMenuSlug = () => randomBytes(12).toString('base64url')

// On or off. Turning it on the first time makes the link; off keeps it, so cards already printed
// work again when it's turned back on. The same answer twice changes nothing and records nothing.
export function setGuestMenu(
  db: Writer,
  access: Access,
  input: SetGuestMenuInput,
): Promise<Outlet> {
  requireSetup(access)
  const ask = setGuestMenuInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockOutlet(tx, access, hotel, ask.outletId)
    if (before.guestMenuOn === ask.on) return outletOut(tx, access, hotel, before)
    const slug = before.guestMenuSlug ?? newGuestMenuSlug()
    const [row] = await tx
      .update(posOutlets)
      .set({ guestMenuOn: ask.on, guestMenuSlug: slug })
      .where(eq(posOutlets.id, before.id))
      .returning()
    if (!row) throw new Error('outlet not saved')
    await recordAudit(tx, access, {
      action: 'pos_outlet.guest_menu_changed',
      ...auditAt(hotel, 'pos_outlet'),
      entityId: row.id,
      before: { outlet: before.name, on: before.guestMenuOn, slug: before.guestMenuSlug },
      after: { outlet: row.name, on: row.guestMenuOn, slug: row.guestMenuSlug },
    })
    return outletOut(tx, access, hotel, row)
  })
}

// New link: the old one answers "not found" from now on (after a minute at most, the page's cache).
export function newGuestMenuLink(
  db: Writer,
  access: Access,
  input: NewGuestMenuLinkInput,
): Promise<Outlet> {
  requireSetup(access)
  const ask = newGuestMenuLinkInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const before = await lockOutlet(tx, access, hotel, ask.outletId)
    const [row] = await tx
      .update(posOutlets)
      .set({ guestMenuSlug: newGuestMenuSlug() })
      .where(eq(posOutlets.id, before.id))
      .returning()
    if (!row) throw new Error('outlet not saved')
    await recordAudit(tx, access, {
      action: 'pos_outlet.guest_menu_link_changed',
      ...auditAt(hotel, 'pos_outlet'),
      entityId: row.id,
      before: { outlet: before.name, on: before.guestMenuOn, slug: before.guestMenuSlug },
      after: { outlet: row.name, on: row.guestMenuOn, slug: row.guestMenuSlug },
    })
    return outletOut(tx, access, hotel, row)
  })
}

// The guest's menu, or null when there is none to show: an unknown or replaced link, switched off,
// an archived outlet or hotel, or the group's restaurant_pos switch off. Items 86'd, archived or not
// sold at this outlet are left out, and so are categories with nothing left in them.
export async function readGuestMenu(
  db: Reader,
  slug: string,
  options: { allFeatures?: boolean } = {},
): Promise<GuestMenu | null> {
  if (!GUEST_MENU_SLUG.test(slug)) return null
  const [found] = await db
    .select({ outlet: posOutlets, hotel: properties.name })
    .from(posOutlets)
    .innerJoin(
      properties,
      and(
        eq(properties.organizationId, posOutlets.organizationId),
        eq(properties.id, posOutlets.propertyId),
      ),
    )
    .where(
      and(
        eq(posOutlets.guestMenuSlug, slug),
        eq(posOutlets.guestMenuOn, true),
        isNull(posOutlets.archivedAt),
        isNull(properties.archivedAt),
      ),
    )
    .limit(1)
  if (!found) return null
  const { outlet } = found
  const features = await loadFeatures(db, outlet.organizationId, options.allFeatures ?? false)
  if (!features.includes('restaurant_pos')) return null

  const inHotel = (table: typeof posItems | typeof posCategories) =>
    and(
      eq(table.organizationId, outlet.organizationId),
      eq(table.propertyId, outlet.propertyId),
      isNull(table.archivedAt),
    )
  const rows = await db
    .select({
      id: posItems.id,
      name: posItems.name,
      photo: posItems.photo,
      price: posItemPrices.price,
      category: posCategories.name,
    })
    .from(posItems)
    .innerJoin(posCategories, eq(posCategories.id, posItems.categoryId))
    .innerJoin(
      posItemPrices,
      and(eq(posItemPrices.itemId, posItems.id), eq(posItemPrices.outletId, outlet.id)),
    )
    .where(and(inHotel(posItems), inHotel(posCategories), eq(posItems.available, true)))
    .orderBy(
      asc(posCategories.position),
      asc(posCategories.createdAt),
      asc(sql`lower(${posItems.name})`),
    )
  const groups = await groupsOf(
    db,
    rows.map((row) => row.id),
  )

  const categories: GuestMenu['categories'] = []
  for (const row of rows) {
    let category = categories.at(-1)
    if (category?.name !== row.category) {
      category = { name: row.category, items: [] }
      categories.push(category)
    }
    category.items.push({
      name: row.name,
      price: row.price,
      priceText: formatNaira(row.price),
      groups: groups.get(row.id) ?? [],
      photo: row.photo ? menuPhotoPath(row.photo) : null,
    })
  }
  return {
    hotel: found.hotel,
    outlet: outlet.name,
    kind: outlet.kind as GuestMenu['kind'],
    pricesIncludeTaxes: outlet.pricesIncludeTaxes,
    categories,
  }
}

type GuestGroup = GuestMenu['categories'][number]['items'][number]['groups'][number]

// Each item's live option groups in order, with their live choices; a group left empty is dropped.
async function groupsOf(db: Reader, itemIds: string[]): Promise<Map<string, GuestGroup[]>> {
  const byItem = new Map<string, GuestGroup[]>()
  if (itemIds.length === 0) return byItem
  const rows = await db
    .select({
      itemId: posModifierGroups.itemId,
      groupId: posModifierGroups.id,
      group: posModifierGroups.name,
      rule: posModifierGroups.rule,
      option: posModifierOptions.name,
      price: posModifierOptions.price,
    })
    .from(posModifierGroups)
    .innerJoin(
      posModifierOptions,
      and(
        eq(posModifierOptions.groupId, posModifierGroups.id),
        isNull(posModifierOptions.archivedAt),
      ),
    )
    .where(and(inArray(posModifierGroups.itemId, itemIds), isNull(posModifierGroups.archivedAt)))
    .orderBy(asc(posModifierGroups.position), asc(posModifierOptions.position))
  const seen = new Map<string, GuestGroup>()
  for (const row of rows) {
    let group = seen.get(row.groupId)
    if (!group) {
      group = { name: row.group, rule: row.rule as ModifierRule, options: [] }
      seen.set(row.groupId, group)
      byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), group])
    }
    group.options.push({
      name: row.option,
      price: row.price,
      priceText: optionPriceWords(row.price),
    })
  }
  return byItem
}
