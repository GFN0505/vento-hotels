// Folios, postings, payments, deposits and check-out (spec: docs/specs/stage-1-folios-and-payments.md).
// Behind the front_desk feature. Every procedure takes the stay, folio, payment or hotel; nothing
// carries an organizationId, and the server never trusts a figure the client works out (tax lines,
// FX rates, balances): it computes its own under its locks. Payments and their postings are made
// with client ids and an idempotency key, so a double press or an offline resend gives one result.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { creditStatusSchema, lpoNumberSchema, routingSchema } from '../corporate.ts'
import { calendarDateSchema } from '../dates.ts'
import {
  accountLast4Schema,
  deskChargeCodeSchema,
  folioLetterSchema,
  folioReasonSchema,
  payerNameSchema,
  paymentRowMethodSchema,
  paymentTakeMethodSchema,
} from '../folios.ts'
import { fxCurrencySchema, fxRateValueSchema, fxSourceSchema } from '../fx.ts'
import { idSchema } from '../ids.ts'
import { amountSchema, dec } from '../money.ts'
import { pageSchema } from '../pagination.ts'
import { FEE_PAYERS, PROVIDER_MODES } from '../paystack.ts'
import { taxBreakdownSchema } from '../taxes.ts'
import { paymentRequestViewSchema } from './paystack.ts'

// `data.code` on errors from these procedures, so the web app can react; the message is always fit
// to show. Brick 5's approval codes and brick 6's RESERVATION_CHANGED come back too.
export const FOLIO_ERROR_CODES = [
  'NO_OPEN_SHIFT',
  'SHIFT_NOT_OPEN',
  'NOT_YOUR_SHIFT',
  'FOLIO_SETTLED',
  'FOLIO_NOT_FOUND',
  'FOLIO_LIMIT',
  'ALREADY_REVERSED',
  'NOT_SAME_DAY',
  'NOT_YOUR_POSTING',
  'CANT_VOID_ROOM_NIGHT',
  'UNDO_EXPIRED',
  'REFERENCE_USED',
  'REFERENCE_INVALID',
  'TENDERED_BELOW_AMOUNT', // P3-10: naira cash handed over below what it pays
  'TERMINAL_ARCHIVED',
  'NOTHING_LEFT_TO_PAY',
  'METHOD_OFF',
  'FX_RATE_MISSING',
  'MARKET_REASON_REQUIRED',
  'REFUND_OVER_CREDIT',
  'REFUND_OVER_LIMIT', // data: { canAsk, limit, value }
  'VOID_NEEDS_APPROVAL', // data: { correction }
  'SELF_CONFIRM',
  'TRANSFER_NOT_CONFIRMED', // data: { paymentIds }
  'BALANCE_NOT_ZERO',
  'NOT_DUE_OUT',
  'REVERSE_NOT_SAME_DAY',
  'ROOM_OCCUPIED',
  'SELF_REVERSE',
  'TAXES_NOT_SET_UP',
  'MOVE_OTHER_STAY',
  'PAY_LATER_REASON_REQUIRED',
  'IDEMPOTENCY_CONFLICT',
  // Brick 12: company folios, routing and settling to the city ledger.
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_ARCHIVED',
  'NOT_A_COMPANY_FOLIO',
  'NO_CREDIT',
  'CITY_LEDGER_OFF',
  'CREDIT_LIMIT_EXCEEDED', // data: { limit, exposure, overBy, canAsk }
  'CREDIT_REASON_REQUIRED',
  'NOTHING_TO_SETTLE',
  'CANT_VOID_CITY_LEDGER',
  'ROUTING_REASON_REQUIRED',
  'LATE_CHECK_OUT_BELOW_RULE',
  'WRONG_HOTEL',
  'PROPERTY_NOT_FOUND',
  'PROPERTY_ARCHIVED',
  'FEATURE_OFF',
] as const
export type FolioErrorCode = (typeof FOLIO_ERROR_CODES)[number]

const amount = z.string()
const at = z.iso.datetime()
const tenderCurrency = z.enum(['NGN', 'USD', 'GBP', 'EUR'])

// Positive, up to numeric(14,2).
// Up to ₦9,999,999,999.99: numeric(14,2) with room for a folio's sum.
const positiveAmount = amountSchema
  .refine((value) => !value.startsWith('-') && value !== '0.00', 'Enter an amount above ₦0.00.')
  .refine((value) => value.length <= 13, 'That amount is too large. Check it.')

