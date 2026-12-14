// Payment matching and statement imports (spec: docs/specs/stage-1-payment-matching.md). A hotel
// page under Cash, behind the front_desk feature. Reads need `payment.match` or `leakage.view`;
// writes need `payment.match`; importing needs a personal sign-in. Every list is server-paginated.
// Nothing carries an organizationId: the server takes it from the session.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { CONFIDENCES, MATCH_HOWS, MATCH_RULES, SET_ASIDE_CATEGORIES } from '../matching.ts'
import { pageSchema } from '../pagination.ts'
import { importKindSchema, statementMappingSchema } from '../statements.ts'

export const MATCHING_ERROR_CODES = [
  'LINE_ALREADY_MATCHED',
  'PAYMENT_ALREADY_MATCHED',
  'PAYMENT_VOIDED',
  'PAYMENT_MATCHED',
  'SELF_MATCH',
  'AMOUNTS_DIFFER',
  'WRONG_ACCOUNT',
  'TOO_MANY_LINES',
  'OUT_OF_WINDOW_REASON_REQUIRED',
  'REASON_REQUIRED',
  'NOT_MATCHED',
  'UNDO_EXPIRED',
  'SETTLEMENT_TAKEN',
  'IMPORT_FILE_TYPE',
  'IMPORT_TOO_LARGE',
  'IMPORT_EMPTY',
  'IMPORT_COLUMNS_REQUIRED',
  'IMPORT_HAS_PROBLEMS',
  'IMPORT_UNDO_BLOCKED',
  'IMPORT_UNDO_EXPIRED',
  'IMPORT_NOTHING_NEW',
  'IMPORT_NO_STORAGE',
  'IMPORT_NOT_FOUND',
  'LINE_NOT_FOUND',
  'PAYMENT_NOT_FOUND',
  'PIN_SESSION_NOT_ALLOWED',
  'IDEMPOTENCY_CONFLICT',
  'PROPERTY_NOT_FOUND',
  'PROPERTY_ARCHIVED',
  'FEATURE_OFF',
] as const
export type MatchingErrorCode = (typeof MATCHING_ERROR_CODES)[number]

const amount = z.string()
const at = z.iso.datetime()
const hotel = { propertyId: idSchema }
const key = { idempotencyKey: z.uuidv7() }
const reason = z.string().trim().min(5, 'Add a reason.').max(200)
const search = z.string().trim().max(60).optional()
const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
}

export const confidenceSchema = z.enum(CONFIDENCES)
export const setAsideCategorySchema = z.enum(SET_ASIDE_CATEGORIES)

// The best pairing for a row, worked out when the queue loads (never stored; Match re-checks).
export const suggestionSchema = z.object({
  confidence: confidenceSchema,
  // "Mrs Claire Dubois · Folio B · ₦300,000.00 with 1 other line (₦100,000.00)"
  words: z.string(),
  // Facts without a button: "needs another manager: …", "RRN … matches …, but this line is …".
  note: z.string().nullable(),
  paymentId: idSchema.nullable(),
  lineIds: z.array(idSchema),
  // False when the reader may not accept it (a payment they took, or no `payment.match`).
  canAccept: z.boolean(),
})
export type Suggestion = z.infer<typeof suggestionSchema>

export const statementLineViewSchema = z.object({
  id: idSchema,
  kind: z.enum(['bank', 'terminal']),
  date: calendarDateSchema,
  time: z.string().nullable(),
  // "Transfer · OKAFOR NGOZI C", "POS · Moniepoint · Calabash"
  from: z.string(),
  narration: z.string(),
  reference: z.string().nullable(),
  rrn: z.string().nullable(),
  // "Zenith ••••4471", "Moniepoint · Calabash"
  account: z.string(),
  currency: z.string(),
  amount,
  fee: amount.nullable(),
  settledAmount: amount.nullable(),
  status: z.enum(['unmatched', 'matched', 'set_aside', 'undone']),
  ageDays: z.number().int(),
  ageWords: z.string(),
  over: z.boolean(),
  // Other hotels that use the account ("Shared with Kora Ikeja GRA").
  sharedWith: z.array(z.string()),
  suggestion: suggestionSchema.nullable(),
  // Brick 12: an unmatched naira line that looks like a company's transfer ("Suggested: City ledger ·
  // Acme Energy Ltd · invoice number"); never received by itself. Null without
  // `city_ledger.receive` or access to every hotel of the line's company.
  cityLedger: z
    .object({
      accountId: idSchema,
      name: z.string(),
      number: z.string(),
      reason: z.enum(['account_number', 'invoice_number', 'name']),
    })
    .nullable(),
  // The reader may Receive to city ledger from this line (R).
  canReceive: z.boolean(),
})
export type StatementLineView = z.infer<typeof statementLineViewSchema>

