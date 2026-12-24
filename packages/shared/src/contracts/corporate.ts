// Corporate accounts and the city ledger (spec: docs/specs/stage-1-city-ledger.md). Behind the
// front_desk feature. Accounts are group-level master data; invoices belong to a hotel and a company
// (legal entity), receipts and statements to a company. Reads follow the hotel switch: a
// `propertyId` narrows to that hotel (accounts with a rate or an invoice there), none means every
// hotel in the member's access. Figures (balances, ageing, invoices, receipts) only for
// CITY_LEDGER_READERS. No input carries an organizationId; the server works out every figure.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  ageingSchema,
  allocationRowSchema,
  creditNoteReasonSchema,
  creditNoteStatusSchema,
  invoiceStatusSchema,
  whtCertificateSchema,
} from '../city-ledger.ts'
import {
  cityLedgerMessageRowSchema,
  listCityLedgerMessagesSchema,
  sendStatementNowSchema,
  sentStatementSchema,
  setAccountRemindersSchema,
  setCompanyRemindersSchema,
} from '../city-ledger-messages.ts'
import { rcNumberSchema, tinSchema } from '../company-ids.ts'
import {
  accountFieldsSchema,
  accountReasonSchema,
  billingAddressSchema,
  contactNameSchema,
  corporateNameSchema,
  creditLimitSchema,
  creditStatusSchema,
  lpoNumberSchema,
  paymentTermsSchema,
  paysForSchema,
} from '../corporate.ts'
import { calendarDateSchema } from '../dates.ts'
import { emailField, phoneField } from '../guests.ts'
import { idSchema } from '../ids.ts'
import { amountSchema } from '../money.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import { mealPlanSchema } from '../rates.ts'
import { issuedInvoiceSchema } from './folios.ts'

// `data.code` on errors from these procedures, so the web app can react.
export const CORPORATE_ERROR_CODES = [
  'ACCOUNT_NOT_FOUND',
  'ACCOUNT_ARCHIVED',
  'ACCOUNT_NAME_TAKEN', // data: { accountId, number }
  'ACCOUNT_TIN_TAKEN', // data: { accountId, number }
  'ACCOUNT_CHANGED', // data: { byName, at }
  'TIN_REQUIRED_FOR_CREDIT',
  'ACCOUNT_HAS_BALANCE',
  'ACCOUNT_HAS_OPEN_FOLIOS',
  'ACCOUNT_HAS_BOOKINGS',
  'ACCOUNT_BILLS_AGENTS', // data: { agents }: travel agents billing to it, to unlink first
  'PLAN_NOT_CORPORATE',
  'PLAN_ALREADY_LINKED',
  'PLAN_NOT_LINKED',
  'NOT_A_COMPANY_FOLIO',
  'NO_CREDIT',
  'CITY_LEDGER_OFF',
  'CREDIT_LIMIT_EXCEEDED', // data: { limit, exposure, overBy, canAsk }
  'CREDIT_REASON_REQUIRED',
  'NOTHING_TO_SETTLE',
  'INVOICE_PREFIX_TAKEN',
  'INVOICE_NUMBER_FIXED',
  'LINE_NOT_UNMATCHED', // data: { byName }
  'LINE_NOT_NAIRA',
  'RECEIPT_REVERSED', // data: { byName, at }
  'UNDO_EXPIRED',
  'COMPANY_ACCESS_REQUIRED',
  'STATEMENT_TOO_LONG', // data: { lines }
  'STATEMENT_PERIOD', // data: { field }
  'INVOICE_NOT_FOUND',
  'INVOICE_NOT_PRINTABLE', // an opening balance: no PDF
  // Stage 5 brick 3.
  'ALLOCATION_OVER', // data: { left, label }
  'ALLOCATION_REASON_REQUIRED',
  'WHT_NOT_FOUND',
  'WHT_CERTIFICATE_SET',
  'WHT_NOT_ALLOWED', // WHT without the receipt's money on the invoice, over the guard, on a credit note
  'CREDIT_NOTE_ON_INVOICE', // reverse check-out refused: the invoice has a credit note
  'CREDIT_NOTE_KEEPS_SHARE', // data: { amount }: Change allocation can't take it off its own invoice
  'INVOICE_JUST_PAID', // a void raced a receipt's WHT at another hotel: try again
  'CREDIT_NOTE_NOT_FOUND',
  'CREDIT_NOTE_NOT_ALLOWED', // a voided invoice or an opening balance
  'CREDIT_NOTE_OVER_LIMIT', // data: { limit }
  'CREDIT_NOTE_NOT_PENDING',
  'IDEMPOTENCY_CONFLICT',
  // Stage 5 brick 4.
  'NO_BILLING_EMAIL',
  'SENT_RECENTLY', // data: { at }
  'STATEMENT_NOT_SENT',
  'COMPANY_NOT_FOUND',
  'PROPERTY_NOT_FOUND',
  'PROPERTY_ARCHIVED',
  'FEATURE_OFF',
] as const
export type CorporateErrorCode = (typeof CORPORATE_ERROR_CODES)[number]