export const taxLineViewSchema = z.object({
  kind: z.enum(['vat', 'state_tax', 'service_charge']),
  name: z.string(),
  ratePercent: z.string(),
  amount,
})
export type TaxLineView = z.infer<typeof taxLineViewSchema>

export const paymentViewSchema = z.object({
  id: idSchema,
  method: paymentRowMethodSchema,
  direction: z.enum(['in', 'out']),
  currency: tenderCurrency,
  // In `currency`.
  amount,
  fx: z.object({ rate: z.string(), source: fxSourceSchema, date: calendarDateSchema }).nullable(),
  amountNgn: amount,
  changeNgn: amount,
  // "Moniepoint · Desk 1", "Zenith Bank ••••4471"
  terminalLabel: z.string().nullable(),
  accountLabel: z.string().nullable(),
  // Masked ("100004…1234"); RRNs are short enough to show whole.
  reference: z.string().nullable(),
  senderName: z.string().nullable(),
  // "Bank transfer to guest": the guest's bank and account's last 4.
  guestAccount: z.string().nullable(),
  shiftNumber: z.number().int().nullable(),
  // Null for a payment on the booking site (Stage 4 brick 2): no person, "Booking site" by name.
  byMemberId: idSchema.nullable(),
  byName: z.string(),
  at,
  businessDate: calendarDateSchema,
  // Bank transfers in: null otherwise.
  transfer: z
    .object({
      confirmed: z.boolean(),
      byName: z.string().nullable(),
      at: at.nullable(),
    })
    .nullable(),
  voided: z.boolean(),
  deposit: z.boolean(),
  // Tied to a bank or terminal line (brick 11): "Matched · Zenith ••••4471 · 25 Nov",
  // "Matched · Moniepoint report 24 Nov". A matched transfer counts as confirmed.
  match: z.object({ words: z.string() }).nullable(),
  // A city ledger settlement: its invoice ("Payment · City ledger · Acme Energy Ltd · Invoice
  // KHL-000119").
  invoice: z
    .object({ id: idSchema, number: z.string(), accountName: z.string(), void: z.boolean() })
    .nullable(),
  // Recorded after Paystack verified it (brick 11b): "Paystack transfer", "Paystack card · Visa
  // ••••4081", the guest's fee (never on the folio), what Paystack received, and the flags.
  paystack: z
    .object({
      words: z.string(),
      channel: z.enum(['bank_transfer', 'card']),
      guestFee: amount,
      gross: amount,
      differed: z.boolean(),
      late: z.boolean(),
    })
    .nullable(),
})
export type PaymentView = z.infer<typeof paymentViewSchema>

export const postingViewSchema = z.object({
  id: idSchema,
  kind: z.enum(['charge', 'payment', 'refund', 'reversal']),
  chargeCode: z.string().nullable(),
  // "Laundry · LDR-1882", "Room night · 22 Nov", "Payment · POS terminal · Moniepoint · Desk 1"
  description: z.string(),
  department: z.string().nullable(),
  businessDate: calendarDateSchema,
  serviceDate: calendarDateSchema.nullable(),
  qty: z.number().int().nullable(),
  // Signed, naira.
  gross: amount,
  net: amount,
  rounding: amount,
  taxLines: z.array(taxLineViewSchema),
  reference: z.string().nullable(),
  byName: z.string(),
  at,
  reason: z.string().nullable(),
  source: z.string(),
  reversalKind: z.enum(['undo', 'void', 'correction', 'move']).nullable(),
  reversesId: idSchema.nullable(),
  // Set on a reversed original: who reversed it, when, why.
  reversedBy: z
    .object({
      kind: z.enum(['undo', 'void', 'correction', 'move']),
      byName: z.string(),
      at,
      reason: z.string().nullable(),
    })
    .nullable(),
  // "Moved to Folio B" / "Moved from Folio A"
  moveNote: z.string().nullable(),
  payment: paymentViewSchema.nullable(),
  // What this reader may do with the row.
  actions: z.object({
    // Seconds of Undo left (the poster only), 0 when gone.
    undoSeconds: z.number().int(),
    void: z.enum(['void', 'correct', 'ask']).nullable(),
    move: z.boolean(),
    confirm: z.enum(['confirm', 'ask']).nullable(),
  }),
  // Why Void isn't offered ("Shift 1 was counted at 14:46. Refund the guest instead.").
  voidBlocked: z.string().nullable(),
})
export type PostingView = z.infer<typeof postingViewSchema>