export const deskPaymentViewSchema = z.object({
  id: idSchema,
  method: z.enum(['bank_transfer', 'pos_terminal']),
  takenAt: at,
  businessDate: calendarDateSchema,
  // null for a restaurant check's payment (Stage 3 brick 5): no folio to open.
  stayId: idSchema.nullable(),
  reservationId: idSchema.nullable(),
  reservationNumber: z.string(),
  guestName: z.string(),
  folio: z.string(),
  // "Transfer · ref 100004…1235", "POS · Moniepoint · Desk 1 · RRN 412038877191"
  methodWords: z.string(),
  account: z.string().nullable(),
  currency: z.string(),
  amount,
  amountNgn: amount,
  // "≈ ₦486,000.00 at ₦1,620/$, CBN, 24 Nov 2026" for a foreign transfer.
  fxWords: z.string().nullable(),
  takenBy: z.string(),
  takenByMemberId: idSchema,
  // Transfers: "Not confirmed" or "Confirmed by Tunde Bello"; POS: null.
  confirmation: z.string().nullable(),
  ageDays: z.number().int(),
  ageWords: z.string(),
  over: z.boolean(),
  suggestion: suggestionSchema.nullable(),
})
export type DeskPaymentView = z.infer<typeof deskPaymentViewSchema>

export const matchingSummarySchema = z.object({
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    businessDate: calendarDateSchema,
    archived: z.boolean(),
  }),
  linesToMatch: z.number().int(),
  paymentsNotMatched: z.number().int(),
  oldestPaymentDays: z.number().int().nullable(),
  over: z.number().int(),
  matchedToday: z.number().int(),
  flagAfterDays: z.number().int(),
  // No import was ever applied for this hotel's accounts or terminals.
  neverImported: z.boolean(),
  can: z.object({ match: z.boolean(), import: z.boolean() }),
})
export type MatchingSummary = z.infer<typeof matchingSummarySchema>

export const matchLineSchema = z.object({
  id: idSchema,
  date: calendarDateSchema,
  from: z.string(),
  amount,
})

// A row of Matched: a desk payment tied to its lines, or (brick 12, kind city_ledger) a line
// received to a corporate account ("City ledger · Acme Energy Ltd · CL-0001 · received by Kunle
// Ade"): then paymentId and stayId are null, `receipt` is set, and Unmatch isn't offered (Reverse
// receipt is, with a reason).
export const matchViewSchema = z.object({
  id: idSchema,
  paymentId: idSchema.nullable(),
  stayId: idSchema.nullable(),
  kind: z.enum(['transfer', 'pos', 'city_ledger']),
  guestName: z.string(),
  reservationNumber: z.string(),
  // "Mrs Ngozi Okafor's deposit"
  paymentWords: z.string(),
  currency: z.string(),
  amount,
  how: z.enum(MATCH_HOWS),
  rule: z.enum(MATCH_RULES).nullable(),
  // "Automatic · reference", "Accepted", "By hand"
  howWords: z.string(),
  byName: z.string(),
  at,
  businessDate: calendarDateSchema,
  lines: z.array(matchLineSchema),
  unmatched: z.object({ at, byName: z.string(), reason: z.string() }).nullable(),
  // Seconds of Undo left for the person who made it (8 after Match), 0 when gone.
  undoSeconds: z.number().int(),
  canUnmatch: z.boolean(),
  receipt: z
    .object({
      receiptId: idSchema,
      accountId: idSchema,
      accountName: z.string(),
      accountNumber: z.string(),
      canReverse: z.boolean(),
    })
    .nullable(),
})
export type MatchView = z.infer<typeof matchViewSchema>

export const setAsideViewSchema = z.object({
  id: idSchema,
  line: statementLineViewSchema.omit({ suggestion: true }),
  category: setAsideCategorySchema,
  categoryWords: z.string(),
  reason: z.string().nullable(),
  settlement: z
    .object({ terminal: z.string(), date: calendarDateSchema, total: amount })
    .nullable(),
  hotelName: z.string(),
  byName: z.string(),
  auto: z.boolean(),
  at,
  canBringBack: z.boolean(),
})
export type SetAsideView = z.infer<typeof setAsideViewSchema>

export const importErrorSchema = z.object({
  row: z.number().int(),
  field: z.string().nullable(),
  message: z.string(),
})

export const importPreviewLineSchema = z.object({
  row: z.number().int(),
  date: calendarDateSchema,
  from: z.string(),
  reference: z.string().nullable(),
  amount,
})

