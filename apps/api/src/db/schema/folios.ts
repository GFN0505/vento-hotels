// Folios, postings, tax lines and payments (spec: docs/specs/stage-1-folios-and-payments.md,
// decision 0004). Money is append-only: the migration puts vento_forbid_update_delete() on postings,
// tax lines, payments and confirmations; a correction is a linked reversal. A folio only changes its
// status and payer name. `room_night_charges` holds one row per charge of a stay night, and its
// partial unique index allows one unreversed charge per night (decision 0033), so check-out and
// night audit can never both charge it. `folio_commands` makes every money command idempotent: a
// resend with the same key returns the first result. Member ids carry no foreign keys and names are
// snapshots (decision 0018).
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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { cashierShifts } from './cash.ts'
import { corporateAccounts } from './corporate.ts'
import { bankAccounts, fxRateSourceEnum, posTerminals } from './finance.ts'
import { posChecks } from './pos.ts'
import { reservations, stayNights, stays } from './reservations.ts'
import { devices, properties } from './tenancy.ts'

// M: a group's master folio, on the group's first stay (decision 0038).
export const folioLetterEnum = pgEnum('folio_letter', ['A', 'B', 'M'])
export const folioStatusEnum = pgEnum('folio_status', ['open', 'settled', 'closed'])
export const postingKindEnum = pgEnum('posting_kind', ['charge', 'payment', 'refund', 'reversal'])
export const reversalKindEnum = pgEnum('reversal_kind', ['undo', 'void', 'correction', 'move'])
export const paymentDirectionEnum = pgEnum('payment_direction', ['in', 'out'])
export const paymentTakeMethodEnum = pgEnum('payment_take_method', [
  'cash',
  'bank_transfer',
  'pos_terminal',
  // Brick 11b: recorded by the server only after Paystack verified it; never taken by hand.
  'paystack',
  // Brick 12: a company folio settled to the city ledger (no shift, reference = invoice number).
  'city_ledger',
  // Brick 17: a deposit paid on the old system, imported with its reservation (no shift; the
  // original method, date and reference kept).
  'brought_forward',
])
export const confirmationHowEnum = pgEnum('transfer_confirmation_how', ['direct', 'here', 'inbox'])

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const inProperty = (name: string, t: { organizationId: AnyPgColumn; propertyId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.organizationId, t.propertyId],
    foreignColumns: [properties.organizationId, properties.id],
  }).onDelete('restrict')
const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const folios = pgTable(
  'folios',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    reservationId: uuid().notNull(),
    stayId: uuid().notNull(),
    letter: folioLetterEnum().notNull(),
    // "VI-2611-0405-A"
    number: text().notNull(),
    payerName: text(),
    // Brick 12: Folio B linked to a corporate account (payer name = the account's, a snapshot).
    corporateAccountId: uuid(),
    status: folioStatusEnum().notNull().default('open'),
    settledAt: timestamptz(),
    settledBusinessDate: calendarDate(),
    currency: currency(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.reservationId),
    inProperty('folios_property_fk', t),
    foreignKey({
      name: 'folios_stay_fk',
      columns: [t.propertyId, t.stayId],
      foreignColumns: [stays.propertyId, stays.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'folios_reservation_fk',
      columns: [t.propertyId, t.reservationId],
      foreignColumns: [reservations.propertyId, reservations.id],
    }).onDelete('restrict'),
    unique('folios_property_id_id_unique').on(t.propertyId, t.id),
    unique('folios_stay_letter_unique').on(t.stayId, t.letter),
    check(
      'folios_payer_name',
      sql`${t.payerName} is null or char_length(${t.payerName}) between 1 and 60`,
    ),
    check(
      'folios_settled',
      sql`${t.status} = 'open' or (${t.settledAt} is not null and ${t.settledBusinessDate} is not null)`,
    ),
    check('folios_currency', sql`${t.currency} = 'NGN'`),
    foreignKey({
      name: 'folios_corporate_account_fk',
      columns: [t.organizationId, t.corporateAccountId],
      foreignColumns: [corporateAccounts.organizationId, corporateAccounts.id],
    }).onDelete('restrict'),
    index().on(t.corporateAccountId).where(sql`${t.corporateAccountId} is not null`),
    // B or M (a group's master folio, decision 0038; one per group through folios_stay_letter_unique,
    // as it always sits on the group's first stay). Written as "not A": a new enum value can't be
    // used in the migration that adds it.
    check('folios_company_b', sql`${t.corporateAccountId} is null or ${t.letter} <> 'A'`),
  ],
)

