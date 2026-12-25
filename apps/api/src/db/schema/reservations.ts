// Availability, guests and reservations (spec: docs/specs/stage-1-availability-and-reservations.md).
// `room_type_inventory` holds one row per room type per night with the rooms booked; it is changed
// only under SELECT … FOR UPDATE in the order room type, then date (reservations/locks.ts). Rooms in
// a type are never stored here: they are counted live from active rooms after the lock, so
// availability can't drift from the physical hotel.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, archivedAt, calendarDate, currency, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { corporateAccounts, stayRoutingEnum } from './corporate.ts'
import { ratePlans } from './rates.ts'
import { rooms, roomTypes } from './rooms.ts'
import { devices, properties } from './tenancy.ts'
import { commissionPercent, travelAgents } from './travel-agents.ts'

export const reservationStatusEnum = pgEnum('reservation_status', [
  'tentative',
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
])
export const stayStatusEnum = pgEnum('stay_status', [
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
])
export const reservationSourceEnum = pgEnum('reservation_source', [
  'direct',
  'walk_in',
  'phone',
  'email',
  'whatsapp',
  // Stage 4 brick 7: booked from an Instagram chat.
  'instagram',
  'booking_engine',
  'ota',
  'corporate',
  'travel_agent',
  // Brick 17: brought from the old system by a data import.
  'imported',
])
// `company`: a corporate account with credit guarantees it, so no deposit is asked (brick 12).
export const reservationGuaranteeEnum = pgEnum('reservation_guarantee', [
  'none',
  'deposit',
  'company',
])
export const discountReasonEnum = pgEnum('discount_reason', [
  'repeat_guest',
  'corporate_rate_match',
  'long_stay',
  'service_recovery',
  'other',
  'upgrade',
])
export const nightPriceFromEnum = pgEnum('night_price_from', ['date_price', 'standard_price'])
// Why a reservation was cancelled (null for a no-show). Brick 6.
export const reservationEndReasonEnum = pgEnum('reservation_end_reason', [
  'guest_request',
  'company_request',
  'deposit_not_paid',
  'duplicate',
  'other',
])
export const reservationChangeKindEnum = pgEnum('reservation_change_kind', [
  'modify',
  'cancel',
  'no_show',
  'waive',
  // Assign, move or unassign a room within the stay's type (brick 7).
  'room',
  // Names added to a group's rooms (brick 14).
  'name',
  // Check in, its Undo and a GM's reversal (brick 8).
  'check_in',
  'check_in_undo',
  'check_in_reverse',
  // Check-out and a GM's reversal (brick 10).
  'check_out',
  'check_out_reverse',
])
export const penaltyKindEnum = pgEnum('penalty_kind', [
  'late_cancellation',
  'late_change',
  'no_show',
])
// `charged` from brick 10, when the penalty is posted to the folio.
export const penaltyStatusEnum = pgEnum('penalty_status', ['to_charge', 'waived', 'charged'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const propertyId = () => uuid().notNull()
const inProperty = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const roomTypeInventory = pgTable(
  'room_type_inventory',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    roomTypeId: uuid().notNull(),
    date: calendarDate().notNull(),
    booked: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    inProperty('room_type_inventory_property_fk', t),
    foreignKey({
      name: 'room_type_inventory_room_type_fk',
      columns: [t.propertyId, t.roomTypeId],
      foreignColumns: [roomTypes.propertyId, roomTypes.id],
    }).onDelete('restrict'),
    unique('room_type_inventory_type_date_unique').on(t.roomTypeId, t.date),
    index().on(t.organizationId, t.propertyId, t.date),
    check('room_type_inventory_booked', sql`${t.booked} >= 0`),
  ],
)

// Group-wide (no property): one profile across the group's hotels.
export const guests = pgTable(
  'guests',
  {
    id: id(),
    organizationId: organizationId(),
    title: text(),
    firstName: text().notNull(),
    lastName: text().notNull(),
    // E.164.
    phone: text(),
    email: text(),
    // ISO 3166-1 alpha-2.
    // Null: not given. Bookings made online or on an OTA don't ask; check-in does (B6).
    nationality: char({ length: 2 }),
    // Stage 2 brick 3: a VIP's stayover is made up first. A switch on the profile since Stage 4
    // brick 9.
    vip: boolean().notNull().default(false),
    // Stage 4 brick 9 (guest profiles): a warning with its reason at booking and check-in, and a
    // block at hotels that turned it on. The history of setting and lifting it is in
    // guest_blacklist_events.
    blacklisted: boolean().notNull().default(false),
    blacklistReason: text(),
    blacklistedAt: timestamptz(),
    // Short tags ("High floor"), 1–40 characters, up to 20.
    preferences: text().array().notNull().default(sql`'{}'::text[]`),
    // Merged into another profile (archived with it): a link to this one opens the kept profile.
    mergedIntoId: uuid(),
    // Stage 4 brick 3: the guest asked for no review requests (STOP, or the email's link). Service
    // messages (confirmation, pre-arrival) still go.
    reviewRequestsOptedOutAt: timestamptz(),
    // For search: the names in one lower-case string (trigram index). Not the phone or email
    // (privacy gaps): a phone matches on its whole number or last 7+ digits (phoneSearchKey), an
    // email only as the whole address (emailSearchKey, the lower(email) index below).
    search: text().notNull().generatedAlwaysAs(sql`lower(first_name || ' ' || last_name)`),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.organizationId, t.phone),
    index('guests_organization_id_lower_email_index').on(t.organizationId, sql`lower(${t.email})`),
    index('guests_search_trgm_index').using('gin', sql`${t.search} gin_trgm_ops`),
    unique('guests_organization_id_id_unique').on(t.organizationId, t.id),
    check('guests_contact', sql`${t.phone} is not null or ${t.email} is not null`),
    foreignKey({
      name: 'guests_merged_into_fk',
      columns: [t.organizationId, t.mergedIntoId],
      foreignColumns: [t.organizationId, t.id],
    }).onDelete('restrict'),
    index().on(t.mergedIntoId).where(sql`${t.mergedIntoId} is not null`),
    index('guests_blacklisted_index').on(t.organizationId).where(sql`${t.blacklisted}`),
    check(
      'guests_blacklist',
      sql`(${t.blacklisted}) = (${t.blacklistReason} is not null) and (${t.blacklisted}) = (${t.blacklistedAt} is not null)`,
    ),
    check('guests_merged_archived', sql`${t.mergedIntoId} is null or ${t.archivedAt} is not null`),
    check('guests_merged_not_self', sql`${t.mergedIntoId} is null or ${t.mergedIntoId} <> ${t.id}`),
    check('guests_preferences', sql`cardinality(${t.preferences}) <= 20`),
    check('guests_phone_e164', sql`${t.phone} is null or ${t.phone} ~ '^\\+[1-9][0-9]{7,14}$'`),
    check(
      'guests_names',
      sql`char_length(${t.firstName}) between 1 and 60 and char_length(${t.lastName}) between 1 and 60`,
    ),
  ],
)