export const importJobViewSchema = z.object({
  id: idSchema,
  kind: importKindSchema,
  status: z.enum(['uploaded', 'previewed', 'applied', 'undone', 'failed']),
  // "Zenith Bank ••••4471", "Moniepoint report"
  source: z.string(),
  bankAccountId: idSchema.nullable(),
  provider: z.string().nullable(),
  fileName: z.string(),
  at,
  byName: z.string(),
  from: calendarDateSchema.nullable(),
  to: calendarDateSchema.nullable(),
  headers: z.array(z.string()),
  mapping: statementMappingSchema.nullable(),
  // Before the Columns step: the remembered mapping, or guesses from the headers (may be partial).
  proposed: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.null()])).nullable(),
  // The mapping came from the one remembered for this account or provider.
  mappingRemembered: z.boolean(),
  // A mapping was remembered, but this file's headers differ.
  headersChanged: z.boolean(),
  // The same file was already imported for this account or provider.
  duplicateOf: z.object({ at, byName: z.string() }).nullable(),
  counts: z.object({
    rows: z.number().int(),
    credits: z.number().int(),
    // Debits skipped (finance off); `moneyOut`: debits kept as money out (Stage 5 brick 7).
    debits: z.number().int(),
    moneyOut: z.number().int().default(0),
    declined: z.number().int(),
    duplicates: z.number().int(),
    problems: z.number().int(),
  }),
  preview: z.array(importPreviewLineSchema),
  errors: z.array(importErrorSchema),
  result: z
    .object({
      imported: z.number().int(),
      matched: z.number().int(),
      settlements: z.number().int(),
      // Brick 11b: Paystack settlements set aside (not counted in `settlements`).
      paystack: z.number().int().default(0),
      // Stage 5 brick 7: debits imported as money out.
      moneyOut: z.number().int().default(0),
      suggestedLines: z.number().int(),
      suggestedPayments: z.number().int(),
      left: z.number().int(),
    })
    .nullable(),
  canUndo: z.boolean(),
  undoneReason: z.string().nullable(),
})
export type ImportJobView = z.infer<typeof importJobViewSchema>

export const importSourcesSchema = z.object({
  accounts: z.array(
    z.object({
      id: idSchema,
      // "Zenith Bank ••••4471 · NGN · guest transfers, Moniepoint settlements"
      label: z.string(),
      short: z.string(),
      currency: z.string(),
    }),
  ),
  providers: z.array(z.string()),
})
export type ImportSources = z.infer<typeof importSourcesSchema>

export const candidateSchema = z.object({
  confidence: confidenceSchema,
  // The other side: a payment (for a line) or a line (for a payment).
  payment: deskPaymentViewSchema.omit({ suggestion: true }).nullable(),
  line: statementLineViewSchema.omit({ suggestion: true }).nullable(),
  // Lines that go with it in a split suggestion.
  withLineIds: z.array(idSchema),
  daysApart: z.number().int(),
})
export type Candidate = z.infer<typeof candidateSchema>

export const settlementOptionSchema = z.object({
  // A terminal's settled day, or a Paystack settlement (brick 11b: its id in posTerminalId).
  kind: z.enum(['terminal', 'paystack']).default('terminal'),
  posTerminalId: idSchema,
  terminal: z.string(),
  date: calendarDateSchema,
  total: amount,
})
export type SettlementOption = z.infer<typeof settlementOptionSchema>

export const agedItemSchema = z.object({
  // Stage 5 brick 7: `debit`, money out of the bank not matched or posted (bank_debit_unexplained).
  side: z.enum(['payment', 'line', 'debit']),
  id: idSchema,
  // The owner's report line (brick 16).
  words: z.string(),
  amount,
  currency: z.string(),
  days: z.number().int(),
})
export type AgedItem = z.infer<typeof agedItemSchema>

export const matchingSettingsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  live: z.boolean(),
  dateWindowDays: z.number().int(),
  posFeeMaxPercent: z.string(),
  flagAfterDays: z.number().int(),
  canEdit: z.boolean(),
})
export type MatchingSettings = z.infer<typeof matchingSettingsSchema>

export const updateMatchingSettingsSchema = z.object({
  ...hotel,
  dateWindowDays: z.coerce.number().int().min(0, 'From 0 to 7 days.').max(7, 'From 0 to 7 days.'),
  posFeeMaxPercent: z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$/, 'From 0.00% to 5.00%, up to 2 decimals.')
    .refine((value) => Number(value) <= 5, 'From 0.00% to 5.00%, up to 2 decimals.'),
  flagAfterDays: z.coerce.number().int().min(1, 'From 1 to 30 days.').max(30, 'From 1 to 30 days.'),
})
export type UpdateMatchingSettings = z.infer<typeof updateMatchingSettingsSchema>