export const payments = pgTable(
  'payments',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    // A payment is on a folio, or on a restaurant check (brick 5): exactly one of the two.
    folioId: uuid(),
    posCheckId: uuid(),
    // The taker's open shift; none only for a refund by bank transfer (the hotel's bank pays it).
    shiftId: uuid(),
    direction: paymentDirectionEnum().notNull(),
    method: paymentTakeMethodEnum().notNull(),
    // The tender: NGN, or USD/GBP/EUR cash or a transfer into a foreign account.
    currency: char({ length: 3 }).notNull(),
    amount: amount().notNull(),
    fxRate: numeric({ precision: 14, scale: 4, mode: 'string' }),
    fxSource: fxRateSourceEnum(),
    fxRateDate: calendarDate(),
    // What it paid on the folio, and foreign cash's change given in naira from the drawer.
    amountNgn: amount().notNull(),
    changeNgn: amount().notNull().default('0.00'),
    posTerminalId: uuid(),
    bankAccountId: uuid(),
    reference: text(),
    senderName: text(),
    guestBank: text(),
    guestAccountLast4: char({ length: 4 }),
    guestAccountName: text(),
    // A refund: the payment it returns.
    originalPaymentId: uuid(),
    // A void: the payment it cancels (same shift, opposite direction).
    reversesId: uuid(),
    marketReason: text(),
    // Taken before check-in: the reservation's deposit.
    deposit: boolean().notNull().default(false),
    // Paystack (brick 11b): the connection and its transaction reference (`reference` holds ours),
    // the request, the channel, the guest's fee (never on the folio), what the guest paid, Paystack's
    // actual fee, display-only card or sender bank, and the flags.
    providerConnectionId: uuid(),
    providerReference: text(),
    paymentRequestId: uuid(),
    providerChannel: text(),
    guestFee: amount(),
    grossPaid: amount(),
    providerFee: amount(),
    cardBrand: text(),
    cardLast4: char({ length: 4 }),
    senderBank: text(),
    amountDiffered: boolean().notNull().default(false),
    late: boolean().notNull().default(false),
    // A city ledger settlement's invoice (brick 12; the invoice row points back with its key).
    invoiceId: uuid(),
    // Brick 17: a deposit brought forward by an import, and the date the old system received it.
    importJobId: uuid(),
    receivedOn: calendarDate(),
    // Null only for a payment on the booking site (no person).
    byMemberId: uuid(),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    businessDate: calendarDate().notNull(),
    occurredAt: timestamptz().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.folioId),
    index().on(t.shiftId),
    index().on(t.posTerminalId),
    index().on(t.bankAccountId),
    inProperty('payments_property_fk', t),
    unique('payments_property_id_id_unique').on(t.propertyId, t.id),
    foreignKey({
      name: 'payments_folio_fk',
      columns: [t.propertyId, t.folioId],
      foreignColumns: [folios.propertyId, folios.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payments_shift_fk',
      columns: [t.propertyId, t.shiftId],
      foreignColumns: [cashierShifts.propertyId, cashierShifts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payments_terminal_fk',
      columns: [t.propertyId, t.posTerminalId],
      foreignColumns: [posTerminals.propertyId, posTerminals.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payments_bank_account_fk',
      columns: [t.organizationId, t.bankAccountId],
      foreignColumns: [bankAccounts.organizationId, bankAccounts.id],
    }).onDelete('restrict'),
    unique('payments_reverses_unique').on(t.reversesId),
    foreignKey({
      name: 'payments_pos_check_fk',
      columns: [t.propertyId, t.posCheckId],
      foreignColumns: [posChecks.propertyId, posChecks.id],
    }).onDelete('restrict'),
    index().on(t.posCheckId),
    check('payments_target', sql`(${t.folioId} is null) <> (${t.posCheckId} is null)`),
    check(
      'payments_shift',
      sql`${t.shiftId} is not null or (${t.method} = 'bank_transfer' and ${t.direction} = 'out') or ${t.method}::text in ('city_ledger', 'brought_forward') or (${t.method}::text = 'paystack' and ${t.byMemberId} is null)`,
    ),
    // No person only for a payment on the booking site (Stage 4 brick 2): "Booking site" by name.
    check(
      'payments_person',
      sql`${t.byMemberId} is not null or (${t.method}::text = 'paystack' and ${t.shiftId} is null)`,
    ),
    check('payments_currency', sql`${t.currency} in ('NGN','USD','GBP','EUR')`),
    // Written with ::text: the enum value is new in the same migration.
    check(
      'payments_city_ledger',
      sql`${t.method}::text <> 'city_ledger' or (${t.invoiceId} is not null and ${t.currency} = 'NGN' and ${t.shiftId} is null)`,
    ),
    check(
      'payments_brought_forward',
      sql`${t.method}::text <> 'brought_forward' or (${t.importJobId} is not null and ${t.currency} = 'NGN' and ${t.shiftId} is null and ${t.reference} is not null)`,
    ),
    check('payments_amounts', sql`${t.amount} > 0 and ${t.amountNgn} >= 0 and ${t.changeNgn} >= 0`),
    check(
      'payments_fx',
      sql`(${t.currency} = 'NGN') = (${t.fxRate} is null) and (${t.fxRate} is null) = (${t.fxSource} is null) and (${t.fxRate} is null) = (${t.fxRateDate} is null)`,
    ),
    check(
      'payments_terminal',
      sql`(${t.method} = 'pos_terminal') = (${t.posTerminalId} is not null)`,
    ),
    check(
      'payments_reference',
      sql`${t.direction} = 'out' or ${t.reversesId} is not null or ${t.method} = 'cash' or ${t.reference} is not null`,
    ),
    unique('payments_provider_reference_unique').on(t.providerConnectionId, t.providerReference),
    check(
      'payments_paystack',
      sql`(${t.method}::text = 'paystack') = (${t.paymentRequestId} is not null and ${t.providerConnectionId} is not null and ${t.providerReference} is not null and ${t.grossPaid} is not null)`,
    ),
    check(
      'payments_provider_channel',
      sql`${t.providerChannel} is null or ${t.providerChannel} in ('bank_transfer', 'card')`,
    ),
    check(
      'payments_market_reason',
      sql`${t.fxSource} is distinct from 'market' or ${t.marketReason} is not null`,
    ),
  ],
)

// "One transfer alert can't pay two bills": a reference in use, per method (and terminal), across
// the group. Not money, so not append-only: a void frees its payment's reference again.
export const paymentReferences = pgTable(
  'payment_references',
  {
    id: id(),
    organizationId: organizationId(),
    method: paymentTakeMethodEnum().notNull(),
    // The terminal's id for an RRN; the zero uuid for a transfer reference.
    terminalKey: uuid().notNull(),
    reference: text().notNull(),
    paymentId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_references_unique').on(t.organizationId, t.method, t.terminalKey, t.reference),
    index().on(t.paymentId),
  ],
)

export const folioPostings = pgTable(
  'folio_postings',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    folioId: uuid().notNull(),
    kind: postingKindEnum().notNull(),
    chargeCode: text(),
    department: text(),
    taxCategory: text(),
    description: text(),
    qty: integer(),
    unitGross: amount(),
    // Signed naira: charges and refunds positive, payments negative, a reversal the negative of its
    // original. net + Σ tax lines + rounding = gross, always.
    gross: amount().notNull(),
    net: amount().notNull(),
    rounding: amount().notNull().default('0.00'),
    currency: currency(),
    businessDate: calendarDate().notNull(),
    // A room night's night, a penalty's date.
    serviceDate: calendarDate(),
    stayNightId: uuid(),
    penaltyId: uuid(),
    paymentId: uuid(),
    reversesId: uuid(),
    reversalKind: reversalKindEnum(),
    // A move's copy on the target folio: the posting it was moved from.
    movedFromId: uuid(),
    reason: text(),
    reference: text(),
    source: text().notNull(),
    // Null only for a booking site payment's posting (no person).
    byMemberId: uuid(),
    byName: text().notNull(),
    deviceId: uuid().references(() => devices.id, { onDelete: 'set null' }),
    approvalId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.folioId, t.businessDate),
    index().on(t.paymentId),
    index().on(t.penaltyId),
    index().on(t.stayNightId),
    inProperty('folio_postings_property_fk', t),
    unique('folio_postings_property_id_id_unique').on(t.propertyId, t.id),
    check(
      'folio_postings_person',
      sql`${t.byMemberId} is not null or (${t.source} = 'payment' and ${t.paymentId} is not null) or (${t.source} = 'penalty' and ${t.penaltyId} is not null)`,
    ),
    foreignKey({
      name: 'folio_postings_folio_fk',
      columns: [t.propertyId, t.folioId],
      foreignColumns: [folios.propertyId, folios.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'folio_postings_payment_fk',
      columns: [t.propertyId, t.paymentId],
      foreignColumns: [payments.propertyId, payments.id],
    }).onDelete('restrict'),
    // A posting is reversed at most once.
    unique('folio_postings_reverses_unique').on(t.reversesId),
    check('folio_postings_reversal', sql`(${t.kind} = 'reversal') = (${t.reversesId} is not null)`),
    check(
      'folio_postings_reversal_kind',
      sql`(${t.reversesId} is null) = (${t.reversalKind} is null)`,
    ),
    check('folio_postings_currency', sql`${t.currency} = 'NGN'`),
    check('folio_postings_qty', sql`${t.qty} is null or ${t.qty} between 1 and 99`),
    check(
      'folio_postings_description',
      sql`${t.description} is null or char_length(${t.description}) <= 80`,
    ),
  ],
)