const amount = z.string()
const at = z.iso.datetime()
const hotelScope = { propertyId: idSchema.optional() }

export const ACCOUNT_SEGMENTS = ['all', 'owes', 'over', 'archived'] as const
export type AccountSegment = (typeof ACCOUNT_SEGMENTS)[number]

// --- Reads ------------------------------------------------------------------------------------------

// Exposure is always group-wide (the limit is); null for readers without city ledger figures.
export const creditViewSchema = z.object({
  status: creditStatusSchema,
  limit: amount,
  exposure: amount.nullable(),
  owes: amount.nullable(),
  inHouse: amount.nullable(),
  left: amount.nullable(),
  // 0–100, for the meter.
  usedPercent: z.number().int().nullable(),
})
export type CreditView = z.infer<typeof creditViewSchema>

export const accountRowSchema = z.object({
  id: idSchema,
  // "CL-0001"
  number: z.string(),
  name: z.string(),
  tin: z.string().nullable(),
  paysFor: paysForSchema,
  archived: z.boolean(),
  credit: creditViewSchema,
  // City ledger readers only: for the selected hotel's invoices, or every company in view.
  figures: z
    .object({
      balance: amount,
      ageing: ageingSchema,
      // The companies owed, named when several apply ("Kora Hospitality Ltd · Kora PH Ltd").
      companies: z.array(z.string()),
    })
    .nullable(),
})
export type AccountRow = z.infer<typeof accountRowSchema>

export const listAccountsSchema = pageQuerySchema.extend({
  ...hotelScope,
  segment: z.enum(ACCOUNT_SEGMENTS).default('all'),
  q: z.string().trim().max(120).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})
export type ListAccountsInput = z.input<typeof listAccountsSchema>

export const accountListSchema = pageSchema(accountRowSchema).extend({
  hotel: z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema }).nullable(),
  // The group has no active account at all (the first empty state, not "at this hotel").
  none: z.boolean(),
  canSeeFigures: z.boolean(),
  can: z.object({ create: z.boolean() }),
})
export type AccountList = z.infer<typeof accountListSchema>

export const negotiatedRateSchema = z.object({
  linkId: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  ratePlanId: idSchema,
  planName: z.string(),
  planArchived: z.boolean(),
  roomTypeId: idSchema,
  roomTypeName: z.string(),
  // The plan's standard weekday price, on its basis.
  price: amount,
  pricesIncludeTaxes: z.boolean(),
  // The hotel's base plan's standard price for the room type, for comparison.
  bestAvailable: amount.nullable(),
  mealPlan: mealPlanSchema,
  canRemove: z.boolean(),
})
export type NegotiatedRate = z.infer<typeof negotiatedRateSchema>

export const companyFiguresSchema = z.object({
  entityId: idSchema,
  name: z.string(),
  balance: amount,
  ageing: ageingSchema,
  // Statement and receipts need access to every active hotel the company owns.
  canStatement: z.boolean(),
  // The company's latest business date across its hotels (statement and ageing as of).
  asOf: calendarDateSchema,
  // Stage 5 brick 4: the company's Send reminders (Settings › Companies).
  remindersOn: z.boolean(),
})
export type CompanyFigures = z.infer<typeof companyFiguresSchema>

