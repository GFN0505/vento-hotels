// Channel manager: connect and send (Stage 4 brick 4, spec: docs/specs/stage-4-channel-send.md).
// One connection per hotel (its provider key sealed like the WhatsApp token), its mapping of room
// type × rate plan × channel to the provider's room type and rate plan, the changes written by every
// transaction that moves availability, rates or restrictions, and the pushes (the sync log).
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { ratePlans } from './rates.ts'
import { reservations } from './reservations.ts'
import { roomTypes } from './rooms.ts'
import { properties } from './tenancy.ts'

export const channelProviderEnum = pgEnum('channel_provider', ['channex', 'demo'])
export const ariChangeKindEnum = pgEnum('ari_change_kind', [
  'availability',
  'rates',
  'restrictions',
])
export const channelEventKindEnum = pgEnum('channel_event_kind', ['new', 'modified', 'cancelled'])
export const channelEventResultEnum = pgEnum('channel_event_result', [
  'pending',
  'waiting',
  'taken',
  'overbooked',
  'ignored_older',
  'ignored_unknown',
  'needs_look',
])
export const channelPushKindEnum = pgEnum('channel_push_kind', ['change', 'full_resync'])
export const channelPushStatusEnum = pgEnum('channel_push_status', [
  'queued',
  'sending',
  'sent',
  'retrying',
  'failed',
  'covered',
])

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const inHotel = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')

export type StoredChannel = { id: string; name: string }
export type StoredProviderRooms = {
  roomTypes: { id: string; title: string }[]
  ratePlans: { id: string; title: string; roomTypeId: string }[]
}

export const channelConnections = pgTable(
  'channel_connections',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    provider: channelProviderEnum().notNull(),
    // False once disconnected: pushes stop, the mapping is kept for a reconnect.
    connected: boolean().notNull().default(true),
    providerPropertyId: text().notNull(),
    // Sealed with PROVIDER_SECRETS_KEY; opened only for one provider call. Null for Demo channels.
    apiKeySealed: text(),
    apiKeyLast4: text(),
    // What the provider reported at Connect: its channels, and its room types and rate plans.
    channels: jsonb().$type<StoredChannel[]>().notNull().default([]),
    providerRooms: jsonb()
      .$type<StoredProviderRooms>()
      .notNull()
      .default({ roomTypes: [], ratePlans: [] }),
    connectedAt: timestamptz(),
    connectedByName: text(),
    disconnectedAt: timestamptz(),
    disconnectReason: text(),
    lastSuccessAt: timestamptz(),
    // Failed attempts in a row (any push); 0 after a success. The alert goes once at 3.
    failedAttempts: integer().notNull().default(0),
    alertedAt: timestamptz(),
    // A push job working the hotel; another waits until this is 5 minutes old.
    pushingSince: timestamptz(),
    // Stage 4 brick 5: the secret in the hotel's webhook address (its SHA-256 finds the hotel; the
    // sealed copy shows the address again), and when booking revisions were last pulled.
    webhookTokenHash: text(),
    webhookTokenSealed: text(),
    lastPulledAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    inHotel('channel_connections_property_fk', t),
    uniqueIndex('channel_connections_property_unique').on(t.propertyId),
    // One Channex property feeds one hotel: two hotels on it would overwrite each other's values.
    uniqueIndex('channel_connections_webhook_token_unique').on(t.webhookTokenHash),
    uniqueIndex('channel_connections_channex_property_unique')
      .on(t.provider, t.providerPropertyId)
      .where(sql`${t.connected} and ${t.provider} = 'channex'`),
    index().on(t.organizationId),
  ],
)

export const channelMappings = pgTable(
  'channel_mappings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // The provider's channel (a Channex channel connection id; booking_com etc. on Demo channels).
    channelId: text().notNull(),
    roomTypeId: uuid().notNull(),
    ratePlanId: uuid().notNull(),
    on: boolean().notNull().default(false),
    providerRoomTypeId: text(),
    providerRatePlanId: text(),
    // Turned off, or its room type or plan archived: the next push sends 0 availability and stop
    // sell for its provider room type and rate plan once, then it is never sent again.
    closePending: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    inHotel('channel_mappings_property_fk', t),
    foreignKey({
      name: 'channel_mappings_room_type_fk',
      columns: [t.propertyId, t.roomTypeId],
      foreignColumns: [roomTypes.propertyId, roomTypes.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'channel_mappings_rate_plan_fk',
      columns: [t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlans.propertyId, ratePlans.id],
    }).onDelete('cascade'),
    uniqueIndex('channel_mappings_row_unique').on(
      t.propertyId,
      t.channelId,
      t.roomTypeId,
      t.ratePlanId,
    ),
    index().on(t.organizationId),
    index().on(t.roomTypeId),
    index().on(t.ratePlanId),
  ],
)

