// Suppliers, bills and petty cash (spec: docs/specs/stage-5-suppliers-bills.md). Behind the finance
// feature, on a personal sign-in, online only. Suppliers are group-wide (supplier.manage, bill.enter
// or bill.pay to read); bills, payments and petty cash belong to a company and a hotel and need access
// to that hotel. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { ledgerDepartmentSchema } from '../ledger.ts'
import { amountSchema } from '../money.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import {
  billFieldsSchema,
  billNumberCheckSchema,
  billStatusSchema,
  PETTY_CASH_ENTRY_KINDS,
  payablesReasonSchema,
  payeeTypeSchema,
  paymentSourceSchema,
  receiptBillFieldsSchema,
  receiptPhotoSchema,
  supplierEditSchema,
  supplierFieldsSchema,
  whtCategorySchema,
} from '../payables.ts'

// `data.code` on errors from these procedures.
export const PAYABLES_ERROR_CODES = [
  'PAYMENT_ON_STATEMENT',
  'FEATURE_OFF',
  'PERSONAL_SIGN_IN',
  'SUPPLIER_NOT_FOUND',
  'SUPPLIER_NAME_TAKEN', // data: { supplierId }
  'SUPPLIER_ARCHIVED',
  'SUPPLIER_CHANGED',
  'BILL_NOT_FOUND',
  'BILL_NUMBER_TAKEN', // data: { billId }
  'BILL_NOT_DRAFT',
  'BILL_NOT_OPEN',
  'BILL_CHANGED',
  'BILL_HAS_PAYMENTS',
  'APPROVAL_REQUIRED', // data: { limit, value }
  'PAYMENT_TOO_LARGE',
  'PAYMENT_BEFORE_BILL',
  'WHT_TOO_HIGH',
  'WHT_REASON_REQUIRED',
  'PAYMENT_NOT_FOUND',
  'PAYMENT_REVERSED',
  'ACCOUNT_NOT_MAPPED', // data: { kind }
  'MONTH_LOCKED',
  'DATE_LATE',
  'PETTY_CASH_NOT_SET_UP',
  'PETTY_CASH_SHORT',
  'PETTY_CASH_SET_UP',
  'IDEMPOTENCY_CONFLICT',
  // Stage 5 brick 10: bills against a goods received note.
  'RECEIPT_NOT_FOUND',
  'RECEIPT_BILLED',
  'BILL_FROM_RECEIPT',
  'OVER_ORDER_NEEDS_ANOTHER',
] as const
export type PayablesErrorCode = (typeof PAYABLES_ERROR_CODES)[number]

// --- Suppliers ---------------------------------------------------------------------------------------

export const supplierSchema = z.object({
  id: idSchema,
  name: z.string(),
  tin: z.string().nullable(),
  rcNumber: z.string().nullable(),
  contactName: z.string().nullable(),
  // Masked (privacy gaps): suppliers.reveal shows the phone (any supplier reader) or the account
  // number (bill.pay or finance.setup) in full, audited.
  maskedPhone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  bankName: z.string().nullable(),
  accountLast4: z.string().nullable(),
  accountName: z.string().nullable(),
  whtCategory: whtCategorySchema,
  payeeType: payeeTypeSchema,
  archived: z.boolean(),
  archiveReason: z.string().nullable(),
  version: z.number().int(),
  // What is still owed to it on approved bills at the hotels the reader works at.
  owed: z.string(),
  openBills: z.number().int(),
})
export type Supplier = z.infer<typeof supplierSchema>

export const listSuppliersSchema = pageQuerySchema.extend({
  segment: z.enum(['active', 'archived']).default('active'),
  q: z.string().trim().max(120).optional(),
})
export type ListSuppliersInput = z.input<typeof listSuppliersSchema>

export const supplierListSchema = pageSchema(supplierSchema).extend({
  // The group has no supplier at all (the first empty state).
  none: z.boolean(),
  can: z.object({ manage: z.boolean(), showBank: z.boolean() }),
})
export type SupplierList = z.infer<typeof supplierListSchema>

