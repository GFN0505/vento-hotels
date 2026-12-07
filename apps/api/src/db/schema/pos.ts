// Outlets, tables and menus (Stage 3 brick 1, spec: docs/specs/stage-3-outlets-and-menus.md). All of
// it is a hotel's master data (non-negotiable 10): archived, never deleted. Rows that point at one
// another use composite keys with the hotel, so an item can't be priced at another hotel's outlet or
// sent to another hotel's station, whatever the caller sends. Prices are all-in unless the outlet
// says otherwise (plan ⚑ 1).
import { sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { properties } from './tenancy.ts'

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

// Every row's hotel, within its group: the composite key properties already have.
const hotelOf = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

export const posOutlets = pgTable(
  'pos_outlets',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    name: text().notNull(),
    kind: text().notNull(),
    // HH:MM at the hotel; a bill still open after it is an exception (brick 8).
    closesAt: text().notNull(),
    // On by default (⚑ 1): menu prices include taxes and service charge.
    pricesIncludeTaxes: boolean().notNull().default(true),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_outlets_property_fk', t),
    unique('pos_outlets_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('pos_outlets_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_outlets_name', sql`char_length(${t.name}) between 2 and 40`),
    check('pos_outlets_kind', sql`${t.kind} in ('restaurant', 'bar')`),
    check('pos_outlets_closes_at', sql`${t.closesAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  ],
)

export const posTables = pgTable(
  'pos_tables',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    outletId: uuid().notNull(),
    area: text().notNull(),
    name: text().notNull(),
    seats: integer().notNull(),
    shape: text().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_tables_property_fk', t),
    foreignKey({
      name: 'pos_tables_outlet_fk',
      columns: [t.propertyId, t.outletId],
      foreignColumns: [posOutlets.propertyId, posOutlets.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.outletId),
    uniqueIndex('pos_tables_name_unique')
      .on(t.outletId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_tables_name', sql`char_length(${t.name}) between 1 and 12`),
    check('pos_tables_area', sql`char_length(${t.area}) between 2 and 30`),
    check('pos_tables_seats', sql`${t.seats} between 1 and 30`),
    check('pos_tables_shape', sql`${t.shape} in ('round', 'square', 'rectangle')`),
  ],
)

// Where an item's tickets go (KITCHEN-1, GRILL-1, BAR-2). How it prints or shows is brick 3.
export const posStations = pgTable(
  'pos_stations',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    name: text().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_stations_property_fk', t),
    unique('pos_stations_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('pos_stations_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_stations_name', sql`char_length(${t.name}) between 2 and 20`),
  ],
)

// The outlets a station serves. Replaced as a set when the station is saved (audited there).
export const posStationOutlets = pgTable(
  'pos_station_outlets',
  {
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    stationId: uuid().notNull(),
    outletId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.stationId, t.outletId] }),
    hotelOf('pos_station_outlets_property_fk', t),
    foreignKey({
      name: 'pos_station_outlets_station_fk',
      columns: [t.propertyId, t.stationId],
      foreignColumns: [posStations.propertyId, posStations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'pos_station_outlets_outlet_fk',
      columns: [t.propertyId, t.outletId],
      foreignColumns: [posOutlets.propertyId, posOutlets.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.outletId),
  ],
)

export const posCategories = pgTable(
  'pos_categories',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    name: text().notNull(),
    // Menu order, lowest first; gaps are fine.
    position: integer().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_categories_property_fk', t),
    unique('pos_categories_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('pos_categories_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_categories_name', sql`char_length(${t.name}) between 2 and 30`),
  ],
)

export const posItems = pgTable(
  'pos_items',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    categoryId: uuid().notNull(),
    stationId: uuid().notNull(),
    name: text().notNull(),
    // food, beverage or exempt: its taxes and its department.
    taxCategory: text().notNull(),
    // Off when the kitchen runs out: still on the menu, can't be ordered.
    available: boolean().notNull().default(true),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_items_property_fk', t),
    unique('pos_items_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'pos_items_category_fk',
      columns: [t.propertyId, t.categoryId],
      foreignColumns: [posCategories.propertyId, posCategories.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_items_station_fk',
      columns: [t.propertyId, t.stationId],
      foreignColumns: [posStations.propertyId, posStations.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.categoryId),
    index().on(t.stationId),
    uniqueIndex('pos_items_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_items_name', sql`char_length(${t.name}) between 2 and 40`),
    check('pos_items_tax_category', sql`${t.taxCategory} in ('food', 'beverage', 'exempt')`),
  ],
)

// An item's price at each outlet that sells it (Star lager ₦4,000 at Calabash, ₦3,500 at the Pool
// bar). Replaced as a set when the item is saved; the audit event keeps the before and after.
export const posItemPrices = pgTable(
  'pos_item_prices',
  {
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    itemId: uuid().notNull(),
    outletId: uuid().notNull(),
    price: amount().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.outletId] }),
    hotelOf('pos_item_prices_property_fk', t),
    foreignKey({
      name: 'pos_item_prices_item_fk',
      columns: [t.propertyId, t.itemId],
      foreignColumns: [posItems.propertyId, posItems.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'pos_item_prices_outlet_fk',
      columns: [t.propertyId, t.outletId],
      foreignColumns: [posOutlets.propertyId, posOutlets.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.outletId),
    check('pos_item_prices_price', sql`${t.price} > 0`),
    check('pos_item_prices_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// A modifier group belongs to one item (⚑ 2): pick one (required or not) or pick any.
export const posModifierGroups = pgTable(
  'pos_modifier_groups',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    itemId: uuid().notNull(),
    name: text().notNull(),
    rule: text().notNull(),
    position: integer().notNull(),
    // A group taken off the item is archived, so a later order line can still name it.
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_modifier_groups_property_fk', t),
    unique('pos_modifier_groups_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'pos_modifier_groups_item_fk',
      columns: [t.propertyId, t.itemId],
      foreignColumns: [posItems.propertyId, posItems.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.itemId),
    check('pos_modifier_groups_name', sql`char_length(${t.name}) between 2 and 30`),
    check('pos_modifier_groups_rule', sql`${t.rule} in ('one_required', 'one_optional', 'any')`),
  ],
)

export const posModifierOptions = pgTable(
  'pos_modifier_options',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    groupId: uuid().notNull(),
    name: text().notNull(),
    // ₦0.00 or more, added to the item's price; all-in like the item's.
    price: amount().notNull(),
    currency: currency(),
    position: integer().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_modifier_options_property_fk', t),
    foreignKey({
      name: 'pos_modifier_options_group_fk',
      columns: [t.propertyId, t.groupId],
      foreignColumns: [posModifierGroups.propertyId, posModifierGroups.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.groupId),
    check('pos_modifier_options_name', sql`char_length(${t.name}) between 1 and 30`),
    check('pos_modifier_options_price', sql`${t.price} >= 0`),
    check('pos_modifier_options_currency', sql`${t.currency} = 'NGN'`),
  ],
)
