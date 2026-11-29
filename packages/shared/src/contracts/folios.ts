// Folios, postings, payments, deposits and check-out (spec: docs/specs/stage-1-folios-and-payments.md).
// Behind the front_desk feature. Every procedure takes the stay, folio, payment or hotel; nothing
// carries an organizationId, and the server never trusts a figure the client works out (tax lines,
// FX rates, balances): it computes its own under its locks. Payments and their postings are made
// with client ids and an idempotency key, so a double press or an offline resend gives one result.
import { oc } from '@orpc/contract'
import { z } from 'zod'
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
import { amountSchema } from '../money.ts'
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
  'TERMINAL_ARCHIVED',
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
  byMemberId: idSchema,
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
  // Transfers on this folio not yet confirmed in the bank.
  unconfirmed: z.array(
    z.object({
      paymentId: idSchema,
      amount,
      reference: z.string().nullable(),
      byName: z.string(),
      byMemberId: idSchema,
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
  roomNightsFolio: folioLetterSchema,
  checkedOut: z.object({ at, byName: z.string(), byMemberId: idSchema }).nullable(),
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

export const checkOutFolioSchema = z.object({
  letter: folioLetterSchema,
  label: z.string(),
  id: idSchema.nullable(),
  // After the room nights to post.
  balance: amount,
  unconfirmed: folioSummarySchema.shape.unconfirmed,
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
})
export type CheckOutInput = z.input<typeof checkOutInputSchema>

export const checkedOutSchema = z.object({
  stayId: idSchema,
  guestName: z.string(),
  roomNumber: z.string(),
  nightsPosted: z.number().int(),
  early: z.boolean(),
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

export const foliosContract = {
  folios: {
    get: oc.input(getFolioSchema).output(folioPageSchema),
    // A cheap stamp that changes whenever the stay's folios do (a posting, a confirmation, a
    // check-out): what the folio page and the check-out sheet poll, as a background read that
    // doesn't keep a shared PC's PIN session awake.
    watch: oc.input(z.object({ stayId: idSchema })).output(z.object({ stamp: z.string() })),
    addB: oc
      .input(z.object({ stayId: idSchema, payerName: payerNameSchema }))
      .output(folioSummarySchema),
    setPayer: oc
      .input(z.object({ folioId: idSchema, payerName: payerNameSchema }))
      .output(folioSummarySchema),
    setRoomNightsFolio: oc
      .input(z.object({ stayId: idSchema, letter: folioLetterSchema }))
      .output(folioStaySchema),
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
})