export const SUPPLIER_REVEAL_FIELDS = ['phone', 'account'] as const
export const revealSupplierSchema = z.object({
  supplierId: idSchema,
  which: z.enum(SUPPLIER_REVEAL_FIELDS),
})

export const updateSupplierSchema = supplierEditSchema.and(
  z.object({ supplierId: idSchema, version: z.number().int().min(1) }),
)
export type UpdateSupplierInput = z.input<typeof updateSupplierSchema>

export const supplierReasonSchema = z.object({ supplierId: idSchema, reason: payablesReasonSchema })

// --- Bills -------------------------------------------------------------------------------------------

export const BILL_VIEWS = ['all', 'waiting', 'to_pay', 'paid', 'void'] as const
export type BillView = (typeof BILL_VIEWS)[number]

export const billRowSchema = z.object({
  id: idSchema,
  supplierId: idSchema,
  supplierName: z.string(),
  propertyId: idSchema,
  hotelName: z.string(),
  entityId: idSchema,
  companyName: z.string(),
  supplierInvoiceNumber: z.string(),
  billDate: calendarDateSchema,
  dueDate: calendarDateSchema,
  status: billStatusSchema,
  total: z.string(),
  // Total less payments (gross); 0.00 for drafts, waiting and void bills.
  open: z.string(),
  overdue: z.boolean(),
  enteredByName: z.string(),
  opening: z.boolean(),
})
export type BillRow = z.infer<typeof billRowSchema>

export const listBillsSchema = pageQuerySchema.extend({
  propertyId: idSchema.optional(),
  view: z.enum(BILL_VIEWS).default('all'),
  overdue: z.boolean().optional(),
  supplierId: idSchema.optional(),
  q: z.string().trim().max(120).optional(),
})
export type ListBillsInput = z.input<typeof listBillsSchema>

const dueCount = z.object({ count: z.number().int(), amount: z.string() })

export const billListSchema = pageSchema(billRowSchema).extend({
  // Over every open bill the reader may see at the chosen hotel (or all), today in Lagos.
  dueThisWeek: dueCount,
  overdue: dueCount,
  today: calendarDateSchema,
  can: z.object({ enter: z.boolean() }),
})
export type BillList = z.infer<typeof billListSchema>

export const billLineSchema = z.object({
  lineNo: z.number().int(),
  accountId: idSchema,
  accountLabel: z.string(),
  department: ledgerDepartmentSchema.nullable(),
  description: z.string(),
  amount: z.string(),
})

export const billPaymentSchema = z.object({
  id: idSchema,
  paidOn: calendarDateSchema,
  source: paymentSourceSchema,
  // "Zenith Bank ••••4471", "Petty cash"
  fromLabel: z.string(),
  reference: z.string(),
  gross: z.string(),
  wht: z.string(),
  net: z.string(),
  whtRate: z.string().nullable(),
  whtCategory: whtCategorySchema.nullable(),
  whtToVerify: z.boolean(),
  whtOverrideReason: z.string().nullable(),
  byName: z.string(),
  reversed: z.object({ on: calendarDateSchema, byName: z.string(), reason: z.string() }).nullable(),
  journalNumber: z.string().nullable(),
})
export type BillPayment = z.infer<typeof billPaymentSchema>