export const channelPushes = pgTable(
  'channel_pushes',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    connectionId: uuid()
      .notNull()
      .references(() => channelConnections.id, { onDelete: 'cascade' }),
    kind: channelPushKindEnum().notNull(),
    status: channelPushStatusEnum().notNull(),
    // What it covers: [{ kind, roomTypeId|null, ratePlanId|null, from, to }], nights inclusive.
    ranges: jsonb().$type<PushRange[]>().notNull().default([]),
    fromDate: date({ mode: 'string' }),
    toDate: date({ mode: 'string' }),
    attempts: integer().notNull().default(0),
    // The provider's message on the last failure, in its words.
    message: text(),
    firstFailedAt: timestamptz(),
    nextAttemptAt: timestamptz(),
    startedAt: timestamptz(),
    finishedAt: timestamptz(),
    // The later successful push that sent everything this one held.
    coveredById: uuid().references((): AnyPgColumn => channelPushes.id, { onDelete: 'set null' }),
    valuesSent: integer(),
    // The provider's reference for each call of the attempt that went through (Channex's task ids).
    providerTaskIds: jsonb().$type<string[]>().notNull().default([]),
    // Full resync: who asked ("Tunde Bello", "Save mapping"); null for change pushes.
    requestedByName: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('channel_pushes_property_fk', t),
    index().on(t.organizationId, t.propertyId, t.createdAt),
    index('channel_pushes_due_index').on(t.nextAttemptAt).where(sql`${t.status} = 'retrying'`),
    index('channel_pushes_open_index')
      .on(t.propertyId)
      .where(sql`${t.status} in ('queued', 'sending', 'retrying')`),
    index().on(t.connectionId),
    index().on(t.coveredById),
  ],
)

export type PushRange = {
  kind: 'availability' | 'rates' | 'restrictions'
  roomTypeId: string | null
  ratePlanId: string | null
  from: string
  to: string
}

// Written in the transaction that changed availability, rates or restrictions (only for hotels with
// a connection), so nothing is pushed that didn't commit. The push job claims them (pushId).
export const ariChanges = pgTable(
  'ari_changes',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // Null: every room type (or every plan).
    roomTypeId: uuid(),
    ratePlanId: uuid(),
    kind: ariChangeKindEnum().notNull(),
    // Nights, both included.
    fromDate: date({ mode: 'string' }).notNull(),
    toDate: date({ mode: 'string' }).notNull(),
    pushId: uuid().references(() => channelPushes.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (t) => [
    inHotel('ari_changes_property_fk', t),
    index().on(t.organizationId),
    index('ari_changes_pending_index')
      .on(t.propertyId, t.createdAt)
      .where(sql`${t.pushId} is null`),
    index().on(t.pushId),
    check('ari_changes_range', sql`${t.fromDate} <= ${t.toDate}`),
  ],
)

// Stage 4 brick 5 (spec: docs/specs/stage-4-ota-bookings.md): every booking revision a channel
// sends, stored raw before anything is done with it (card data dropped first), once per provider
// revision. The ingest job works it into a reservation and records the result; the provider is told
// (acknowledged) only after that. Kind, channel and reference are read from the raw payload when it
// is stored, so a payload Vento can't work still shows in Incoming.
export const channelEvents = pgTable(
  'channel_events',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    connectionId: uuid()
      .notNull()
      .references(() => channelConnections.id, { onDelete: 'cascade' }),
    provider: channelProviderEnum().notNull(),
    providerRevisionId: text().notNull(),
    providerBookingId: text(),
    kind: channelEventKindEnum(),
    // The OTA's name ("Booking.com") and its reservation code there.
    channelName: text(),
    channelReference: text(),
    // The provider's own time for the revision, as sortable text with microseconds
    // ("2026-12-08T10:03:29.335485"): revisions of one booking are applied in this order.
    revisionAt: text(),
    raw: jsonb().notNull(),
    receivedAt: timestamptz().notNull().defaultNow(),
    result: channelEventResultEnum().notNull().default('pending'),
    message: text(),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamptz(),
    processedAt: timestamptz(),
    ackedAt: timestamptz(),
    // The reservation it made or changed (never deleted: reservations are kept).
    reservationId: uuid().references(() => reservations.id, { onDelete: 'restrict' }),
    retriedByName: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('channel_events_property_fk', t),
    uniqueIndex('channel_events_revision_unique').on(t.connectionId, t.providerRevisionId),
    index().on(t.organizationId, t.propertyId, t.receivedAt),
    index('channel_events_reference_index').on(t.propertyId, t.channelName, t.channelReference),
    index('channel_events_open_index')
      .on(t.propertyId)
      .where(sql`${t.result} in ('pending', 'waiting')`),
    index('channel_events_unacked_index')
      .on(t.connectionId)
      .where(sql`${t.ackedAt} is null and ${t.result} not in ('pending', 'waiting')`),
    index().on(t.reservationId),
  ],
)