// A company folio's account and its credit line (brick 12): "Acme Energy Ltd · CL-0001 · Credit
// used ₦4,420,000.00 of ₦15,000,000.00". `used` is the group-wide exposure without this folio's own
// bill; accounts without credit show "Rates only".
export const folioCompanySchema = z.object({
  accountId: idSchema,
  number: z.string(),
  name: z.string(),
  archived: z.boolean(),
  limit: amount,
  used: amount,
  status: creditStatusSchema,
})
export type FolioCompany = z.infer<typeof folioCompanySchema>

export const folioSummarySchema = z.object({
  // Null for Folio A before its first posting.
  id: idSchema.nullable(),
  letter: folioLetterSchema,
  payerName: z.string().nullable(),
  label: z.string(),
  number: z.string(),
  status: z.enum(['open', 'settled', 'closed']),
  balance: amount,
  charges: amount,
  payments: amount,
  // Totals per tax over the folio's charges, in bill order.
  taxes: z.array(z.object({ name: z.string(), kind: z.string(), amount })),
  settledAt: at.nullable(),
  // Folio B linked to a corporate account.
  company: folioCompanySchema.nullable(),
  // The folio's active (or voided) invoice once settled to the city ledger.
  invoice: z
    .object({
      id: idSchema,
      number: z.string(),
      status: z.enum(['issued', 'void']),
      amount,
      accountName: z.string(),
    })
    .nullable(),
  // Transfers on this folio not yet confirmed in the bank.
  unconfirmed: z.array(
    z.object({
      paymentId: idSchema,
      amount,
      reference: z.string().nullable(),
      byName: z.string(),
      byMemberId: idSchema.nullable(),
      businessDate: calendarDateSchema,
    }),
  ),
})
export type FolioSummary = z.infer<typeof folioSummarySchema>

export const folioStaySchema = z.object({
  id: idSchema,
  reservationId: idSchema,
  number: z.string(),
  guestName: z.string(),
  roomNumber: z.string().nullable(),
  roomTypeName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  nights: z.number().int(),
  status: z.enum(['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']),
  version: z.number().int(),
  // Derived from routing: B when Folio B pays room nights or everything.
  roomNightsFolio: folioLetterSchema,
  // What Folio B pays (brick 12) and the corporate account the stay is billed to.
  routing: routingSchema,
  // Stage 3 brick 6: whether restaurant and bar bills may be posted to this stay's room.
  roomChargesAllowed: z.boolean().default(true),
  roomChargesReason: z.string().nullable().default(null),
  billTo: z.object({ accountId: idSchema, number: z.string(), name: z.string() }).nullable(),
  checkedOut: z.object({ at, byName: z.string(), byMemberId: idSchema }).nullable(),
  // A group's room (brick 14): the group, and where its master folio lives (its first stay), if any.
  group: z.object({ name: z.string(), masterStayId: idSchema.nullable() }).nullable().optional(),
})
export type FolioStay = z.infer<typeof folioStaySchema>

export const folioHotelSchema = z.object({
  id: idSchema,
  name: z.string(),
  entityName: z.string(),
  businessDate: calendarDateSchema,
  timeZone: z.string(),
  archived: z.boolean(),
})

export const folioPageSchema = z.object({
  hotel: folioHotelSchema,
  stay: folioStaySchema,
  folios: z.array(folioSummarySchema),
  letter: folioLetterSchema,
  postings: pageSchema(postingViewSchema),
  // Reversed postings and their reversals, hidden unless asked for.
  voids: z.number().int(),
  // Room nights not yet posted (until night audit, brick 13): posted at check-out.
  unposted: z.object({
    nights: z.array(z.object({ date: calendarDateSchema, gross: amount })),
    total: amount,
  }),
  dueAtCheckOut: amount,
  can: z.object({
    post: z.boolean(),
    take: z.boolean(),
    refund: z.boolean(),
    checkOut: z.boolean(),
    reverseCheckOut: z.boolean(),
    forfeit: z.boolean(),
    auditTrail: z.boolean(),
  }),
  // Why posting or taking payments isn't possible now, or null.
  postBlocked: z.string().nullable(),
  // This folio's Paystack request: the waiting one, or the latest that ended without a payment on
  // the business date (brick 11b).
  paymentRequest: paymentRequestViewSchema.nullable(),
})
export type FolioPage = z.infer<typeof folioPageSchema>