export const accountDetailSchema = z.object({
  id: idSchema,
  number: z.string(),
  name: z.string(),
  tin: z.string().nullable(),
  rcNumber: z.string().nullable(),
  billingAddress: z.string().nullable(),
  contactName: z.string().nullable(),
  // Masked (privacy gaps): corporate.contact shows it in full to anyone who can open the account,
  // audited as corporate_account.contact_viewed.
  maskedContactPhone: z.string().nullable(),
  billingEmail: z.string().nullable(),
  paysFor: paysForSchema,
  creditLimit: amount,
  paymentTermsDays: z.number().int(),
  version: z.number().int(),
  archived: z.boolean(),
  // Stage 5 brick 4: the account's own Send reminders (on by default).
  remindersOn: z.boolean(),
  credit: creditViewSchema,
  hotel: z.object({ id: idSchema, name: z.string(), businessDate: calendarDateSchema }).nullable(),
  // The as-of date for ageing and Past terms.
  asOf: calendarDateSchema,
  // City ledger readers: the companies the account deals with in view, and the figures for the
  // chosen one (or all of them).
  companies: z.array(companyFiguresSchema),
  figures: z
    .object({
      balance: amount,
      ageing: ageingSchema,
      roomNightsThisYear: z.number().int(),
    })
    .nullable(),
  rates: z.array(negotiatedRateSchema),
  can: z.object({
    edit: z.boolean(),
    credit: z.boolean(),
    receive: z.boolean(),
    book: z.boolean(),
    addRate: z.boolean(),
    seeFigures: z.boolean(),
    // Stage 5 brick 4: Send reminders and Send now (`city_ledger.remind`, the finance switch).
    remind: z.boolean(),
  }),
})
export type AccountDetail = z.infer<typeof accountDetailSchema>

export const getAccountSchema = z.object({
  accountId: idSchema,
  ...hotelScope,
  entityId: idSchema.optional(),
})

export const whtViewSchema = z.object({
  id: idSchema,
  amount,
  certificateNumber: z.string().nullable(),
  canAddCertificate: z.boolean(),
})
export type WhtView = z.infer<typeof whtViewSchema>

export const creditNoteRowSchema = z.object({
  id: idSchema,
  // "KHL-CN-000001" once approved.
  number: z.string().nullable(),
  status: creditNoteStatusSchema,
  amount,
  reason: z.string(),
  draftedByName: z.string(),
  approverName: z.string().nullable(),
  at: at,
  canWithdraw: z.boolean(),
  canPrint: z.boolean(),
  // Approved: what it doesn't cover on its invoice, Unallocated until allocated elsewhere.
  unallocated: amount,
  // Allocate / Change allocation: approved, city_ledger.receive at every hotel of the company.
  canAllocate: z.boolean(),
})
export type CreditNoteRow = z.infer<typeof creditNoteRowSchema>

export const invoiceRowSchema = z.object({
  id: idSchema,
  kind: z.enum(['stay', 'opening']),
  // "KHL-000118", or the old system's number for an opening balance.
  number: z.string(),
  issueDate: calendarDateSchema,
  dueDate: calendarDateSchema,
  // "Chinedu Okonkwo · 3 nights · 16–19 Nov", or "Opening balance · VI/2610/0214".
  detail: z.string(),
  hotelName: z.string().nullable(),
  entityName: z.string(),
  amount,
  open: amount,
  status: invoiceStatusSchema,
  pastTermsDays: z.number().int(),
  lpoNumber: z.string().nullable(),
  stayId: idSchema.nullable(),
  canPrint: z.boolean(),
  // Stage 5 brick 3: WHT the company deducted (certificate null = Awaited) and credit notes.
  wht: z.array(whtViewSchema),
  creditNotes: z.array(creditNoteRowSchema),
  // New credit note: a stay invoice not voided, with something left to credit, for a reader with
  // city_ledger.credit_note at its hotel. Up to `creditable` (amount − approved and pending notes).
  canCreditNote: z.boolean(),
  creditable: amount,
})
export type InvoiceRow = z.infer<typeof invoiceRowSchema>

export const receiptRowSchema = z.object({
  id: idSchema,
  receivedOn: calendarDateSchema,
  // "Zenith ••••4471"
  from: z.string(),
  narration: z.string(),
  amount,
  entityName: z.string(),
  byName: z.string(),
  at,
  // Stored allocations: "Opening balance 12 Oct 2026 · ₦1,720,000.00"; WHT recorded with it.
  appliedTo: z.array(z.object({ number: z.string(), amount })),
  wht: z.array(z.object({ number: z.string(), amount, certificateNumber: z.string().nullable() })),
  unallocated: amount,
  // Allocate (money left) or Change allocation: city_ledger.receive on an active receipt.
  canAllocate: z.boolean(),
  reversed: z.object({ at, byName: z.string(), reason: z.string() }).nullable(),
  // Seconds of Undo left (8 after Receive, the receiver only).
  undoSeconds: z.number().int(),
  canReverse: z.boolean(),
})
export type ReceiptRow = z.infer<typeof receiptRowSchema>