export const billDetailSchema = billRowSchema.extend({
  // The reader entered it: someone else approves it, unless the reader is the owner (D42).
  enteredByMe: z.boolean(),
  subtotal: z.string(),
  inputVat: z.string(),
  lines: z.array(billLineSchema),
  payments: z.array(billPaymentSchema),
  version: z.number().int(),
  supplier: z.object({
    name: z.string(),
    tin: z.string().nullable(),
    whtCategory: whtCategorySchema,
    payeeType: payeeTypeSchema,
    archived: z.boolean(),
  }),
  // The supplier's WHT rule in force today (none for "No WHT").
  wht: z.object({ rate: z.string(), withoutTin: z.boolean(), toVerify: z.boolean() }).nullable(),
  // The open request, while it waits.
  approval: z
    .object({ id: idSchema, approverName: z.string(), requestedAt: z.string() })
    .nullable(),
  declined: z.object({ byName: z.string(), comment: z.string() }).nullable(),
  approvedByName: z.string().nullable(),
  journalNumber: z.string().nullable(),
  voidReason: z.string().nullable(),
  voidedByName: z.string().nullable(),
  // The goods received note it is against (Stage 5 brick 10), with what was received at the ordered
  // price, and how much the bill's total before VAT is above it (null when it isn't).
  receipt: z
    .object({
      id: idSchema,
      number: z.string(),
      value: z.string(),
      orderId: idSchema,
      orderNumber: z.string(),
      // Each receipt line with its received value and what this bill says for it.
      lines: z.array(
        z.object({
          id: idSchema,
          name: z.string(),
          quantity: z.string(),
          purchaseUnit: z.string(),
          value: z.string(),
          billed: z.string(),
        }),
      ),
    })
    .nullable(),
  overOrder: z.string().nullable(),
  // The reader's own bill.approve limit (null = any; '0.00' without it).
  myLimit: z.string().nullable(),
  can: z.object({
    edit: z.boolean(),
    approve: z.boolean(),
    submit: z.boolean(),
    void: z.boolean(),
    pay: z.boolean(),
  }),
})
export type BillDetail = z.infer<typeof billDetailSchema>

export const createBillSchema = billFieldsSchema.and(z.object({ idempotencyKey: z.uuidv7() }))
export type CreateBillInput = z.input<typeof createBillSchema>

export const updateBillSchema = billFieldsSchema.and(
  z.object({ billId: idSchema, version: z.number().int().min(1) }),
)
export type UpdateBillInput = z.input<typeof updateBillSchema>

export const billIdSchema = z.object({ billId: idSchema })

// Stage 5 brick 10: Bills › New bill › Against a receipt.
export const createReceiptBillSchema = receiptBillFieldsSchema.and(
  z.object({ goodsReceiptId: idSchema, idempotencyKey: z.uuidv7() }),
)
export type CreateReceiptBillInput = z.input<typeof createReceiptBillSchema>
export const updateReceiptBillSchema = receiptBillFieldsSchema.and(
  z.object({ billId: idSchema, version: z.number().int().min(1) }),
)
export type UpdateReceiptBillInput = z.input<typeof updateReceiptBillSchema>

// The hotel's goods received notes not yet billed, with their lines at the ordered price.
export const unbilledReceiptSchema = z.object({
  id: idSchema,
  number: z.string(),
  orderNumber: z.string(),
  supplierId: idSchema,
  supplierName: z.string(),
  businessDate: calendarDateSchema,
  value: z.string(),
  lines: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      quantity: z.string(),
      purchaseUnit: z.string(),
      value: z.string(),
    }),
  ),
})
export type UnbilledReceipt = z.infer<typeof unbilledReceiptSchema>

export const submitBillSchema = z.object({
  billId: idSchema,
  approverMemberId: idSchema,
  idempotencyKey: z.uuidv7(),
})
export type SubmitBillInput = z.input<typeof submitBillSchema>

export const voidBillSchema = z.object({ billId: idSchema, reason: payablesReasonSchema })

export const billApproversInputSchema = z.object({ propertyId: idSchema, total: amountSchema })

export const recordPaymentSchema = z
  .object({
    billId: idSchema,
    source: paymentSourceSchema,
    bankAccountId: idSchema.optional(),
    paidOn: calendarDateSchema,
    reference: z
      .string()
      .trim()
      .min(1, 'Enter the bank reference')
      .max(60, 'Use 60 characters or fewer'),
    amount: amountSchema,
    // Omitted: the WHT the rule gives. Lower (down to 0.00) needs a reason.
    wht: amountSchema.optional(),
    whtReason: z.string().trim().max(200).optional(),
    idempotencyKey: z.uuidv7(),
  })
  .refine((v) => v.source !== 'bank' || Boolean(v.bankAccountId), {
    path: ['bankAccountId'],
    message: 'Choose the bank account it was paid from',
  })
