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
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, currency, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { rooms } from './rooms.ts'
import { devices, properties } from './tenancy.ts'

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
    // Menu on guests' phones (brick 2b): off until the F&B manager turns it on. The slug is the
    // page's unguessable address (12 random bytes, base64url), made the first time it's turned on
    // and replaced by New link; it is never the outlet's id.
    guestMenuOn: boolean().notNull().default(false),
    guestMenuSlug: text(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_outlets_property_fk', t),
    uniqueIndex('pos_outlets_guest_menu_slug_unique').on(t.guestMenuSlug),
    check(
      'pos_outlets_guest_menu',
      sql`${t.guestMenuSlug} is null or ${t.guestMenuSlug} ~ '^[A-Za-z0-9_-]{16}$'`,
    ),
    check('pos_outlets_guest_menu_on', sql`not ${t.guestMenuOn} or ${t.guestMenuSlug} is not null`),
    unique('pos_outlets_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId),
    uniqueIndex('pos_outlets_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('pos_outlets_name', sql`char_length(${t.name}) between 2 and 40`),
    check('pos_outlets_kind', sql`${t.kind} in ('restaurant', 'bar', 'room_service')`),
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
    // A check's table must be one of its outlet's (brick 2).
    unique('pos_tables_outlet_id_id_unique').on(t.outletId, t.id),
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
    // Its photo on the guests' menu (brick 2c): a pos_item_photos name, or none.
    photo: text(),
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

// Menu photos as stored (brick 2c, spec: docs/specs/stage-3-menu-photos.md), as the booking site keeps
// its photos: a random public name, never an id, and the object's key. Old files stay when a photo
// is replaced, so a guest's page loaded a minute ago still shows what it loaded.
export const posItemPhotos = pgTable(
  'pos_item_photos',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // The public name in /api/guest-menu/photos/<name>: 16 random characters and the extension.
    name: text().notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_item_photos_property_fk', t),
    uniqueIndex('pos_item_photos_name_unique').on(t.name),
    index().on(t.organizationId, t.propertyId),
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
    unique('pos_modifier_options_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId),
    index().on(t.groupId),
    check('pos_modifier_options_name', sql`char_length(${t.name}) between 1 and 30`),
    check('pos_modifier_options_price', sql`${t.price} >= 0`),
    check('pos_modifier_options_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// Take orders and send (Stage 3 brick 2, spec: docs/specs/stage-3-take-orders.md) -----------------

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

// Each hotel's next check and ticket numbers, taken under the row's lock.
export const posCounters = pgTable(
  'pos_counters',
  {
    propertyId: uuid().primaryKey(),
    organizationId: organizationId(),
    nextCheck: integer().notNull().default(1),
    nextTicket: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [hotelOf('pos_counters_property_fk', t), index().on(t.organizationId)],
)

// A table's check, opened on a tablet with the id the tablet made (UUID v7), so it exists there
// before the server has seen it. It stays with the person who opened it. Statuses after `open`
// (billed, paid, posted to a room) come with bricks 5 and 6. A room-service order (brick 6b,
// stage-3-room-service.md) has a room and the stay in it instead of a table: exactly one of the two.
export const posChecks = pgTable(
  'pos_checks',
  {
    id: uuid().primaryKey(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    outletId: uuid().notNull(),
    tableId: uuid(),
    // Room service (brick 6b): the room the guest called from, the stay in it when the order was
    // taken, and the room number and display name as they were then (no contact or ID data). The
    // stay has no foreign key, like posted_stay_id: importing stays here would make a cycle of schema
    // modules; the server checks the stay is in that room at this hotel.
    roomId: uuid(),
    roomStayId: uuid(),
    roomNumber: text(),
    roomGuestName: text(),
    // Per hotel, from pos_counters.
    number: integer().notNull(),
    covers: integer().notNull(),
    status: text().notNull().default('open'),
    serverMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    serverName: text().notNull(),
    // The hotel's business date when the server saw it (an offline check synced after night audit
    // gets the current one, as folio postings do).
    businessDate: date({ mode: 'string' }).notNull(),
    // When the tablet opened it (clamped to the server's clock if the tablet's is off).
    openedAt: timestamptz().notNull(),
    openedByDeviceId: uuid().references((): AnyPgColumn => devices.id, { onDelete: 'restrict' }),
    // Brick 5: open → billed (the bill is printed; copies counts every print) → paid, or merged into
    // another check. A split's new checks remember the check they came from.
    billedAt: timestamptz(),
    billCopies: integer().notNull().default(0),
    // What the total includes, worked out when the bill is printed and cleared if the check changes.
    taxes: jsonb().$type<{
      net: string
      // taxId since Stage 5 brick 2 (the ledger's account lookup); older bills carry the name only.
      lines: {
        taxId?: string | undefined
        name: string
        ratePercent?: string | undefined
        amount: string
      }[]
      rounding: string
    }>(),
    paidAt: timestamptz(),
    // Brick 6: billed → posted_to_room, on the stay's folio. What the bill was charged to.
    postedAt: timestamptz(),
    postedStayId: uuid(),
    postedFolioId: uuid(),
    postedRoomNumber: text(),
    postedGuestName: text(),
    splitFromId: uuid(),
    mergedIntoId: uuid(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_checks_property_fk', t),
    unique('pos_checks_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'pos_checks_outlet_fk',
      columns: [t.propertyId, t.outletId],
      foreignColumns: [posOutlets.propertyId, posOutlets.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_checks_table_fk',
      columns: [t.outletId, t.tableId],
      foreignColumns: [posTables.outletId, posTables.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_checks_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    unique('pos_checks_number_unique').on(t.propertyId, t.number),
    index().on(t.organizationId, t.propertyId),
    index('pos_checks_open_idx').on(t.outletId, t.status),
    index().on(t.tableId),
    index().on(t.roomId),
    index().on(t.roomStayId),
    index().on(t.serverMemberId),
    index().on(t.openedByDeviceId),
    // 0 only for a split's check of shared items, whose guests are counted on another (D56).
    check('pos_checks_covers', sql`${t.covers} between 0 and 20`),
    // A table or a room, never both or neither; a room comes with its stay, number and guest.
    check(
      'pos_checks_place',
      sql`(${t.tableId} is null) <> (${t.roomId} is null)
        and (${t.roomId} is null) = (${t.roomStayId} is null)
        and (${t.roomId} is null) = (${t.roomNumber} is null)
        and (${t.roomId} is null) = (${t.roomGuestName} is null)`,
    ),
    check(
      'pos_checks_status',
      sql`${t.status} in ('open', 'billed', 'paid', 'merged', 'posted_to_room')`,
    ),
  ],
)

// One ticket per station per Send: the kitchen display and printing read it in brick 3.
export const posTickets = pgTable(
  'pos_tickets',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    checkId: uuid().notNull(),
    stationId: uuid().notNull(),
    // Per hotel, from pos_counters.
    number: integer().notNull(),
    // The Send command's key: a resend finds its tickets.
    sendKey: uuid().notNull(),
    sentAt: timestamptz().notNull(),
    sentByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    sentByName: text().notNull(),
    deviceId: uuid().references((): AnyPgColumn => devices.id, { onDelete: 'restrict' }),
    // Kitchen display (Stage 3 brick 3): first printed (by a display or the sending tablet), whether
    // that was the tablet offline ("Printed offline" on the display), and Bump by which display.
    printedAt: timestamptz(),
    printedOffline: boolean().notNull().default(false),
    bumpedAt: timestamptz(),
    bumpedByDeviceId: uuid().references((): AnyPgColumn => devices.id, { onDelete: 'restrict' }),
    // Brick 4: a VOID ticket lists lines voided after they were sent (its sendKey is the void's key).
    kind: text().notNull().default('order'),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_tickets_property_fk', t),
    check('pos_tickets_kind', sql`${t.kind} in ('order', 'void')`),
    unique('pos_tickets_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'pos_tickets_check_fk',
      columns: [t.propertyId, t.checkId],
      foreignColumns: [posChecks.propertyId, posChecks.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_tickets_station_fk',
      columns: [t.propertyId, t.stationId],
      foreignColumns: [posStations.propertyId, posStations.id],
    }).onDelete('restrict'),
    unique('pos_tickets_number_unique').on(t.propertyId, t.number),
    unique('pos_tickets_send_unique').on(t.checkId, t.sendKey, t.stationId),
    unique('pos_tickets_check_id_id_unique').on(t.checkId, t.id),
    index().on(t.organizationId, t.propertyId),
    index().on(t.checkId),
    index().on(t.stationId),
    index().on(t.sentByMemberId),
    index().on(t.deviceId),
    index().on(t.bumpedByDeviceId),
    // A display's board: a station's tickets not bumped yet, oldest first.
    index('pos_tickets_open_by_station')
      .on(t.propertyId, t.stationId, t.sentAt)
      .where(sql`${t.bumpedAt} is null`),
  ],
)

// The stations a kitchen display shows (Stage 3 brick 3, plan ⚑ 3), set when it's registered.
export const kitchenDisplayStations = pgTable(
  'kitchen_display_stations',
  {
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    deviceId: uuid()
      .notNull()
      .references((): AnyPgColumn => devices.id, { onDelete: 'cascade' }),
    stationId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.stationId] }),
    hotelOf('kitchen_display_stations_property_fk', t),
    foreignKey({
      name: 'kitchen_display_stations_station_fk',
      columns: [t.propertyId, t.stationId],
      foreignColumns: [posStations.propertyId, posStations.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.stationId),
  ],
)

// A line on a check, with the id the tablet made. Priced by the server from the menu when it was
// added (the item at the check's outlet plus its options); the name and station are kept as they
// were, so a later menu change never rewrites an order. new → sent, or new → voided with a reason.
export const posCheckLines = pgTable(
  'pos_check_lines',
  {
    id: uuid().primaryKey(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    checkId: uuid().notNull(),
    // null: shared by the table.
    seat: integer(),
    itemId: uuid().notNull(),
    name: text().notNull(),
    stationId: uuid().notNull(),
    quantity: integer().notNull(),
    unitPrice: amount().notNull(),
    lineTotal: amount().notNull(),
    currency: currency(),
    note: text(),
    status: text().notNull().default('new'),
    addedByMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    addedByName: text().notNull(),
    addedAt: timestamptz().notNull(),
    deviceId: uuid().references((): AnyPgColumn => devices.id, { onDelete: 'restrict' }),
    sentAt: timestamptz(),
    ticketId: uuid(),
    voidReason: text(),
    voidNote: text(),
    voidedAt: timestamptz(),
    voidedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    // Brick 4: a void after send names who approved it (null: on their own permission) and the
    // VOID ticket it went to the kitchen on.
    voidApproverMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    voidTicketId: uuid(),
    // The outbox key of the void after send or the comp that changed the line: only that command's
    // resend finds it done; any other is refused.
    voidKey: uuid(),
    compKey: uuid(),
    // Brick 4 (plan ⚑ 6): a comp makes the line ₦0.00; its menu price is kept as the comp's value.
    compedAt: timestamptz(),
    compReason: text(),
    compNote: text(),
    compValue: amount(),
    compedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    compedByName: text(),
    compApproverMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_check_lines_property_fk', t),
    unique('pos_check_lines_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'pos_check_lines_check_fk',
      columns: [t.propertyId, t.checkId],
      foreignColumns: [posChecks.propertyId, posChecks.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_check_lines_item_fk',
      columns: [t.propertyId, t.itemId],
      foreignColumns: [posItems.propertyId, posItems.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_check_lines_station_fk',
      columns: [t.propertyId, t.stationId],
      foreignColumns: [posStations.propertyId, posStations.id],
    }).onDelete('restrict'),
    // A line's ticket is one of its own check's.
    // (a split or merge moves a sent line to another check, so it points at its hotel's ticket)
    foreignKey({
      name: 'pos_check_lines_ticket_fk',
      columns: [t.propertyId, t.ticketId],
      foreignColumns: [posTickets.propertyId, posTickets.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.checkId),
    index().on(t.itemId),
    index().on(t.stationId),
    index().on(t.ticketId),
    foreignKey({
      name: 'pos_check_lines_void_ticket_fk',
      columns: [t.propertyId, t.voidTicketId],
      foreignColumns: [posTickets.propertyId, posTickets.id],
    }).onDelete('restrict'),
    index().on(t.voidTicketId),
    index().on(t.addedByMemberId),
    index().on(t.voidedByMemberId),
    index().on(t.voidApproverMemberId),
    index().on(t.compedByMemberId),
    index().on(t.compApproverMemberId),
    index().on(t.deviceId),
    check('pos_check_lines_seat', sql`${t.seat} is null or ${t.seat} between 1 and 20`),
    check('pos_check_lines_quantity', sql`${t.quantity} between 1 and 50`),
    check('pos_check_lines_note', sql`${t.note} is null or char_length(${t.note}) <= 60`),
    check('pos_check_lines_status', sql`${t.status} in ('new', 'sent', 'voided')`),
    check('pos_check_lines_currency', sql`${t.currency} = 'NGN'`),
    check(
      'pos_check_lines_prices',
      sql`${t.unitPrice} > 0 and (${t.lineTotal} > 0 or ${t.compedAt} is not null)`,
    ),
    // A sent line keeps its ticket when it is voided after send.
    check(
      'pos_check_lines_sent',
      sql`(${t.ticketId} is null) = (${t.sentAt} is null) and (${t.status} <> 'sent' or ${t.ticketId} is not null) and (${t.status} <> 'new' or ${t.ticketId} is null)`,
    ),
    check(
      'pos_check_lines_void_ticket',
      sql`${t.voidTicketId} is null or (${t.status} = 'voided' and ${t.ticketId} is not null)`,
    ),
    check(
      'pos_check_lines_comped',
      sql`(${t.compedAt} is null) = (${t.compReason} is null) and (${t.compedAt} is null) = (${t.compValue} is null) and (${t.compedAt} is null or ${t.lineTotal} = 0)`,
    ),
    check(
      'pos_check_lines_voided',
      sql`(${t.status} = 'voided') = (${t.voidReason} is not null and ${t.voidedAt} is not null)`,
    ),
  ],
)

// The options chosen on a line, with their names and prices as they were.
export const posCheckLineModifiers = pgTable(
  'pos_check_line_modifiers',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    lineId: uuid().notNull(),
    optionId: uuid().notNull(),
    groupName: text().notNull(),
    name: text().notNull(),
    price: amount().notNull(),
    currency: currency(),
    position: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    hotelOf('pos_check_line_modifiers_property_fk', t),
    foreignKey({
      name: 'pos_check_line_modifiers_line_fk',
      columns: [t.propertyId, t.lineId],
      foreignColumns: [posCheckLines.propertyId, posCheckLines.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'pos_check_line_modifiers_option_fk',
      columns: [t.propertyId, t.optionId],
      foreignColumns: [posModifierOptions.propertyId, posModifierOptions.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    index().on(t.lineId),
    index().on(t.optionId),
    check('pos_check_line_modifiers_price', sql`${t.price} >= 0`),
    check('pos_check_line_modifiers_currency', sql`${t.currency} = 'NGN'`),
  ],
)

// Every Send's key, recorded whether or not it found new lines, so a replay of the same key is
// always a no-op (a Send that ran before its lines synced never sends them later).
export const posCheckSends = pgTable(
  'pos_check_sends',
  {
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    checkId: uuid().notNull(),
    sendKey: uuid().notNull(),
    // How many lines it sent (0 for a Send with nothing new).
    lines: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.checkId, t.sendKey] }),
    hotelOf('pos_check_sends_property_fk', t),
    foreignKey({
      name: 'pos_check_sends_check_fk',
      columns: [t.propertyId, t.checkId],
      foreignColumns: [posChecks.propertyId, posChecks.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
  ],
)

// Every bill, split and merge command's key, so a replay of it is a no-op (the bill's copy count
// and a split's new checks are never made twice).
export const posCheckCommands = pgTable(
  'pos_check_commands',
  {
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    checkId: uuid().notNull(),
    commandKey: uuid().notNull(),
    kind: text().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.checkId, t.commandKey] }),
    hotelOf('pos_check_commands_property_fk', t),
    foreignKey({
      name: 'pos_check_commands_check_fk',
      columns: [t.propertyId, t.checkId],
      foreignColumns: [posChecks.propertyId, posChecks.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    check('pos_check_commands_kind', sql`${t.kind} in ('bill', 'split', 'merge', 'post')`),
  ],
)