const accountPage = pageQuerySchema.extend({
  accountId: idSchema,
  ...hotelScope,
  entityId: idSchema.optional(),
})

export const accountSearchItemSchema = z.object({
  id: idSchema,
  number: z.string(),
  name: z.string(),
  paysFor: paysForSchema,
  // Credit above ₦0.00 and Pays for not nothing: guarantee Company, no deposit asked.
  billable: z.boolean(),
  creditStatus: creditStatusSchema,
  // Its corporate-only plans at the hotel asked for.
  ratePlanIds: z.array(idSchema),
})
export type AccountSearchItem = z.infer<typeof accountSearchItemSchema>

// --- Writes -----------------------------------------------------------------------------------------

export const createAccountSchema = accountFieldsSchema
export type CreateAccountInput = z.input<typeof createAccountSchema>

// Only the fields sent change; null clears an optional one.
export const updateAccountSchema = z.object({
  accountId: idSchema,
  version: z.number().int().min(1),
  name: corporateNameSchema.optional(),
  tin: tinSchema.nullable().optional(),
  rcNumber: rcNumberSchema.nullable().optional(),
  billingAddress: billingAddressSchema.nullable().optional(),
  contactName: contactNameSchema.nullable().optional(),
  contactPhone: phoneField.nullable().optional(),
  billingEmail: emailField.nullable().optional(),
  paysFor: paysForSchema.optional(),
})
export type UpdateAccountInput = z.input<typeof updateAccountSchema>

export const setCreditSchema = z.object({
  accountId: idSchema,
  version: z.number().int().min(1),
  creditLimit: creditLimitSchema,
  paymentTermsDays: paymentTermsSchema,
  reason: accountReasonSchema,
})
export type SetCreditInput = z.input<typeof setCreditSchema>

export const accountReasonInputSchema = z.object({
  accountId: idSchema,
  reason: accountReasonSchema,
})

export const linkPlanSchema = z.object({ accountId: idSchema, ratePlanId: idSchema })

// --- City ledger ------------------------------------------------------------------------------------

export const accountSuggestionSchema = z.object({
  accountId: idSchema,
  number: z.string(),
  name: z.string(),
  reason: z.enum(['account_number', 'invoice_number', 'name']),
})
export type AccountSuggestion = z.infer<typeof accountSuggestionSchema>

export const openInvoiceSchema = z.object({
  id: idSchema,
  // "KHL-000120", "Opening balance 12 Oct 2026".
  label: z.string(),
  issueDate: calendarDateSchema,
  dueDate: calendarDateSchema,
  hotelName: z.string().nullable(),
  amount,
  // Open before this receipt (with this receipt's own allocation and WHT added back, when changing).
  open: amount,
  // Suggested on top of `current`, from what the receipt has unallocated: an invoice the bank
  // narration names first, then oldest first.
  suggested: amount,
  // The bank line's narration names this invoice (fix brief D44).
  named: z.boolean(),
  // This receipt's current allocation and WHT on it (Change allocation), else zero and none.
  current: amount,
  currentWht: z.object({ amount, certificateNumber: z.string().nullable() }).nullable(),
})
export type OpenInvoice = z.infer<typeof openInvoiceSchema>

export const receivePreviewSchema = z.object({
  line: z.object({
    id: idSchema,
    date: calendarDateSchema,
    amount,
    currency: z.string(),
    account: z.string(),
    narration: z.string(),
  }),
  entityName: z.string(),
  accountName: z.string(),
  owes: amount,
  after: amount,
  // The account's open invoices with this company, oldest first, each with the amount suggested
  // (oldest first); Kunle edits them in the Allocate panel.
  invoices: z.array(openInvoiceSchema),
})
export type ReceivePreview = z.infer<typeof receivePreviewSchema>

export const receiptViewSchema = z.object({
  id: idSchema,
  accountId: idSchema,
  accountName: z.string(),
  accountNumber: z.string(),
  entityName: z.string(),
  amount,
  balanceAfter: amount,
  applied: z.array(z.object({ label: z.string(), amount })),
  unallocated: amount,
  undoSeconds: z.number().int(),
})
export type ReceiptView = z.infer<typeof receiptViewSchema>

// An unmatched naira bank line the reader can receive (the account page's Receive payment).
export const receivableLineSchema = z.object({
  id: idSchema,
  date: calendarDateSchema,
  account: z.string(),
  narration: z.string(),
  amount,
  entityName: z.string(),
  suggested: z.boolean(),
})
export type ReceivableLine = z.infer<typeof receivableLineSchema>

