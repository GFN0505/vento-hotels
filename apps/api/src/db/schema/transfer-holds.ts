// Pay by transfer (decision 0055, spec: docs/specs/stage-6-pay-by-transfer.md): one hold per
// reservation awaiting a bank transfer to the hotel. The reservation itself stays `confirmed`, so its
// nights stay booked through the normal inventory locks; the hold says it's not yet paid, until
// when, how much, which account the guest was told (as told: a later change of account doesn't
// rewrite what the guest saw), whether the guest says they've paid, and how it ended: confirmed by
// a person who saw the money (with the payment it recorded), released when the time ran out, or
// ended (the booking was cancelled, checked in, or paid another way meanwhile).
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { bankAccounts } from './finance.ts'
import { payments } from './folios.ts'
import { reservations } from './reservations.ts'
import { properties } from './tenancy.ts'

export const transferHoldStatusEnum = pgEnum('transfer_hold_status', [
  'awaiting',
  'confirmed',
  'released',
  'ended',
])
export const transferHoldSourceEnum = pgEnum('transfer_hold_source', ['booking_site', 'chat'])
export const transferHoldKindEnum = pgEnum('transfer_hold_kind', ['deposit', 'full'])

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const transferHolds = pgTable(
  'transfer_holds',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    reservationId: uuid().notNull(),
    source: transferHoldSourceEnum().notNull(),
    kind: transferHoldKindEnum().notNull(),
    // What the guest transfers now (the hotel receives all of it: no fee).
    amount: amount().notNull(),
    currency: currency(),
    // The account the guest was told, as told.
    bankAccountId: uuid().notNull(),
    bankName: text().notNull(),
    accountNumber: text().notNull(),
    accountName: text().notNull(),
    holdUntil: timestamptz().notNull(),
    status: transferHoldStatusEnum().notNull().default('awaiting'),
    // The guest's "I've paid": the first press (the list sorts by it), the latest and how many.
    saidPaidAt: timestamptz(),
    lastSaidPaidAt: timestamptz(),
    saidPaidCount: integer().notNull().default(0),
    // Confirmed: who saw it in the bank, when, and the payment it recorded on Folio A.
    confirmedAt: timestamptz(),
    confirmedByMemberId: uuid(),
    confirmedByName: text(),
    paymentId: uuid(),
    // Released or ended.
    endedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'transfer_holds_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_holds_reservation_fk',
      columns: [t.propertyId, t.reservationId],
      foreignColumns: [reservations.propertyId, reservations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_holds_bank_account_fk',
      columns: [t.organizationId, t.bankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_holds_payment_fk',
      columns: [t.propertyId, t.paymentId],
      foreignColumns: [payments.propertyId, payments.id],
    }).onDelete('restrict'),
    // One hold per reservation, ever: a released booking is rebooked as a new reservation.
    uniqueIndex('transfer_holds_reservation_unique').on(t.reservationId),
    index().on(t.organizationId),
    index().on(t.bankAccountId),
    index().on(t.paymentId),
    // The desk's list per hotel, and the release job's due holds.
    index('transfer_holds_awaiting_index')
      .on(t.organizationId, t.propertyId, t.holdUntil)
      .where(sql`${t.status} = 'awaiting'`),
    index('transfer_holds_due_index').on(t.holdUntil).where(sql`${t.status} = 'awaiting'`),
    check('transfer_holds_amount', sql`${t.amount} > 0 and ${t.currency} = 'NGN'`),
    check(
      'transfer_holds_confirmed',
      sql`(${t.status}::text = 'confirmed') = (${t.paymentId} is not null and ${t.confirmedAt} is not null and ${t.confirmedByName} is not null)`,
    ),
    check(
      'transfer_holds_ended',
      sql`(${t.status}::text in ('released', 'ended')) = (${t.endedAt} is not null)`,
    ),
    check(
      'transfer_holds_said_paid',
      sql`(${t.saidPaidCount} > 0) = (${t.saidPaidAt} is not null)`,
    ),
  ],
)