export const reservations = pgTable(
  'reservations',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    number: text().notNull(),
    status: reservationStatusEnum().notNull(),
    source: reservationSourceEnum().notNull(),
    guestId: uuid().notNull(),
    guarantee: reservationGuaranteeEnum().notNull(),
    // The corporate account it was booked for (brick 12).
    corporateAccountId: uuid(),
    // Stage 4 brick 10: the travel agent it was booked for (never with an account), the agency's
    // own reference, and the agent's commission % as it was at booking (for the record only).
    travelAgentId: uuid(),
    agentReference: text(),
    agentCommissionPercent: commissionPercent(),
    depositDue: amount(),
    depositDueAt: timestamptz(),
    // Incl. taxes, for reference: folios are the bill from brick 10.
    quotedTotal: amount().notNull(),
    currency: currency(),
    notes: text(),
    // Null when no person booked it: the booking site (Stage 4 brick 1), "Booking site" by name.
    bookedByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    bookedByName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    bookedAt: timestamptz().notNull().defaultNow(),
    bookedOnBusinessDate: calendarDate().notNull(),
    // First arrival and last departure of its stays.
    arrival: calendarDate().notNull(),
    departure: calendarDate().notNull(),
    // Brick 14: a group booking's name, and whether its routed charges go to its master folio
    // (Folio M of its first stay, decision 0038).
    groupName: text(),
    // Brick 17: the old system's booking reference, for an imported reservation (once per hotel).
    sourceReference: text(),
    // Stage 4 brick 5: booked on an OTA through the channel manager: its name ("Booking.com"), its
    // reservation code there (once per hotel and channel), who collects the money, the provider's
    // time of the last revision applied (older ones are ignored), and whether the OTA sold a room
    // the hotel didn't have (cleared when it fits again, is moved or is cancelled).
    channelName: text(),
    channelReference: text(),
    channelPaidBy: text(),
    channelRevisionAt: text(),
    overbooked: boolean().notNull().default(false),
    // Stage 4 brick 9: a site, OTA or chat booking for a blacklisted guest (never refused): under
    // Needs attention while it is confirmed and the guest is still blacklisted.
    blacklistedGuestBooked: boolean().notNull().default(false),
    masterFolio: boolean().notNull().default(false),
    idempotencyKey: uuid().notNull(),
    // A hash of the request, so a reused key with a different booking is refused.
    requestHash: text().notNull(),
    // Cancelled or marked no-show (brick 6): when, by whom, why. Names are snapshots.
    endedAt: timestamptz(),
    endedByMemberId: uuid(),
    endedByName: text(),
    endedOnBusinessDate: calendarDate(),
    endReason: reservationEndReasonEnum(),
    endReasonText: text(),
    endNote: text(),
    ...timestamps,
  },
  (t) => [
    inProperty('reservations_property_fk', t),
    foreignKey({
      name: 'reservations_corporate_account_fk',
      columns: [t.organizationId, t.corporateAccountId],
      foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
    }).onDelete('restrict'),
    index().on(t.corporateAccountId).where(sql`${t.corporateAccountId} is not null`),
    foreignKey({
      name: 'reservations_travel_agent_fk',
      columns: [t.organizationId, t.travelAgentId],
      foreignColumns: [travelAgents.organizationId, travelAgents.id],
    }).onDelete('restrict'),
    // An agent's bookings, newest first.
    index('reservations_travel_agent_index')
      .on(t.organizationId, t.travelAgentId, t.bookedAt)
      .where(sql`${t.travelAgentId} is not null`),
    // One active booking per agent's reference at a hotel, whatever the capitals.
    uniqueIndex('reservations_agent_reference_unique')
      .on(t.propertyId, t.travelAgentId, sql`lower(${t.agentReference})`)
      .where(sql`${t.agentReference} is not null and ${t.status} not in ('cancelled', 'no_show')`),
    check(
      'reservations_one_holder',
      sql`${t.corporateAccountId} is null or ${t.travelAgentId} is null`,
    ),
    check(
      'reservations_agent_fields',
      sql`${t.travelAgentId} is not null or (${t.agentReference} is null and ${t.agentCommissionPercent} is null)`,
    ),
    check(
      'reservations_agent_reference',
      sql`${t.agentReference} is null or char_length(${t.agentReference}) between 1 and 40`,
    ),
    foreignKey({
      name: 'reservations_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    unique('reservations_organization_id_number_unique').on(t.organizationId, t.number),
    unique('reservations_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    unique('reservations_property_id_id_unique').on(t.propertyId, t.id),
    uniqueIndex('reservations_source_reference_unique')
      .on(t.propertyId, t.sourceReference)
      .where(sql`${t.sourceReference} is not null`),
    uniqueIndex('reservations_channel_reference_unique')
      .on(t.propertyId, t.channelName, t.channelReference)
      .where(sql`${t.channelReference} is not null`),
    index('reservations_blacklisted_guest_index')
      .on(t.organizationId, t.propertyId)
      .where(sql`${t.blacklistedGuestBooked}`),
    index('reservations_organization_id_guest_id_arrival_index').on(
      t.organizationId,
      t.guestId,
      t.arrival,
    ),
    index('reservations_overbooked_index')
      .on(t.organizationId, t.propertyId)
      .where(sql`${t.overbooked}`),
    check(
      'reservations_channel',
      sql`(${t.channelReference} is null) = (${t.channelName} is null) and (${t.channelPaidBy} is null or ${t.channelPaidBy} in ('ota', 'hotel'))`,
    ),
    index().on(t.organizationId, t.propertyId, t.arrival),
    index().on(t.organizationId, t.propertyId, t.bookedOnBusinessDate),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.guestId),
    index('reservations_number_trgm_index').using('gin', sql`${t.number} gin_trgm_ops`),
    check('reservations_dates', sql`${t.departure} > ${t.arrival}`),
    check(
      'reservations_deposit_complete',
      sql`(${t.depositDue} is null) = (${t.depositDueAt} is null)`,
    ),
    check('reservations_notes_length', sql`${t.notes} is null or char_length(${t.notes}) <= 500`),
    check(
      'reservations_ended',
      sql`(${t.status} in ('cancelled', 'no_show')) = (${t.endedAt} is not null)`,
    ),
    check(
      'reservations_group_name',
      sql`${t.groupName} is null or char_length(${t.groupName}) between 2 and 60`,
    ),
    check('reservations_master_folio', sql`not ${t.masterFolio} or ${t.groupName} is not null`),
    check(
      'reservations_end_text_length',
      sql`(${t.endReasonText} is null or char_length(${t.endReasonText}) <= 200) and (${t.endNote} is null or char_length(${t.endNote}) <= 500)`,
    ),
  ],
)

export const stays = pgTable(
  'stays',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    reservationId: uuid().notNull(),
    guestId: uuid().notNull(),
    // Brick 14: a group room booked before its guest is known. `guestId` is then the group's
    // contact, never shown as the room's guest ("Name to come"); it can't be checked in.
    nameToCome: boolean().notNull().default(false),
    roomTypeId: uuid().notNull(),
    ratePlanId: uuid().notNull(),
    ratePlanVersion: integer().notNull(),
    arrival: calendarDate().notNull(),
    departure: calendarDate().notNull(),
    adults: smallint().notNull(),
    children: smallint().notNull().default(0),
    // The assigned room (brick 7), or null: unassigned. A room holds at most one confirmed or
    // checked-in stay a night (exclusion constraint, migration 0019, from `roomFrom` since 0020).
    roomId: uuid(),
    // The first night in `roomId` (decision 0030): null means from arrival; an in-house move sets
    // it to the business date and keeps the nights before as a stay_room_segments row.
    roomFrom: calendarDate(),
    // Checked in (brick 8): when, by whom, on which device and business date. Cleared by Undo or
    // a reversal (the audit events keep them).
    checkedInAt: timestamptz(),
    checkedInByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    checkedInByName: text(),
    checkedInDeviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    checkedInBusinessDate: calendarDate(),
    // When the registration card was first printed (null: "Print card" on the In house row).
    cardPrintedAt: timestamptz(),
    // Checked in with Finish details later (paper-first): set at check-in, cleared when the
    // registration is finished. Who and when are in the audit events.
    registrationUnfinishedAt: timestamptz(),
    status: stayStatusEnum().notNull(),
    quoteHash: text().notNull(),
    // The plan's terms as sold (name, code, meal plan and allocation, cancellation, deposit rule,
    // inclusive or exclusive) plus the penalty amount. Rate and plan changes never alter it.
    terms: jsonb().notNull(),
    cancellationDeadline: timestamptz(),
    quotedTotal: amount().notNull(),
    currency: currency(),
    discountPercent: numeric({ precision: 7, scale: 4, mode: 'string' }),
    // A typed rate per night, when the discount was given as a rate.
    discountRate: amount(),
    // A typed amount off the whole stay (in the stay's currency), when the discount was given as
    // one; discountPercent is then that amount over the stay's plan total.
    discountAmount: amount(),
    discountReason: discountReasonEnum(),
    discountReasonText: text(),
    discountNote: text(),
    discountByMemberId: uuid().references(() => members.id, { onDelete: 'restrict' }),
    discountByName: text(),
    // { kind, date, reason }: a restriction the desk booked through.
    restrictionOverride: jsonb(),
    // Brick 10: the check-out (cleared by a reversal; the audit events keep it). A walk-in checked
    // in with Pay later keeps its reason.
    // Brick 12: what Folio B pays (none, room nights with their meal allocation, or everything) and
    // the corporate account the stay is billed to; set from the account's Pays for at booking.
    routing: stayRoutingEnum().notNull().default('none'),
    billToAccountId: uuid(),
    checkedOutAt: timestamptz(),
    checkedOutByMemberId: uuid(),
    checkedOutByName: text(),
    checkedOutDeviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    checkedOutBusinessDate: calendarDate(),
    payLaterReason: text(),
    // Brick 13b: the cover at check-in or the last change that raised the total (CoverSnapshot in
    // @vento/shared), for the lists: Pay later, or Not covered when a fallback let it through.
    cover: jsonb(),
    // Stage 3 brick 6: the desk's one switch per stay. Off blocks "post to room" at the restaurant
    // and bars (online and offline), with the reason it was turned off (e.g. "Pays cash only").
    roomChargesAllowed: boolean().notNull().default(true),
    roomChargesReason: text(),
    // Rises with every change, cancel or no-show (brick 6): a change sent on an older version is
    // refused ("Sade Bakare changed this booking at 11:08").
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    inProperty('stays_property_fk', t),
    foreignKey({
      name: 'stays_reservation_fk',
      columns: [t.propertyId, t.reservationId],
      foreignColumns: [reservations.propertyId, reservations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stays_bill_to_account_fk',
      columns: [t.organizationId, t.billToAccountId],
      foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
    }).onDelete('restrict'),
    index().on(t.billToAccountId).where(sql`${t.billToAccountId} is not null`),
    foreignKey({
      name: 'stays_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stays_room_type_fk',
      columns: [t.propertyId, t.roomTypeId],
      foreignColumns: [roomTypes.propertyId, roomTypes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stays_rate_plan_fk',
      columns: [t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlans.propertyId, ratePlans.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'stays_room_fk',
      columns: [t.propertyId, t.roomId],
      foreignColumns: [rooms.propertyId, rooms.id],
    }).onDelete('restrict'),
    unique('stays_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.organizationId, t.propertyId, t.arrival),
    index().on(t.organizationId, t.propertyId, t.departure),
    index().on(t.reservationId),
    index().on(t.guestId),
    index().on(t.ratePlanId),
    index().on(t.roomTypeId),
    index().on(t.roomId).where(sql`${t.roomId} is not null`),
    // The Front desk's count and list of registrations still to finish.
    index('stays_registration_unfinished_idx')
      .on(t.organizationId, t.propertyId)
      .where(sql`${t.registrationUnfinishedAt} is not null`),
    check('stays_dates', sql`${t.departure} > ${t.arrival}`),
    check('stays_party', sql`${t.adults} >= 1 and ${t.children} >= 0`),
    check(
      'stays_discount_percent',
      sql`${t.discountPercent} is null or (${t.discountPercent} > 0 and ${t.discountPercent} < 100)`,
    ),
    check(
      'stays_discount_reason',
      sql`(${t.discountPercent} is null) = (${t.discountReason} is null)`,
    ),
    // A rate per night or an amount off the stay, never both, and only with a discount.
    check(
      'stays_discount_amount',
      sql`${t.discountAmount} is null or (${t.discountAmount} > 0 and ${t.discountRate} is null and ${t.discountPercent} is not null)`,
    ),
    // A checked-in stay always has a room and who checked it in.
    check(
      'stays_checked_in',
      sql`${t.status} <> 'checked_in' or (${t.roomId} is not null and ${t.checkedInAt} is not null and ${t.checkedInByName} is not null and ${t.checkedInBusinessDate} is not null)`,
    ),
    check(
      'stays_room_from',
      sql`${t.roomFrom} is null or (${t.roomFrom} >= ${t.arrival} and ${t.roomFrom} < ${t.departure})`,
    ),
    index().on(t.organizationId, t.propertyId, t.checkedInBusinessDate),
    index().on(t.organizationId, t.propertyId, t.checkedOutBusinessDate),
    check(
      'stays_checked_out',
      sql`${t.status} <> 'checked_out' or (${t.checkedOutAt} is not null and ${t.checkedOutByName} is not null and ${t.checkedOutBusinessDate} is not null)`,
    ),
  ],
)

// One row per night of a stay: the plan price and the sold price, as booked.
export const stayNights = pgTable(
  'stay_nights',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    stayId: uuid().notNull(),
    date: calendarDate().notNull(),
    planPrice: amount().notNull(),
    soldPrice: amount().notNull(),
    extraAdult: amount().notNull(),
    mealAllocation: amount().notNull(),
    priceFrom: nightPriceFromEnum().notNull(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    inProperty('stay_nights_property_fk', t),
    foreignKey({
      name: 'stay_nights_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    unique('stay_nights_stay_date_unique').on(t.stayId, t.date),
    index().on(t.organizationId, t.propertyId, t.date),
    check(
      'stay_nights_prices',
      sql`${t.soldPrice} > 0 and ${t.soldPrice} <= ${t.planPrice} and ${t.soldPrice} >= ${t.mealAllocation}`,
    ),
  ],
)

// The next reservation number per hotel per month (YYMM).
export const reservationCounters = pgTable(
  'reservation_counters',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    period: char({ length: 4 }).notNull(),
    last: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    inProperty('reservation_counters_property_fk', t),
    unique('reservation_counters_property_period_unique').on(t.propertyId, t.period),
    index().on(t.organizationId),
  ],
)

// Every modify, cancel, no-show and penalty waiver (brick 6), with what it was before and after.
// The idempotency key makes a retry return the first result; the hash refuses a different change
// sent with the same key.
export const reservationChanges = pgTable(
  'reservation_changes',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    reservationId: uuid().notNull(),
    // Null for a waiver from the Penalty card (the reservation's stays are already ended).
    stayId: uuid(),
    kind: reservationChangeKindEnum().notNull(),
    idempotencyKey: uuid().notNull(),
    requestHash: text().notNull(),
    before: jsonb().notNull(),
    after: jsonb().notNull(),
    businessDate: calendarDate().notNull(),
    // Null when the guest cancelled on the booking site (Stage 4 brick 1), "Booking site" by name.
    byMemberId: uuid(),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    inProperty('reservation_changes_property_fk', t),
    foreignKey({
      name: 'reservation_changes_reservation_fk',
      columns: [t.propertyId, t.reservationId],
      foreignColumns: [reservations.propertyId, reservations.id],
    }).onDelete('restrict'),
    unique('reservation_changes_organization_id_idempotency_key_unique').on(
      t.organizationId,
      t.idempotencyKey,
    ),
    unique('reservation_changes_property_id_id_unique').on(t.propertyId, t.id),
    index().on(t.reservationId),
    index().on(t.organizationId, t.propertyId, t.businessDate),
  ],
)

// What a late cancellation, late change or no-show costs under the stay's terms (brick 6): recorded
// to charge, or waived with a reason; posted as a folio charge from brick 10. The amount is the
// gross the guest was told; tax treatment is brick 10's.
export const penalties = pgTable(
  'penalties',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: propertyId(),
    reservationId: uuid().notNull(),
    stayId: uuid().notNull(),
    changeId: uuid().notNull(),
    kind: penaltyKindEnum().notNull(),
    amount: amount().notNull(),
    currency: currency(),
    // { policy, nights, deadline, … }: what the amount was worked out from.
    basis: jsonb().notNull(),
    businessDate: calendarDate().notNull(),
    status: penaltyStatusEnum().notNull().default('to_charge'),
    waivedAt: timestamptz(),
    // Who asked for the waiver. When an inbox approval applies it, these name the requester; the
    // approver is in approver_* and is the audit event's actor.
    waivedByMemberId: uuid(),
    waivedByName: text(),
    waiverReason: text(),
    waiverBusinessDate: calendarDate(),
    approvalId: uuid(),
    approverMemberId: uuid(),
    approverName: text(),
    // Brick 10: the charge on Folio A once posted (status charged), and its reversal when waived.
    postingId: uuid(),
    ...timestamps,
  },
  (t) => [
    inProperty('penalties_property_fk', t),
    foreignKey({
      name: 'penalties_reservation_fk',
      columns: [t.propertyId, t.reservationId],
      foreignColumns: [reservations.propertyId, reservations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'penalties_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'penalties_change_fk',
      columns: [t.propertyId, t.changeId],
      foreignColumns: [reservationChanges.propertyId, reservationChanges.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.propertyId, t.status),
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.reservationId),
    index().on(t.stayId),
    index().on(t.changeId),
    check('penalties_amount', sql`${t.amount} > 0`),
    check(
      'penalties_waived',
      sql`(${t.status} = 'waived') = (${t.waivedAt} is not null and ${t.waivedByName} is not null and ${t.waiverReason} is not null and ${t.waiverBusinessDate} is not null)`,
    ),
    check('penalties_charged', sql`${t.status} <> 'charged' or ${t.postingId} is not null`),
    check(
      'penalties_waiver_reason_length',
      sql`${t.waiverReason} is null or char_length(${t.waiverReason}) <= 500`,
    ),
  ],
)