export type RecordPaymentInput = z.input<typeof recordPaymentSchema>

export const whtPreviewInputSchema = z.object({
  billId: idSchema,
  paidOn: calendarDateSchema,
  amount: amountSchema,
})
export const whtPreviewSchema = z.object({
  wht: z.string(),
  net: z.string(),
  rate: z.string(),
  category: whtCategorySchema,
  withoutTin: z.boolean(),
  toVerify: z.boolean(),
})
export type WhtPreview = z.infer<typeof whtPreviewSchema>

export const reversePaymentSchema = z.object({
  paymentId: idSchema,
  reason: payablesReasonSchema,
  idempotencyKey: z.uuidv7(),
})

// What the bill and petty cash forms pick from at a hotel: its company's accounts and bank accounts.
const optionSchema = z.object({ id: idSchema, label: z.string() })
export const payablesOptionsSchema = z.object({
  entityId: idSchema,
  companyName: z.string(),
  hotelName: z.string(),
  businessDate: calendarDateSchema,
  // Active expense and asset accounts, with the department an expense account suggests.
  accounts: z.array(
    optionSchema.extend({
      type: z.enum(['asset', 'expense']),
      department: ledgerDepartmentSchema.nullable(),
    }),
  ),
  bankAccounts: z.array(optionSchema),
  pettyCash: z.object({ id: idSchema, balance: z.string() }).nullable(),
  myLimit: z.string().nullable(),
})
export type PayablesOptions = z.infer<typeof payablesOptionsSchema>

const approverSchema = z.object({
  memberId: idSchema,
  name: z.string(),
  role: z.string(),
  limit: z.string().nullable(),
})

// --- Petty cash --------------------------------------------------------------------------------------

export const pettyCashSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  entityId: idSchema,
  companyName: z.string(),
  accountLabel: z.string(),
  float: z.string(),
  balance: z.string(),
  // What a top-up to the float would be (float − balance, never below 0.00).
  toFloat: z.string(),
  lastCount: z
    .object({ on: calendarDateSchema, byName: z.string(), difference: z.string() })
    .nullable(),
})
export type PettyCash = z.infer<typeof pettyCashSchema>

export const pettyCashViewSchema = z.object({
  pettyCash: pettyCashSchema.nullable(),
  can: z.object({ spend: z.boolean(), topUp: z.boolean(), setUp: z.boolean() }),
})
export type PettyCashView = z.infer<typeof pettyCashViewSchema>

export const pettyCashEntrySchema = z.object({
  id: idSchema,
  kind: z.enum(PETTY_CASH_ENTRY_KINDS),
  date: calendarDateSchema,
  // Signed: money in positive, money out negative.
  amount: z.string(),
  description: z.string().nullable(),
  accountLabel: z.string().nullable(),
  department: ledgerDepartmentSchema.nullable(),
  supplierName: z.string().nullable(),
  reference: z.string().nullable(),
  counted: z.string().nullable(),
  expected: z.string().nullable(),
  hasReceipt: z.boolean(),
  byName: z.string(),
})
export type PettyCashEntry = z.infer<typeof pettyCashEntrySchema>

const hotelInput = z.object({ propertyId: idSchema })

export const setUpPettyCashSchema = z.object({
  propertyId: idSchema,
  accountId: idSchema,
  float: amountSchema,
})

export const expenseSchema = z.object({
  propertyId: idSchema,
  date: calendarDateSchema,
  amount: amountSchema,
  inputVat: amountSchema.optional(),
  accountId: idSchema,
  department: ledgerDepartmentSchema.nullable().optional(),
  note: z.string().trim().min(2, 'Say what it was for').max(200, 'Use 200 characters or fewer'),
  supplierId: idSchema.optional(),
  receipt: receiptPhotoSchema.optional(),
  idempotencyKey: z.uuidv7(),
})
export type ExpenseInput = z.input<typeof expenseSchema>