const key = { idempotencyKey: z.uuidv7() }

export const receiveSchema = z.object({
  ...key,
  lineId: idSchema,
  accountId: idSchema,
  // The hotel it was received at (the selected hotel, or one of the company's).
  propertyId: idSchema,
  // The Allocate panel (Stage 5 brick 3): money per named invoice and any WHT deducted. Left out,
  // the receipt is allocated oldest first; what isn't allocated stays Unallocated.
  allocations: z.array(allocationRowSchema).max(200).optional(),
})
export type ReceiveInput = z.input<typeof receiveSchema>

// Which money the Allocate panel places: a receipt, or an approved credit note's remainder.
export const allocationSourceSchema = z
  .object({ receiptId: idSchema.optional(), creditNoteId: idSchema.optional() })
  .refine((v) => Boolean(v.receiptId) !== Boolean(v.creditNoteId), {
    message: 'Pick a receipt or a credit note',
  })

// Allocate a source's money left, or Change allocation (replaces it, with a reason).
export const allocateSchema = z
  .object({
    ...key,
    receiptId: idSchema.optional(),
    creditNoteId: idSchema.optional(),
    allocations: z.array(allocationRowSchema).max(200),
    reason: z.string().trim().min(3, 'Say why the allocation changes').max(200).optional(),
  })
  .refine((v) => Boolean(v.receiptId) !== Boolean(v.creditNoteId), {
    message: 'Pick a receipt or a credit note',
  })
export type AllocateInput = z.input<typeof allocateSchema>

// The Allocate panel for an existing receipt or approved credit note.
export const allocationPanelSchema = z.object({
  source: z.enum(['receipt', 'credit_note']),
  receiptId: idSchema.nullable(),
  creditNoteId: idSchema.nullable(),
  amount,
  receivedOn: calendarDateSchema,
  from: z.string(),
  entityName: z.string(),
  accountName: z.string(),
  unallocated: amount,
  // The source has allocations or WHT now: saving replaces them, with a reason. For a credit note
  // `receivedOn` is its approval date and `from` its number.
  changing: z.boolean(),
  invoices: z.array(openInvoiceSchema),
})
export type AllocationPanel = z.infer<typeof allocationPanelSchema>

export const addCertificateSchema = z.object({
  ...key,
  whtId: idSchema,
  certificateNumber: whtCertificateSchema.pipe(
    z.string('Enter the certificate number').min(1, 'Enter the certificate number'),
  ),
})
export type AddCertificateInput = z.input<typeof addCertificateSchema>

// --- Credit notes (Stage 5 brick 3) -------------------------------------------------------------

export const creditNotePreviewInputSchema = z.object({
  invoiceId: idSchema,
  amount: amountSchema.optional(),
})
export const creditNotePreviewSchema = z.object({
  invoiceId: idSchema,
  invoiceNumber: z.string(),
  invoiceAmount: amount,
  accountName: z.string(),
  hotelName: z.string(),
  // Invoice amount − credit notes approved or waiting on it.
  limit: amount,
  amount,
  // Net per charge code, then each tax; positive amounts the note credits.
  lines: z.array(z.object({ description: z.string(), amount, tax: z.boolean() })),
})
export type CreditNotePreview = z.infer<typeof creditNotePreviewSchema>

export const draftCreditNoteSchema = z.object({
  ...key,
  invoiceId: idSchema,
  amount: amountSchema,
  reason: creditNoteReasonSchema,
  // Not sent by the owner, whose credit note is approved at once (decision 0041).
  approverMemberId: idSchema.optional(),
})
export type DraftCreditNoteInput = z.input<typeof draftCreditNoteSchema>

export const creditNoteApproversSchema = z.object({
  approvers: z.array(
    z.object({ memberId: idSchema, name: z.string(), role: z.string(), limit: amount.nullable() }),
  ),
  withoutPin: z.array(z.string()),
})
export type CreditNoteApprovers = z.infer<typeof creditNoteApproversSchema>

export const settleFolioSchema = z.object({
  ...key,
  folioId: idSchema,
  lpoNumber: lpoNumberSchema.optional(),
  reason: z.string().trim().min(3).max(200).optional(),
  approvalId: idSchema.optional(),
})
export type SettleFolioInput = z.input<typeof settleFolioSchema>

