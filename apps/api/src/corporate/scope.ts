// Who sees which corporate accounts and figures (spec: "Property scoping"). Accounts are group-level
// master data; what a reader sees follows the hotel switch:
// - hotels in view: the selected hotel, or every active hotel in the reader's access;
// - companies in view: those owning a hotel in view;
// - an invoice row is visible when its hotel is in view: a stay invoice's, or the hotel an opening
//   balance is owed at (owner, 15 Dec 2026), so each hotel's figures add up to All hotels. An opening
//   balance brought in before then with no hotel (a company with several hotels; migration 0081 gave
//   the rest theirs) is the company's: visible only when every hotel of the company is in view, like
//   a credit, and never at one hotel;
// - a limited member sees the accounts used at their hotels (a rate, an invoice or a booking there)
//   and the accounts not used anywhere yet (a new account), never one used only elsewhere.
// The credit meter is always the group-wide exposure (the limit is), whoever reads it.
import { CITY_LEDGER_READERS, CORPORATE_READERS } from '@vento/shared'
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import { type Access, can, requireFeature, requireListableHotel } from '../tenancy/access.ts'
import { FIGURES_ONLY, noPermission, READ_ONLY } from './errors.ts'

export type GroupHotel = {
  id: string
  name: string
  entityId: string
  entityName: string
  businessDate: string
  timeZone: string
  live: boolean
}

export type View = {
  // The selected hotel, or null for All hotels.
  hotel: GroupHotel | null
  hotels: GroupHotel[]
  // Every active hotel of the group (for company-wide rules such as statements).
  group: GroupHotel[]
  hotelIds: Set<string>
  entityIds: Set<string>
  entityNames: Map<string, string>
}

export function requireCorporateRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!CORPORATE_READERS.some((key) => can(access, key))) throw noPermission(READ_ONLY)
}

export const seesFigures = (access: Access): boolean =>
  CITY_LEDGER_READERS.some((key) => can(access, key))

export function requireFigures(access: Access): void {
  requireCorporateRead(access)
  if (!seesFigures(access)) throw noPermission(FIGURES_ONLY)
}

export const seesHotel = (access: Pick<Access, 'allProperties' | 'propertyIds'>, id: string) =>
  access.allProperties || access.propertyIds.includes(id)