export const postingTaxLines = pgTable(
  'posting_tax_lines',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    postingId: uuid().notNull(),
    taxId: uuid().notNull(),
    taxRateId: uuid().notNull(),
    kind: text().notNull(),
    name: text().notNull(),
    ratePercent: numeric({ precision: 7, scale: 4, mode: 'string' }).notNull(),
    base: amount().notNull(),
    amount: amount().notNull(),
    // Bill order: service charge, VAT, then state taxes.
    position: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.postingId),
    inProperty('posting_tax_lines_property_fk', t),
    foreignKey({
      name: 'posting_tax_lines_posting_fk',
      columns: [t.propertyId, t.postingId],
      foreignColumns: [folioPostings.propertyId, folioPostings.id],
    }).onDelete('restrict'),
  ],
)

// One row per charge of a stay night (decision 0033). Insert-only, except that a correction sets
// `reversalPostingId` once; the migration's trigger refuses any other change and every delete.
export const roomNightCharges = pgTable(
  'room_night_charges',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    stayId: uuid().notNull(),
    stayNightId: uuid().notNull(),
    generation: integer().notNull().default(1),
    postingId: uuid().notNull(),
    // The meals included part, posted beside the room part (food).
    mealPostingId: uuid(),
    reversalPostingId: uuid(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    index().on(t.stayId),
    inProperty('room_night_charges_property_fk', t),
    foreignKey({
      name: 'room_night_charges_night_fk',
      columns: [t.stayNightId],
      foreignColumns: [stayNights.id],
    }).onDelete('restrict'),
    uniqueIndex('room_night_charges_once_per_night')
      .on(t.stayNightId)
      .where(sql`${t.reversalPostingId} is null`),
    unique('room_night_charges_generation_unique').on(t.stayNightId, t.generation),
  ],
)

export const paymentConfirmations = pgTable(
  'payment_confirmations',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    paymentId: uuid().notNull(),
    confirmedByMemberId: uuid().notNull(),
    confirmedByName: text().notNull(),
    approvalId: uuid(),
    how: confirmationHowEnum().notNull(),
    businessDate: calendarDate().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId),
    inProperty('payment_confirmations_property_fk', t),
    foreignKey({
      name: 'payment_confirmations_payment_fk',
      columns: [t.propertyId, t.paymentId],
      foreignColumns: [payments.propertyId, payments.id],
    }).onDelete('restrict'),
    unique('payment_confirmations_payment_unique').on(t.paymentId),
  ],
)

// Every money command's receipt: a resend with the same key gets the first result; the same key
// with a different command is refused (IDEMPOTENCY_CONFLICT).
export const folioCommands = pgTable(
  'folio_commands',
  {
    id: id(),
    organizationId: organizationId(),
    propertyId: uuid().notNull(),
    idempotencyKey: uuid().notNull(),
    kind: text().notNull(),
    requestHash: text().notNull(),
    result: jsonb().notNull(),
    byMemberId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('folio_commands_key_unique').on(t.organizationId, t.idempotencyKey),
    index().on(t.organizationId, t.propertyId),
  ],
)