export const matchInputSchema = z.object({
  ...key,
  ...hotel,
  paymentId: idSchema,
  lineIds: z.array(idSchema).min(1).max(3, 'Pick up to 3 lines.'),
  how: z.enum(['accepted', 'manual']),
  // Only when a line is outside the date window.
  reason: reason.optional(),
})
export type MatchInput = z.infer<typeof matchInputSchema>

export const setAsideInputSchema = z.object({
  ...key,
  ...hotel,
  lineId: idSchema,
  category: setAsideCategorySchema,
  posTerminalId: idSchema.optional(),
  settlementDate: calendarDateSchema.optional(),
  reason: reason.optional(),
})
export type SetAsideInput = z.infer<typeof setAsideInputSchema>

export const createImportSchema = z.object({
  ...hotel,
  kind: importKindSchema,
  bankAccountId: idSchema.optional(),
  provider: z.string().trim().min(2).max(60).optional(),
  fileName: z.string().trim().min(1).max(200),
  // The file, base64 (up to 5 MB before encoding).
  content: z
    .string()
    .min(1)
    .max(7 * 1024 * 1024),
})
export type CreateImportInput = z.infer<typeof createImportSchema>

const listed = <T extends z.ZodType>(item: T) => pageSchema(item)

export const matchingContract = {
  matching: {
    summary: oc.input(z.object(hotel)).output(matchingSummarySchema),
    lines: {
      list: oc
        .input(z.object({ ...hotel, ...page, search }))
        .output(listed(statementLineViewSchema)),
    },
    payments: {
      list: oc.input(z.object({ ...hotel, ...page, search })).output(listed(deskPaymentViewSchema)),
    },
    candidates: oc
      .input(
        z.object({
          ...hotel,
          lineId: idSchema.optional(),
          paymentId: idSchema.optional(),
          search,
        }),
      )
      .output(z.object({ items: z.array(candidateSchema) })),
    settlements: oc
      .input(z.object({ ...hotel, lineId: idSchema }))
      .output(z.object({ items: z.array(settlementOptionSchema) })),
    matched: {
      list: oc
        .input(
          z.object({
            ...hotel,
            ...page,
            from: calendarDateSchema.optional(),
            to: calendarDateSchema.optional(),
            search,
          }),
        )
        .output(listed(matchViewSchema)),
    },
    setAside: {
      list: oc.input(z.object({ ...hotel, ...page })).output(listed(setAsideViewSchema)),
    },
    imports: {
      list: oc.input(z.object({ ...hotel, ...page })).output(listed(importJobViewSchema)),
    },
    match: oc.input(matchInputSchema).output(matchViewSchema),
    undo: oc.input(z.object({ ...key, matchId: idSchema })).output(z.object({ ok: z.boolean() })),
    unmatch: oc
      .input(z.object({ ...key, matchId: idSchema, reason }))
      .output(z.object({ ok: z.boolean() })),
    setAsideLine: oc.input(setAsideInputSchema).output(setAsideViewSchema),
    bringBack: oc
      .input(z.object({ ...key, setAsideId: idSchema, reason }))
      .output(z.object({ ok: z.boolean() })),
    aged: oc
      .input(z.object({ ...hotel, businessDate: calendarDateSchema.optional() }))
      .output(z.object({ items: z.array(agedItemSchema) })),
  },
  imports: {
    statement: {
      sources: oc.input(z.object(hotel)).output(importSourcesSchema),
      create: oc.input(createImportSchema).output(importJobViewSchema),
      // The file again (the browser still has it), checked against the uploaded file's hash.
      mapping: oc
        .input(
          z.object({
            jobId: idSchema,
            mapping: statementMappingSchema,
            content: z
              .string()
              .min(1)
              .max(7 * 1024 * 1024),
          }),
        )
        .output(importJobViewSchema),
    },
    get: oc.input(z.object({ jobId: idSchema })).output(importJobViewSchema),
    errors: oc
      .input(z.object({ jobId: idSchema }))
      .output(z.object({ fileName: z.string(), csv: z.string() })),
    apply: oc
      .input(z.object({ ...key, jobId: idSchema, skipProblems: z.boolean().default(false) }))
      .output(importJobViewSchema),
    undo: oc.input(z.object({ ...key, jobId: idSchema, reason })).output(importJobViewSchema),
  },
  matchingSettings: {
    get: oc.input(z.object(hotel)).output(matchingSettingsSchema),
    update: oc.input(updateMatchingSettingsSchema).output(matchingSettingsSchema),
  },
}
