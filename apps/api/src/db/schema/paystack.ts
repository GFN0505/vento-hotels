// Paystack at the desk (spec: stage-1-paystack-desk-payments.md, decision 0034). A company's own
// Paystack account (its secret key sealed with PROVIDER_SECRETS_KEY, never returned), its versioned
// fee rates (insert-only), payment requests on folios, every event Paystack sends (stored first,
// raw), and Paystack's settlements into the bank. Request statuses only move forward (a trigger in
// the migration): waiting → paid | expired | stopped | failed, and expired or stopped → paid for a
// late payment.
import { sql } from 'drizzle-orm'
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { cashierShifts } from './cash.ts'
import { bankAccounts } from './finance.ts'
import { folios } from './folios.ts'
import { conversations } from './inbox.ts'
import { devices, entities, properties } from './tenancy.ts'

export const providerKindEnum = pgEnum('payment_provider_kind', ['paystack', 'demo'])
export const providerModeEnum = pgEnum('payment_provider_mode', ['live', 'test'])
export const feePayerEnum = pgEnum('payment_fee_payer', ['guest', 'hotel'])
export const connectionStatusEnum = pgEnum('payment_connection_status', ['active', 'disconnected'])
// `checkout`: the booking site's Paystack checkout (Stage 4 brick 2): card, transfer or USSD on
// Paystack's own page, asked by no person and on no cashier shift.
export const paymentRequestKindEnum = pgEnum('payment_request_kind', [
  'transfer',
  'card',
  'checkout',
])
export const paymentRequestStatusEnum = pgEnum('payment_request_status', [
  'waiting',
  'paid',
  'expired',
  'stopped',
  'failed',
])
export const providerEventOutcomeEnum = pgEnum('provider_event_outcome', [
  'recorded',
  'duplicate',
  'not_ours',
  'ignored',
  'error',
])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const paymentProviderConnections = pgTable(
  'payment_provider_connections',
  {
    id: id(),
    organizationId: organizationId(),
    entityId: uuid().notNull(),
    provider: providerKindEnum().notNull(),
    mode: providerModeEnum().notNull(),
    // Decision 0031's envelope under PROVIDER_SECRETS_KEY. Never selected into a view.
    secretKeySealed: text().notNull(),
    // After Change key: the old key, still tried on webhook signatures for 7 days.
    previousKeySealed: text(),
    previousKeyUntil: timestamptz(),
    keyLast4: char({ length: 4 }).notNull(),
    businessName: text().notNull(),
    // The webhook URL's token: its SHA-256 for the lookup, and sealed for showing it to editors.
    webhookTokenHash: text().notNull(),
    webhookTokenSealed: text().notNull(),
    paysIntoBankAccountId: uuid().notNull(),
    feePayer: feePayerEnum().notNull().default('guest'),
    status: connectionStatusEnum().notNull().default('active'),
    connectedByMemberId: uuid().notNull(),
    connectedByName: text().notNull(),
    disconnectedAt: timestamptz(),
    disconnectReason: text(),
    lastEventAt: timestamptz(),
    // A guest paid more than asked (Paystack's "Pass fees to customers" left on): the latest day.
    overpaidOn: calendarDate(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.entityId),
    unique('payment_provider_connections_org_id_unique').on(t.organizationId, t.id),
    unique('payment_provider_connections_token_unique').on(t.webhookTokenHash),
    uniqueIndex('payment_provider_connections_one_active')
      .on(t.entityId)
      .where(sql`${t.status} = 'active'`),
    foreignKey({
      name: 'payment_provider_connections_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_provider_connections_account_fk',
      columns: [t.organizationId, t.paysIntoBankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    check(
      'payment_provider_connections_disconnected',
      sql`(${t.status}::text = 'disconnected') = (${t.disconnectedAt} is not null)`,
    ),
  ],
)

export const paymentProviderFeeRates = pgTable(
  'payment_provider_fee_rates',
  {
    id: id(),
    organizationId: organizationId(),
    connectionId: uuid().notNull(),
    percent: numeric({ precision: 6, scale: 4, mode: 'string' }).notNull(),
    flat: amount().notNull(),
    flatWaivedBelow: amount().notNull(),
    cap: amount().notNull(),
    effectiveFrom: calendarDate().notNull(),
    source: text().notNull(),
    checkedOn: calendarDate().notNull(),
    byName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    unique('payment_provider_fee_rates_from_unique').on(t.connectionId, t.effectiveFrom),
    foreignKey({
      name: 'payment_provider_fee_rates_connection_fk',
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [paymentProviderConnections.organizationId, paymentProviderConnections.id],
    }).onDelete('restrict'),
    check(
      'payment_provider_fee_rates_values',
      sql`${t.percent} >= 0 and ${t.percent} < 20 and ${t.flat} >= 0 and ${t.flatWaivedBelow} >= 0 and ${t.cap} >= 0`,
    ),
  ],
)

export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    folioId: uuid().notNull(),
    reservationId: uuid().notNull(),
    stayId: uuid().notNull(),
    // Null only for the booking site's checkout (no person, no shift: "Booking site" by name).
    shiftId: uuid(),
    memberId: uuid(),
    memberName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    connectionId: uuid().notNull(),
    kind: paymentRequestKindEnum().notNull(),
    reference: text().notNull(),
    applied: amount().notNull(),
    guestFee: amount().notNull(),
    gross: amount().notNull(),
    currency: currency(),
    feePayer: feePayerEnum().notNull(),
    feeRateId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    status: paymentRequestStatusEnum().notNull().default('waiting'),
    expiresAt: timestamptz().notNull(),
    accountNumber: text(),
    bankName: text(),
    accountName: text(),
    checkoutUrl: text(),
    // Stage 6 (book from a chat): a `checkout` link sent into this chat. Deleting the chat (NDPA)
    // keeps the request and drops the link to it.
    conversationId: uuid().references(() => conversations.id, { onDelete: 'set null' }),
    paymentId: uuid(),
    // A walk-in's request: ending without a payment is the walk-in-not-paid exception.
    walkIn: boolean().notNull().default(false),
    idempotencyKey: uuid().notNull(),
    stoppedByName: text(),
    stoppedAt: timestamptz(),
    failedCode: text(),
    // The server's own checks with Paystack (the fallback when no webhook comes).
    nextCheckAt: timestamptz(),
    lastCheckAt: timestamptz(),
    checks: integer().notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.folioId),
    index().on(t.nextCheckAt),
    index().on(t.conversationId),
    unique('payment_requests_reference_unique').on(t.reference),
    unique('payment_requests_key_unique').on(t.organizationId, t.idempotencyKey),
    unique('payment_requests_payment_unique').on(t.paymentId),
    uniqueIndex('payment_requests_one_waiting').on(t.folioId).where(sql`${t.status} = 'waiting'`),
    foreignKey({
      name: 'payment_requests_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_requests_folio_fk',
      columns: [t.propertyId, t.folioId],
      foreignColumns: [folios.propertyId, folios.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_requests_shift_fk',
      columns: [t.propertyId, t.shiftId],
      foreignColumns: [cashierShifts.propertyId, cashierShifts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_requests_connection_fk',
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [paymentProviderConnections.organizationId, paymentProviderConnections.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_requests_fee_rate_fk',
      columns: [t.feeRateId],
      foreignColumns: [paymentProviderFeeRates.id],
    }).onDelete('restrict'),
    check('payment_requests_currency', sql`${t.currency} = 'NGN'`),
    // Written with ::text: the enum value is new in the same migration.
    check(
      'payment_requests_site',
      sql`(${t.kind}::text = 'checkout') = (${t.shiftId} is null) and (${t.shiftId} is null) = (${t.memberId} is null)`,
    ),
    check(
      'payment_requests_amounts',
      sql`${t.applied} > 0 and ${t.guestFee} >= 0 and ${t.gross} = ${t.applied} + ${t.guestFee}`,
    ),
    check(
      'payment_requests_paid',
      sql`(${t.status}::text = 'paid') = (${t.paymentId} is not null)`,
    ),
  ],
)

export const providerEvents = pgTable(
  'provider_events',
  {
    id: id(),
    organizationId: organizationId(),
    connectionId: uuid().notNull(),
    provider: providerKindEnum().notNull(),
    type: text().notNull(),
    // Paystack's transaction id (or our reference when it has none).
    providerEventKey: text().notNull(),
    reference: text(),
    rawBody: jsonb().notNull(),
    receivedAt: timestamptz().notNull().defaultNow(),
    processedAt: timestamptz(),
    outcome: providerEventOutcomeEnum(),
    attempts: integer().notNull().default(0),
    error: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.connectionId),
    index().on(t.reference),
    unique('provider_events_unique').on(t.connectionId, t.type, t.providerEventKey),
    foreignKey({
      name: 'provider_events_connection_fk',
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [paymentProviderConnections.organizationId, paymentProviderConnections.id],
    }).onDelete('restrict'),
  ],
)

export const providerSettlements = pgTable(
  'provider_settlements',
  {
    id: id(),
    organizationId: organizationId(),
    connectionId: uuid().notNull(),
    providerSettlementId: text().notNull(),
    settledOn: date({ mode: 'string' }).notNull(),
    netTotal: amount().notNull(),
    currency: currency(),
    status: text().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.connectionId),
    unique('provider_settlements_org_id_unique').on(t.organizationId, t.id),
    unique('provider_settlements_unique').on(t.connectionId, t.providerSettlementId),
    foreignKey({
      name: 'provider_settlements_connection_fk',
      columns: [t.organizationId, t.connectionId],
      foreignColumns: [paymentProviderConnections.organizationId, paymentProviderConnections.id],
    }).onDelete('restrict'),
  ],
)

export type ConnectionRow = typeof paymentProviderConnections.$inferSelect
export type PaymentRequestRow = typeof paymentRequests.$inferSelect