export const statementInputSchema = z.object({
  accountId: idSchema,
  entityId: idSchema,
  from: calendarDateSchema,
  to: calendarDateSchema,
})
export type StatementInput = z.input<typeof statementInputSchema>

const link = z.object({ url: z.string(), copy: z.number().int() })

export const corporateContract = {
  corporate: {
    list: oc.input(listAccountsSchema).output(accountListSchema),
    search: oc
      .input(z.object({ q: z.string().trim().max(120), propertyId: idSchema }))
      .output(z.object({ items: z.array(accountSearchItemSchema) })),
    get: oc.input(getAccountSchema).output(accountDetailSchema),
    // Show: the contact's whole phone, never cached, audited.
    contact: oc
      .input(z.object({ accountId: idSchema }))
      .output(z.object({ phone: z.string().nullable() })),
    invoices: oc.input(accountPage).output(pageSchema(invoiceRowSchema)),
    receipts: oc.input(accountPage).output(pageSchema(receiptRowSchema)),
    create: oc.input(createAccountSchema).output(accountDetailSchema),
    update: oc.input(updateAccountSchema).output(accountDetailSchema),
    setCredit: oc.input(setCreditSchema).output(accountDetailSchema),
    archive: oc.input(accountReasonInputSchema).output(accountDetailSchema),
    restore: oc.input(accountReasonInputSchema).output(accountDetailSchema),
    linkPlan: oc.input(linkPlanSchema).output(negotiatedRateSchema.array()),
    unlinkPlan: oc.input(linkPlanSchema).output(z.object({ ok: z.boolean() })),
    // The corporate-only plans that can still be linked at a hotel (Add a rate).
    linkablePlans: oc
      .input(z.object({ accountId: idSchema, propertyId: idSchema }))
      .output(z.object({ items: z.array(z.object({ id: idSchema, name: z.string() })) })),
  },
  cityLedger: {
    suggestAccounts: oc
      .input(z.object({ lineId: idSchema }))
      .output(z.object({ items: z.array(accountSuggestionSchema) })),
    lines: oc
      .input(z.object({ accountId: idSchema, ...hotelScope }))
      .output(z.object({ items: z.array(receivableLineSchema) })),
    preview: oc
      .input(z.object({ lineId: idSchema, accountId: idSchema }))
      .output(receivePreviewSchema),
    receive: oc.input(receiveSchema).output(receiptViewSchema),
    undoReceipt: oc
      .input(z.object({ ...key, receiptId: idSchema }))
      .output(z.object({ ok: z.boolean() })),
    reverseReceipt: oc
      .input(z.object({ ...key, receiptId: idSchema, reason: accountReasonSchema }))
      .output(z.object({ ok: z.boolean() })),
    // A cancelled or no-show stay's company folio (check-out settles inside checkOut.checkOut).
    settleFolio: oc.input(settleFolioSchema).output(issuedInvoiceSchema),
    // Stage 5 brick 3.
    allocation: oc.input(allocationSourceSchema).output(allocationPanelSchema),
    allocate: oc.input(allocateSchema).output(z.object({ ok: z.boolean() })),
    addCertificate: oc.input(addCertificateSchema).output(z.object({ ok: z.boolean() })),
    creditNotePreview: oc.input(creditNotePreviewInputSchema).output(creditNotePreviewSchema),
    creditNoteApprovers: oc
      .input(z.object({ invoiceId: idSchema }))
      .output(creditNoteApproversSchema),
    draftCreditNote: oc.input(draftCreditNoteSchema).output(creditNoteRowSchema),
    withdrawCreditNote: oc
      .input(z.object({ creditNoteId: idSchema }))
      .output(z.object({ ok: z.boolean() })),
    // Stage 5 brick 4: statements and reminders by email, and their log.
    messages: oc.input(listCityLedgerMessagesSchema).output(pageSchema(cityLedgerMessageRowSchema)),
    setAccountReminders: oc.input(setAccountRemindersSchema).output(z.object({ on: z.boolean() })),
    setCompanyReminders: oc.input(setCompanyRemindersSchema).output(z.object({ on: z.boolean() })),
    sendStatement: oc.input(sendStatementNowSchema).output(sentStatementSchema),
  },
  documents: {
    invoiceLink: oc.input(z.object({ invoiceId: idSchema })).output(link),
    creditNoteLink: oc.input(z.object({ creditNoteId: idSchema })).output(link),
    statementLink: oc.input(statementInputSchema).output(link.extend({ lines: z.number().int() })),
  },
}