export const folioTargetSchema = z.object({ stayId: idSchema, letter: folioLetterSchema })

export const getFolioSchema = z.object({
  stayId: idSchema,
  letter: folioLetterSchema.default('A'),
  showVoids: z.boolean().default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(100),
})
export type GetFolioInput = z.input<typeof getFolioSchema>

export const chargeInputSchema = folioTargetSchema.extend({
  idempotencyKey: z.uuidv7(),
  id: z.uuidv7(),
  chargeCode: deskChargeCodeSchema,
  qty: z.number().int().min(1, 'Enter 1 to 99.').max(99, 'Enter 1 to 99.'),
  unitGross: positiveAmount,
  description: z.string().trim().max(80, 'Use 80 characters or fewer.').optional(),
  reference: z.string().trim().max(30, 'Use 30 characters or fewer.').optional(),
  // Why a late check-out is charged below the hotel's rule (steps-to-cut 5 review): required then,
  // and the charge is on the owner's report as a discount.
  reason: folioReasonSchema.optional(),
})
export type ChargeInput = z.input<typeof chargeInputSchema>

export const quoteChargeSchema = z.object({
  propertyId: idSchema,
  chargeCode: deskChargeCodeSchema,
  qty: z.number().int().min(1).max(99),
  unitGross: positiveAmount,
})

export const voidInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  postingId: idSchema,
  reason: folioReasonSchema,
  approvalId: idSchema.optional(),
})
export type VoidInput = z.input<typeof voidInputSchema>

export const moveInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  postingIds: z.array(idSchema).min(1).max(100),
  toLetter: folioLetterSchema,
  reason: folioReasonSchema,
})
export type MoveInput = z.input<typeof moveInputSchema>

export const paymentLineSchema = z.object({
  // The payment's id, made on the device.
  id: z.uuidv7(),
  method: paymentTakeMethodSchema,
  currency: tenderCurrency.default('NGN'),
  // In `currency`: for foreign cash, the notes handed over.
  amount: positiveAmount,
  posTerminalId: idSchema.optional(),
  // Transfer session reference or RRN.
  reference: z.string().trim().max(60).optional(),
  senderName: z.string().trim().max(80).optional(),
  fxSource: fxSourceSchema.default('cbn'),
  marketReason: z.string().trim().max(200).optional(),
  // Round 2 N1: foreign cash only, the naira this line is meant to pay on the folio; what the notes
  // are worth above it (at the server's rate) is change. The server never applies more than is due
  // on its own figures, so this can't make credit. Left out (a payment queued before this): the
  // folio's balance, as before.
  coverNgn: amountSchema
    .refine((value) => dec(value).greaterThan(0), 'Enter an amount over ₦0.00.')
    .refine((value) => value.length <= 13, 'That amount is too large. Check it.')
    .optional(),
  // Set only by the person choosing Keep as credit: all the notes are worth stays on the folio.
  keepAsCredit: z.boolean().optional(),
  // Naira cash only (bug report P3-10): what the guest handed over, when the desk typed it. Never
  // below `amount`; the server keeps tendered − amount as the change given from the drawer, so the
  // posting can show both. Left out: nothing is recorded about change, as before.
  tenderedNgn: positiveAmount.optional(),
})
export type PaymentLineInput = z.input<typeof paymentLineSchema>

export const takePaymentSchema = folioTargetSchema.extend({
  idempotencyKey: z.uuidv7(),
  lines: z.array(paymentLineSchema).min(1).max(3),
  // When it happened on the device, and the business date it thought it was (offline sync).
  occurredAt: at,
  businessDate: calendarDateSchema,
})
export type TakePaymentInput = z.input<typeof takePaymentSchema>

export const takenSchema = z.object({
  payments: z.array(paymentViewSchema),
  folioId: idSchema,
  balance: amount,
  // When the server's FX rate or business date differed from the device's ("The rate changed…").
  notes: z.array(z.string()),
})
export type Taken = z.infer<typeof takenSchema>