// Every active hotel of the group, with its company.
export async function groupHotels(db: Reader, organizationId: string): Promise<GroupHotel[]> {
  const rows = await db
    .select({
      id: properties.id,
      name: properties.name,
      entityId: properties.entityId,
      entityName: entities.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      liveSince: properties.liveSince,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(and(eq(properties.organizationId, organizationId), isNull(properties.archivedAt)))
    .orderBy(asc(properties.name))
  return rows.map(({ liveSince, ...row }) => ({ ...row, live: liveSince !== null }))
}

// The reader's view. A selected hotel must be one they can list (requireListableHotel's answers:
// another group's or outside access is "We couldn't find that hotel").
export async function viewOf(
  db: Reader,
  access: Access,
  propertyId: string | undefined,
): Promise<View> {
  const group = await groupHotels(db, access.organizationId)
  let hotels = group.filter((hotel) => seesHotel(access, hotel.id))
  let hotel: GroupHotel | null = null
  if (propertyId) {
    await requireListableHotel(db, access, propertyId)
    hotel = group.find((h) => h.id === propertyId) ?? null
    hotels = hotel ? [hotel] : []
  }
  return {
    hotel,
    hotels,
    group,
    hotelIds: new Set(hotels.map((h) => h.id)),
    entityIds: new Set(hotels.map((h) => h.entityId)),
    entityNames: new Map(group.map((h) => [h.entityId, h.entityName])),
  }
}

// The company's active hotels (all of them, whatever the reader's access).
export const hotelsOf = (view: View, entityId: string) =>
  view.group.filter((hotel) => hotel.entityId === entityId)

// Receipts and statements need every active hotel the company owns.
export const worksAtEveryHotelOf = (access: Access, view: View, entityId: string) =>
  hotelsOf(view, entityId).every((hotel) => seesHotel(access, hotel.id))

// The company's as-of date: the latest business date among its hotels.
export function asOfFor(view: View, entityId: string): string {
  const dates = hotelsOf(view, entityId)
    .map((hotel) => hotel.businessDate)
    .sort()
  return view.hotel?.businessDate ?? dates.at(-1) ?? view.group[0]?.businessDate ?? ''
}

// Every active hotel of the company is in view (All hotels, for a reader who works at all of them).
export const wholeCompanyInView = (
  view: Pick<View, 'group' | 'hotelIds' | 'entityIds'>,
  entityId: string,
) =>
  view.entityIds.has(entityId) &&
  view.group
    .filter((hotel) => hotel.entityId === entityId)
    .every((hotel) => view.hotelIds.has(hotel.id))

// The companies wholly in view: where an opening balance with no hotel may count.
const wholeCompaniesInView = (view: Pick<View, 'group' | 'hotelIds' | 'entityIds'>) =>
  [...view.entityIds].filter((entityId) => wholeCompanyInView(view, entityId))

// An opening balance with no hotel is never one hotel's, even a one-hotel company's: with a hotel
// selected it isn't shown, so the list's filter (read.ts atHotel) and the figures agree.
export const invoiceVisible = (
  view: View,
  invoice: { kind: 'stay' | 'opening'; propertyId: string | null; entityId: string },
) =>
  invoice.propertyId !== null
    ? view.hotelIds.has(invoice.propertyId)
    : invoice.kind === 'opening' &&
      view.hotel === null &&
      wholeCompanyInView(view, invoice.entityId)

const idList = (ids: Iterable<string>): SQL => {
  const list = [...ids]
  return list.length
    ? sql`(${sql.join(
        list.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql`(null::uuid)`
}

// Used at the hotels in view: a rate, an invoice there (an opening balance with no hotel: of a
// company wholly in view, as invoiceVisible counts it, so a limited member never sees an account
// whose only use they can't see), or a booking there.
export function usedInView(view: Pick<View, 'group' | 'hotelIds' | 'entityIds'>): SQL {
  const hotels = idList(view.hotelIds)
  const companies = idList(wholeCompaniesInView(view))
  return sql`(
    exists (select 1 from corporate_account_plans p where p.account_id = ${corporateAccounts.id} and p.property_id in ${hotels})
    or exists (select 1 from city_ledger_invoices i where i.account_id = ${corporateAccounts.id}
      and (i.property_id in ${hotels} or (i.property_id is null and i.kind = 'opening' and i.entity_id in ${companies})))
    or exists (select 1 from reservations r where r.corporate_account_id = ${corporateAccounts.id} and r.property_id in ${hotels})
  )`
}

const usedAnywhere = sql`(
  exists (select 1 from corporate_account_plans p where p.account_id = ${corporateAccounts.id})
  or exists (select 1 from city_ledger_invoices i where i.account_id = ${corporateAccounts.id})
  or exists (select 1 from reservations r where r.corporate_account_id = ${corporateAccounts.id})
)`

// The accounts a reader may see with All hotels (or reading one account).
export function visibleAccounts(access: Access, view: View): SQL | undefined {
  if (access.allProperties) return undefined
  return sql`(${usedInView(view)} or not ${usedAnywhere})`
}

// The accounts a reader may see across their whole access, whatever the hotel switch (search for
// New reservation): those used at their hotels, and those not used anywhere yet.
export function visibleToReader(access: Access, view: View): SQL | undefined {
  return visibleAccounts(access, { ...view, ...allOf(view, access) })
}

// One account, if the reader may see it; anything else is "not found".
export async function visibleAccountIds(
  db: Reader,
  access: Access,
  view: View,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await db
    .select({ id: corporateAccounts.id })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, access.organizationId),
        inArray(corporateAccounts.id, [...ids]),
        visibleAccounts(access, { ...view, ...allOf(view, access) }),
      ),
    )
  return new Set(rows.map((row) => row.id))
}

// Visibility of an account doesn't narrow with the hotel switch: it is the reader's whole access.
function allOf(view: View, access: Access): Pick<View, 'hotelIds' | 'entityIds'> {
  const mine = view.group.filter((hotel) => seesHotel(access, hotel.id))
  return {
    hotelIds: new Set(mine.map((h) => h.id)),
    entityIds: new Set(mine.map((h) => h.entityId)),
  }
}