export const topUpSchema = z.object({
  propertyId: idSchema,
  bankAccountId: idSchema,
  amount: amountSchema,
  date: calendarDateSchema,
  reference: z.string().trim().min(1, 'Enter the bank reference').max(60),
  idempotencyKey: z.uuidv7(),
})
export type TopUpInput = z.input<typeof topUpSchema>

export const countSchema = z.object({
  propertyId: idSchema,
  counted: amountSchema,
  note: z.string().trim().max(200).optional(),
  idempotencyKey: z.uuidv7(),
})
export const countResultSchema = z.object({
  counted: z.string(),
  expected: z.string(),
  difference: z.string(),
})
export type CountResult = z.infer<typeof countResultSchema>

export const payablesContract = {
  suppliers: {
    list: oc.input(listSuppliersSchema).output(supplierListSchema),
    get: oc.input(z.object({ supplierId: idSchema })).output(supplierSchema),
    // Show (privacy gaps): one whole value, never cached, audited as supplier.phone_viewed or
    // supplier.bank_viewed with the masked value.
    reveal: oc.input(revealSupplierSchema).output(z.object({ value: z.string() })),
    create: oc.input(supplierFieldsSchema).output(supplierSchema),
    update: oc.input(updateSupplierSchema).output(supplierSchema),
    archive: oc.input(supplierReasonSchema).output(supplierSchema),
    restore: oc.input(supplierReasonSchema).output(supplierSchema),
  },
  bills: {
    list: oc.input(listBillsSchema).output(billListSchema),
    get: oc.input(billIdSchema).output(billDetailSchema),
    options: oc.input(hotelInput).output(payablesOptionsSchema),
    approvers: oc
      .input(billApproversInputSchema)
      .output(z.object({ approvers: z.array(approverSchema), withoutPin: z.array(z.string()) })),
    create: oc.input(createBillSchema).output(billDetailSchema),
    update: oc.input(updateBillSchema).output(billDetailSchema),
    // D43: the supplier already has a bill with this invoice number (not void).
    numberTaken: oc.input(billNumberCheckSchema).output(
      z.object({
        taken: z
          .object({ billId: idSchema, supplierInvoiceNumber: z.string(), status: billStatusSchema })
          .nullable(),
      }),
    ),
    receipts: oc
      .input(z.object({ propertyId: idSchema }))
      .output(z.object({ items: z.array(unbilledReceiptSchema) })),
    createFromReceipt: oc.input(createReceiptBillSchema).output(billDetailSchema),
    updateFromReceipt: oc.input(updateReceiptBillSchema).output(billDetailSchema),
    discard: oc.input(billIdSchema).output(z.object({ ok: z.literal(true) })),
    approve: oc
      .input(z.object({ billId: idSchema, version: z.number().int().min(1) }))
      .output(billDetailSchema),
    submit: oc.input(submitBillSchema).output(billDetailSchema),
    void: oc.input(voidBillSchema).output(billDetailSchema),
    whtPreview: oc.input(whtPreviewInputSchema).output(whtPreviewSchema),
    pay: oc.input(recordPaymentSchema).output(billDetailSchema),
    reversePayment: oc.input(reversePaymentSchema).output(billDetailSchema),
  },
  pettyCash: {
    get: oc.input(hotelInput).output(pettyCashViewSchema),
    entries: oc
      .input(pageQuerySchema.extend({ propertyId: idSchema }))
      .output(pageSchema(pettyCashEntrySchema)),
    setUp: oc.input(setUpPettyCashSchema).output(pettyCashViewSchema),
    expense: oc.input(expenseSchema).output(pettyCashViewSchema),
    topUp: oc.input(topUpSchema).output(pettyCashViewSchema),
    count: oc.input(countSchema).output(countResultSchema),
    receipt: oc
      .input(z.object({ entryId: idSchema }))
      .output(
        z.object({ url: z.string(), contentType: z.string(), expiresInSeconds: z.number().int() }),
      ),
  },
}
