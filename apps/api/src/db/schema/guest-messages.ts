// Guest messages (Stage 4 brick 3, spec: docs/specs/stage-4-guest-messages.md): each hotel's three
// templates, its channels (reply-to, SMS sender, review link, its own WhatsApp number with the token
// sealed like Paystack keys), and one row per message per channel. A reservation gets each kind at
// most once per channel (unique), whoever queues it; Send again re-queues the same row.
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { guests, reservations } from './reservations.ts'
import { properties } from './tenancy.ts'

export const guestMessageKindEnum = pgEnum('guest_message_kind', [
  'confirmation',
  'pre_arrival',
  'review_request',
  'transfer_instructions',
  'transfer_released',
  'arrival_check',
  'room_released',
])
export const guestMessageChannelEnum = pgEnum('guest_message_channel', ['whatsapp', 'sms', 'email'])
export const guestMessageStatusEnum = pgEnum('guest_message_status', [
  'queued',
  'sent',
  'delivered',
  'read',
  'failed',
  'skipped',
])
export const whatsappTemplateStatusEnum = pgEnum('whatsapp_template_status', [
  'not_set_up',
  'pending',
  'approved',
  'rejected',
])
export const whatsappConnectionStatusEnum = pgEnum('whatsapp_connection_status', [
  'not_set_up',
  'connected',
  'failed',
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

export const guestMessageTemplates = pgTable(
  'guest_message_templates',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    kind: guestMessageKindEnum().notNull(),
    // Every insert sets it from GUEST_MESSAGE_ON_BY_DEFAULT (all on, owner 26 Dec 2026).
    on: boolean().notNull().default(false),
    emailSubject: text().notNull(),
    emailText: text().notNull(),
    smsText: text().notNull(),
    // The approved template's status in Meta, as last checked.
    whatsappStatus: whatsappTemplateStatusEnum().notNull().default('not_set_up'),
    ...timestamps,
  },
  (t) => [
    inHotel('guest_message_templates_property_fk', t),
    uniqueIndex('guest_message_templates_property_kind_unique').on(t.propertyId, t.kind),
    index().on(t.organizationId),
  ],
)

export const guestMessageSettings = pgTable(
  'guest_message_settings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    replyTo: text(),
    smsSenderId: text().notNull().default('Vento'),
    reviewLink: text(),
    whatsappStatus: whatsappConnectionStatusEnum().notNull().default('not_set_up'),
    // Demo WhatsApp (local servers only): messages are recorded, nothing leaves the server.
    whatsappDemo: boolean().notNull().default(false),
    whatsappPhoneNumberId: text(),
    whatsappBusinessAccountId: text(),
    // Sealed with PROVIDER_SECRETS_KEY (paystack/secrets.ts); opened only for one call.
    whatsappTokenSealed: text(),
    whatsappTokenLast4: text(),
    whatsappDisplayPhone: text(),
    whatsappCheckedAt: timestamptz(),
    whatsappProblem: text(),
    // Stage 4 brick 6: the guest inbox's follow-up template, sent outside the 24-hour window, and
    // its status in Meta as last checked.
    whatsappFollowUpTemplate: text().notNull().default('vento_follow_up'),
    whatsappFollowUpLanguage: text().notNull().default('en'),
    whatsappFollowUpStatus: whatsappTemplateStatusEnum().notNull().default('not_set_up'),
    // Stage 4 brick 7: the hotel's Instagram professional account for the guest inbox, its token
    // sealed like WhatsApp's, and what Meta's profile call said at the last check. Demo Instagram
    // (local servers only) records sends and never calls Meta.
    instagramStatus: whatsappConnectionStatusEnum().notNull().default('not_set_up'),
    instagramDemo: boolean().notNull().default(false),
    instagramAccountId: text(),
    instagramTokenSealed: text(),
    instagramTokenLast4: text(),
    instagramUsername: text(),
    instagramCheckedAt: timestamptz(),
    instagramProblem: text(),
    ...timestamps,
  },
  (t) => [
    inHotel('guest_message_settings_property_fk', t),
    uniqueIndex('guest_message_settings_property_unique').on(t.propertyId),
    // An incoming WhatsApp webhook names the number; one connected hotel per number. Only a
    // connection Meta confirmed holds it, so typing someone else's number claims nothing.
    uniqueIndex('guest_message_settings_whatsapp_number_unique')
      .on(t.whatsappPhoneNumberId)
      .where(sql`${t.whatsappPhoneNumberId} is not null and ${t.whatsappStatus} = 'connected'`),
    // An Instagram webhook names the account; one connected hotel per account (as WhatsApp).
    uniqueIndex('guest_message_settings_instagram_account_unique')
      .on(t.instagramAccountId)
      .where(sql`${t.instagramAccountId} is not null and ${t.instagramStatus} = 'connected'`),
    index().on(t.organizationId),
    check('guest_message_settings_sender', sql`${t.smsSenderId} ~ '^[A-Za-z0-9 ]{3,11}$'`),
  ],
)