export const refundInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  id: z.uuidv7(),
  folioId: idSchema,
  originalPaymentId: idSchema.nullable(),
  amount: positiveAmount,
  method: z.enum(['cash', 'bank_transfer']),
  guestBank: z.string().trim().max(60).optional(),
  guestAccountLast4: accountLast4Schema.optional(),
  guestAccountName: z.string().trim().max(120).optional(),
  reference: z.string().trim().max(60).optional(),
  reason: folioReasonSchema,
  approvalId: idSchema.optional(),
})
export type RefundInput = z.input<typeof refundInputSchema>

export const paymentOptionsSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema }),
  // The person's own open shift here, or where it is open instead.
  shift: z.object({ id: idSchema, number: z.number().int(), drawerName: z.string() }).nullable(),
  shiftElsewhere: z.object({ number: z.number().int(), hotelName: z.string() }).nullable(),
  cash: z.object({ on: z.boolean(), foreign: z.array(fxCurrencySchema) }),
  transfer: z.object({
    on: z.boolean(),
    // The hotel's guest transfer account and the company's foreign accounts.
    accounts: z.array(z.object({ currency: tenderCurrency, label: z.string() })),
  }),
  pos: z.object({
    on: z.boolean(),
    terminals: z.array(z.object({ id: idSchema, label: z.string(), atMyDrawer: z.boolean() })),
  }),
  fx: z.array(
    z.object({
      currency: fxCurrencySchema,
      cbn: z
        .object({ rate: z.string(), date: calendarDateSchema, ageDays: z.number().int() })
        .nullable(),
      market: z.object({ rate: z.string(), date: calendarDateSchema }).nullable(),
    }),
  ),
  // The owning company's Paystack (brick 11b): Bank transfer and Card use it when set. `blocked`
  // says why it can't be used here now (test mode at a live hotel).
  paystack: z
    .object({
      mode: z.enum(PROVIDER_MODES),
      demo: z.boolean(),
      businessName: z.string(),
      feePayer: z.enum(FEE_PAYERS),
      rate: z.object({
        percent: z.string(),
        flat: amount,
        flatWaivedBelow: amount,
        cap: amount,
      }),
      minimum: amount,
      blocked: z.string().nullable(),
    })
    .nullable(),
})
export type PaymentOptions = z.infer<typeof paymentOptionsSchema>

export const depositRowSchema = z.object({
  folioId: idSchema,
  stayId: idSchema,
  reservationId: idSchema,
  number: z.string(),
  guestName: z.string(),
  arrival: calendarDateSchema,
  status: z.enum(['confirmed', 'cancelled', 'no_show', 'checked_out']),
  endedOn: calendarDateSchema.nullable(),
  // Positive: what the guest has with the hotel.
  held: amount,
  paidBy: z.string(),
  notConfirmed: z.boolean(),
  ageDays: z.number().int(),
  needsDecision: z.boolean(),
})
export type DepositRow = z.infer<typeof depositRowSchema>

export const depositsListSchema = pageSchema(depositRowSchema).extend({
  hotel: z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema }),
  stats: z.object({
    held: amount,
    count: z.number().int(),
    recent: amount,
    aging: amount,
    old: amount,
    needsDecision: z.number().int(),
  }),
  can: z.object({ refund: z.boolean(), forfeit: z.boolean() }),
})
export type DepositsList = z.infer<typeof depositsListSchema>

export const addFolioBSchema = z
  .object({
    stayId: idSchema,
    payerName: payerNameSchema.optional(),
    corporateAccountId: idSchema.optional(),
  })
  .refine((input) => Boolean(input.payerName) !== Boolean(input.corporateAccountId), {
    message: 'Pick a corporate account or type who pays.',
    path: ['payerName'],
  })
export type AddFolioBInput = z.input<typeof addFolioBSchema>

export const setRoutingSchema = z.object({
  stayId: idSchema,
  routing: routingSchema,
  reason: z.string().trim().min(3, 'Say why, in a few words').max(200).optional(),
})
// The desk's switch per stay (Stage 3 brick 6): off needs a reason; on never does.
export const setRoomChargesSchema = z.object({
  stayId: idSchema,
  allowed: z.boolean(),
  reason: z.string().trim().min(3, 'Say why, in a few words').max(200).optional(),
})
export type SetRoomChargesInput = z.input<typeof setRoomChargesSchema>
export type SetRoutingInput = z.input<typeof setRoutingSchema>

