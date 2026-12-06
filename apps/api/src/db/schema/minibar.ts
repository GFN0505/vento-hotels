// Minibar (Stage 2 brick 10, spec: docs/specs/stage-2-minibar.md). A price list per hotel, all-in
// (decision 0032), archived never deleted; what an attendant posts goes on the folio as Stage 1
// postings. A posting whose folio was already closed becomes a late charge for the desk to resolve
// (collected at the desk or written off, with a note); nothing is posted to a closed folio.
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { folios } from './folios.ts'
import { stays } from './reservations.ts'
import { rooms } from './rooms.ts'
import { devices, properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const minibarItems = pgTable(
  'minibar_items',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    name: text().notNull(),
    // Includes taxes and service charge, always (decision 0032).
    price: amount().notNull(),
    currency: currency(),
    // beverage or food: the item's own tax category on its postings.
    taxCategory: text().notNull(),
    active: boolean().notNull().default(true),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'minibar_items_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId),
    // One live item of a name per hotel (an archived one may share it).
    uniqueIndex('minibar_items_name_unique')
      .on(t.propertyId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check('minibar_items_name', sql`char_length(${t.name}) between 2 and 40`),
    check('minibar_items_price', sql`${t.price} > 0`),
    check('minibar_items_currency', sql`${t.currency} = 'NGN'`),
    check('minibar_items_category', sql`${t.taxCategory} in ('beverage', 'food')`),
  ],
)

// What was used, as priced when the server received it.
export type LateChargeLine = {
  itemId: string
  name: string
  qty: number
  unitPrice: string
  amount: string
  taxCategory: string
}

export const lateChargeStatusEnum = pgEnum('late_charge_status', [
  'open',
  'collected',
  'written_off',
])

export const lateCharges = pgTable(
  'late_charges',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    // Only the minibar makes them today.
    source: text().notNull().default('minibar'),
    stayId: uuid().notNull(),
    // The closed folio it would have gone on.
    folioId: uuid(),
    roomId: uuid().notNull(),
    // Snapshots for the desk's line: "Room 403 · Minibar ₦4,500.00 · Blessing Udo · 13:52".
    roomNumber: text().notNull(),
    reservationNumber: text().notNull(),
    guestName: text().notNull(),
    lines: jsonb().$type<LateChargeLine[]>().notNull(),
    total: amount().notNull(),
    currency: currency(),
    // By the phone's clock (kept within a week), and the hotel's business date when it arrived.
    occurredAt: timestamptz().notNull(),
    businessDate: calendarDate().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    idempotencyKey: uuid().notNull(),
    status: lateChargeStatusEnum().notNull().default('open'),
    resolvedAt: timestamptz(),
    resolvedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    resolvedByName: text(),
    resolutionNote: text(),
    // Collected at the desk: the receipt, POS RRN or folio number where the money is.
    resolutionReference: text(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'late_charges_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'late_charges_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'late_charges_folio_fk',
      columns: [t.propertyId, t.folioId],
      foreignColumns: [folios.propertyId, folios.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'late_charges_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    unique('late_charges_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.stayId),
    check('late_charges_source', sql`${t.source} = 'minibar'`),
    check(
      'late_charges_reference',
      sql`${t.status} <> 'collected' or coalesce(char_length(${t.resolutionReference}), 0) between 3 and 60`,
    ),
    check('late_charges_total', sql`${t.total} > 0`),
    check('late_charges_currency', sql`${t.currency} = 'NGN'`),
    check(
      'late_charges_resolved',
      sql`(${t.status} = 'open') = (${t.resolvedAt} is null and ${t.resolvedByMemberId} is null and ${t.resolutionNote} is null)`,
    ),
  ],
)