export const guestMessages = pgTable(
  'guest_messages',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    reservationId: uuid().notNull(),
    guestId: uuid().notNull(),
    kind: guestMessageKindEnum().notNull(),
    // Null only for Skipped "No phone or email".
    channel: guestMessageChannelEnum(),
    status: guestMessageStatusEnum().notNull().default('queued'),
    // Failed or Skipped: why, in words ("Number not reachable", "No phone or email").
    reason: text(),
    // The phone (E.164) or email, and the text as sent: deleted after 12 months (NDPA), the rest
    // of the row kept.
    recipient: text(),
    subject: text(),
    body: text(),
    // When it may go (queued), and the provider's id once sent (webhooks find the row by it).
    sendAfter: timestamptz().notNull().defaultNow(),
    // A sender working the row; another sender skips it until this is 10 minutes old.
    claimedAt: timestamptz(),
    // Set just before the provider is called: a claim gone stale after this may have reached the
    // guest, so an SMS or WhatsApp is never sent twice on a guess ("Check before sending again").
    sendingAt: timestamptz(),
    attempts: integer().notNull().default(0),
    // Send again's count: part of the email's idempotency key, so a resend isn't deduplicated.
    resends: integer().notNull().default(0),
    // The SMS sender ID it went from (a STOP reply names it).
    sender: text(),
    // A keyed hash of the normalised phone, kept after the 12-month clean-up so a STOP still finds
    // the guest; never the number itself.
    recipientHash: text(),
    providerMessageId: text(),
    sentAt: timestamptz(),
    deliveredAt: timestamptz(),
    readAt: timestamptz(),
    failedAt: timestamptz(),
    redactedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    inHotel('guest_messages_property_fk', t),
    foreignKey({
      name: 'guest_messages_reservation_fk',
      columns: [t.reservationId],
      foreignColumns: [reservations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'guest_messages_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    // At most one per reservation, kind and channel, ever (the skipped row has no channel).
    unique('guest_messages_once').on(t.reservationId, t.kind, t.channel).nullsNotDistinct(),
    index('guest_messages_due_index').on(t.sendAfter).where(sql`${t.status} = 'queued'`),
    uniqueIndex('guest_messages_provider_id_unique')
      .on(t.channel, t.providerMessageId)
      .where(sql`${t.providerMessageId} is not null`),
    index().on(t.organizationId, t.propertyId, t.createdAt),
    index('guest_messages_recipient_hash_index')
      .on(t.recipientHash)
      .where(sql`${t.recipientHash} is not null`),
    index('guest_messages_retention_index').on(t.createdAt).where(sql`${t.redactedAt} is null`),
    check('guest_messages_channel', sql`${t.channel} is not null or ${t.status}::text = 'skipped'`),
  ],
)

// A delivery status whose provider id isn't recorded yet (the webhook beat the sender's write):
// kept for a day and applied when the id is recorded. Holds no guest data and names no group: the
// provider's id is the only key, as for the webhooks themselves.
export const guestMessageEarlyStatuses = pgTable(
  'guest_message_early_statuses',
  {
    id: id(),
    channel: guestMessageChannelEnum().notNull(),
    providerMessageId: text().notNull(),
    status: guestMessageStatusEnum().notNull(),
    reason: text(),
    at: timestamptz().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('guest_message_early_statuses_unique').on(t.channel, t.providerMessageId, t.status),
    index().on(t.createdAt),
  ],
)