// The city ledger's credit check as the settler sees it (brick 12): exposure = what the account
// owes with every company + in-house charges on its other open company folios + this bill.
export const creditCheckSchema = z.object({
  accountId: idSchema,
  accountName: z.string(),
  accountNumber: z.string(),
  limit: amount,
  owes: amount,
  inHouse: amount,
  thisBill: amount,
  exposure: amount,
  // limit − exposure (negative when over).
  left: amount,
  overBy: amount.nullable(),
  status: creditStatusSchema,
  // Over the limit: the settler acts with a reason ('exceed'), or must ask ('ask').
  over: z.enum(['exceed', 'ask']).nullable(),
})
export type CreditCheck = z.infer<typeof creditCheckSchema>

// Settle to city ledger for a folio: offered (with the check), or why not ("Acme Energy Ltd has no
// credit. Take payment.").
export const settleOptionSchema = z.object({
  available: z.boolean(),
  blocked: z.string().nullable(),
  check: creditCheckSchema.nullable(),
})
export type SettleOption = z.infer<typeof settleOptionSchema>

export const cityLedgerChoiceSchema = z.object({
  folioId: idSchema,
  lpoNumber: lpoNumberSchema.optional(),
  // Required over the limit.
  reason: z.string().trim().min(3, 'Say why, in a few words').max(200).optional(),
  approvalId: idSchema.optional(),
})

export const issuedInvoiceSchema = z.object({
  id: idSchema,
  number: z.string(),
  accountName: z.string(),
  amount,
})
export type IssuedInvoice = z.infer<typeof issuedInvoiceSchema>

export const checkOutFolioSchema = z.object({
  letter: folioLetterSchema,
  label: z.string(),
  id: idSchema.nullable(),
  // After the room nights to post.
  balance: amount,
  unconfirmed: folioSummarySchema.shape.unconfirmed,
  // A company folio (brick 12): Settle to city ledger, the default when available.
  cityLedger: settleOptionSchema.nullable(),
})

export const checkOutPrepSchema = z.object({
  stay: folioStaySchema,
  hotel: folioHotelSchema,
  nights: z.array(z.object({ date: calendarDateSchema, gross: amount })),
  nightsTotal: amount,
  folios: z.array(checkOutFolioSchema),
  // Departure after the business date: the nights released, and any late-change penalty.
  early: z
    .object({
      released: z.array(calendarDateSchema),
      penalty: z.object({ amount, label: z.string() }).nullable(),
    })
    .nullable(),
  // What stops the check-out now, in words; empty = ready.
  blockers: z.array(z.string()),
  // Transfers to confirm first.
  unconfirmed: folioSummarySchema.shape.unconfirmed,
})
export type CheckOutPrep = z.infer<typeof checkOutPrepSchema>

export const checkOutInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  stayId: idSchema,
  version: z.number().int().min(1),
  durationSeconds: z.number().int().min(0).max(86_400).optional(),
  // Settle the company folio's whole balance to the city ledger in the same transaction.
  cityLedger: cityLedgerChoiceSchema.optional(),
})
export type CheckOutInput = z.input<typeof checkOutInputSchema>

export const checkedOutSchema = z.object({
  stayId: idSchema,
  guestName: z.string(),
  roomNumber: z.string(),
  nightsPosted: z.number().int(),
  early: z.boolean(),
  invoice: issuedInvoiceSchema.nullable(),
})
export type CheckedOut = z.infer<typeof checkedOutSchema>

export const folioPrintSchema = z.object({
  hotel: z.object({
    name: z.string(),
    address: z.string().nullable(),
    entityName: z.string(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
  }),
  guestName: z.string(),
  number: z.string(),
  roomNumber: z.string().nullable(),
  roomTypeName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  nights: z.number().int(),
  folioLabel: z.string(),
  postings: z.array(postingViewSchema),
  charges: amount,
  payments: amount,
  taxes: folioSummarySchema.shape.taxes,
  balance: amount,
  printedAt: at,
  printedBy: z.string(),
  deviceName: z.string().nullable(),
  timeZone: z.string(),
})
export type FolioPrint = z.infer<typeof folioPrintSchema>

// payments.receipt (bug report P3-9): what the 80mm payment receipt prints, from the server's
// records, with its copy number (1 is the original; later prints say "REPRINT · copy n").
export const paymentReceiptInputSchema = z.object({
  // One press prints the payments taken together (a split), all on one folio.
  paymentIds: z.array(idSchema).min(1).max(3),
})
export const paymentReceiptSchema = z.object({
  hotel: z.object({
    name: z.string(),
    address: z.string().nullable(),
    entityName: z.string(),
    tin: z.string().nullable(),
  }),
  guestName: z.string(),
  roomNumber: z.string().nullable(),
  reservationNumber: z.string(),
  folioLetter: folioLetterSchema,
  payments: z.array(paymentViewSchema),
  // Naira on the folio, summed over payments in that still stand.
  total: amount,
  copy: z.number().int().min(1),
  businessDate: calendarDateSchema,
  printedAt: at,
  printedBy: z.string(),
  deviceName: z.string().nullable(),
  timeZone: z.string(),
})
export type PaymentReceipt = z.infer<typeof paymentReceiptSchema>

export const foliosContract = {
  folios: {
    get: oc.input(getFolioSchema).output(folioPageSchema),
    // A cheap stamp that changes whenever the stay's folios do (a posting, a confirmation, a
    // check-out): what the folio page and the check-out sheet poll, as a background read that
    // doesn't keep a shared PC's PIN session awake.
    watch: oc.input(z.object({ stayId: idSchema })).output(z.object({ stamp: z.string() })),
    // Folio B for another payer by name, or a company folio linked to a corporate account.
    addB: oc.input(addFolioBSchema).output(folioSummarySchema),
    setPayer: oc
      .input(z.object({ folioId: idSchema, payerName: payerNameSchema }))
      .output(folioSummarySchema),
    // What Folio B pays; a reason while the guest is in house.
    setRouting: oc.input(setRoutingSchema).output(folioStaySchema),
    // Room charges allowed: the one switch per stay for restaurant and bar bills posted to the room.
    setRoomCharges: oc.input(setRoomChargesSchema).output(folioStaySchema),
    print: oc.input(folioTargetSchema).output(folioPrintSchema),
  },
  postings: {
    quote: oc.input(quoteChargeSchema).output(taxBreakdownSchema),
    charge: oc.input(chargeInputSchema).output(postingViewSchema),
    undo: oc
      .input(z.object({ idempotencyKey: z.uuidv7(), postingId: idSchema }))
      .output(postingViewSchema),
    void: oc.input(voidInputSchema).output(postingViewSchema),
    move: oc.input(moveInputSchema).output(z.object({ moved: z.number().int() })),
  },
  payments: {
    options: oc.input(z.object({ propertyId: idSchema })).output(paymentOptionsSchema),
    take: oc.input(takePaymentSchema).output(takenSchema),
    void: oc
      .input(
        z.object({
          idempotencyKey: z.uuidv7(),
          paymentId: idSchema,
          reason: folioReasonSchema,
          approvalId: idSchema.optional(),
        }),
      )
      .output(postingViewSchema),
    confirmTransfer: oc
      .input(
        z.object({
          idempotencyKey: z.uuidv7(),
          paymentId: idSchema,
          approvalId: idSchema.optional(),
        }),
      )
      .output(paymentViewSchema),
    refund: oc.input(refundInputSchema).output(paymentViewSchema),
    // The 80mm receipt for payments on one folio; records payment.receipt_printed with its copy.
    receipt: oc.input(paymentReceiptInputSchema).output(paymentReceiptSchema),
  },
  deposits: {
    list: oc
      .input(
        z.object({
          propertyId: idSchema,
          segment: z.enum(['all', 'decision']).default('all'),
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(50),
        }),
      )
      .output(depositsListSchema),
    forfeit: oc
      .input(z.object({ idempotencyKey: z.uuidv7(), folioId: idSchema, reason: folioReasonSchema }))
      .output(postingViewSchema),
  },
  checkOut: {
    prepare: oc.input(z.object({ stayId: idSchema })).output(checkOutPrepSchema),
    checkOut: oc.input(checkOutInputSchema).output(checkedOutSchema),
    reverse: oc
      .input(z.object({ idempotencyKey: z.uuidv7(), stayId: idSchema, reason: folioReasonSchema }))
      .output(folioStaySchema),
  },
}

// A market FX rate, entered by finance with a reason (brick 3 Decision 3, brick 10).
export const enterMarketRateSchema = z.object({
  currency: fxCurrencySchema,
  rateDate: calendarDateSchema,
  rate: fxRateValueSchema,
  reason: folioReasonSchema,
  // D51: finance checked a rate far from the CBN rate (FX_MARKET_FAR) and saves it anyway.
  confirmedFar: z.boolean().default(false),
})
