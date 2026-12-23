// Requisitions and transfers (spec: docs/specs/stage-5-requisitions.md): a department asks one of its
// hotel's stores for items, an approver says yes, and the storekeeper issues them at average cost;
// stock moves between stores of a hotel, or to a hotel of the same company, sent and then received.
// Quantities are in issue units (numeric(14,3)); values are quantity × average cost rounded once,
// half-up, to kobo. The API checks every rule again; these drive the forms and the words.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import type { LedgerDepartment } from './ledger.ts'
import { dec, formatMoney } from './money.ts'
import { quantitySchema, quantityText, stockReasonSchema } from './stores.ts'

export const REQUISITION_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'issued',
  'cancelled',
] as const
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number]
export const requisitionStatusSchema = z.enum(REQUISITION_STATUSES)
export const REQUISITION_STATUS_LABELS: Record<RequisitionStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved',
  issued: 'Issued',
  cancelled: 'Cancelled',
}

export const REQUISITION_DEPARTMENTS = ['kitchen', 'bar', 'housekeeping', 'maintenance'] as const
export type RequisitionDepartment = (typeof REQUISITION_DEPARTMENTS)[number]
export const requisitionDepartmentSchema = z.enum(REQUISITION_DEPARTMENTS, 'Choose the department')
export const REQUISITION_DEPARTMENT_LABELS: Record<RequisitionDepartment, string> = {
  kitchen: 'Kitchen',
  bar: 'Bar',
  housekeeping: 'Housekeeping',
  maintenance: 'Maintenance',
}
// The ledger department an issue posts under (spec: "Issue journal"): kitchen and bar issues are
// food and beverage cost of sales.
export const REQUISITION_LEDGER_DEPARTMENTS: Record<RequisitionDepartment, LedgerDepartment> = {
  kitchen: 'food',
  bar: 'beverage',
  housekeeping: 'rooms',
  maintenance: 'maintenance',
}
// What an F&B manager approves (spec: "Approve").
export const FNB_DEPARTMENTS: readonly RequisitionDepartment[] = ['kitchen', 'bar']

// "On the way" while sent: the stock has left one store and not reached the other.
export const TRANSFER_STATUSES = ['sent', 'received', 'cancelled'] as const
export type TransferStatus = (typeof TRANSFER_STATUSES)[number]
export const transferStatusSchema = z.enum(TRANSFER_STATUSES)
export const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = {
  sent: 'On the way',
  received: 'Received',
  cancelled: 'Cancelled',
}
// The Transfers list's filters: what waits at this hotel, what is on the way either way, and done.
export const TRANSFER_FILTERS = ['to_receive', 'sent', 'received', 'cancelled'] as const
export type TransferFilter = (typeof TRANSFER_FILTERS)[number]

export const REQUISITION_LINES_MAX = 50
export const REQUISITION_NOTE_MAX = 200

// "RQ-VI-0001", "TR-VI-0001": per hotel (the sending hotel's for a transfer), from its booking prefix.
export const requisitionNumber = (prefix: string, n: number) =>
  `RQ-${prefix}-${String(n).padStart(4, '0')}`
export const transferNumber = (prefix: string, n: number) =>
  `TR-${prefix}-${String(n).padStart(4, '0')}`

// What is still to issue on a line: asked less issued, never below zero.
export const toIssue = (asked: string, issued: string): string => {
  const left = dec(asked).minus(issued)
  return (left.isNegative() ? dec('0') : left).toFixed(3)
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "2 short", "1.5 short"
export const shortWords = (quantity: string) => `${quantityText(quantity)} short`

// "Received · 2 short": a received transfer's standing.
export function receivedWords(shortQuantity: string): string {
  return dec(shortQuantity).isZero() ? 'Received' : `Received · ${shortWords(shortQuantity)}`
}

// "Stores ₦… (₦… on the way) · ledger ₦…" (spec: "Stores and ledger agree").
export function onTheWayWords(stores: string, onTheWay: string, ledger: string): string {
  const way = dec(onTheWay).isZero() ? '' : ` (${naira(onTheWay)} on the way)`
  return `Stores ${naira(stores)}${way} · ledger ${naira(ledger)}`
}

// --- Inputs --------------------------------------------------------------------------------------

const moreThanZero = quantitySchema.refine((value) => dec(value).greaterThan(0), {
  message: 'Enter more than 0',
})
const enteredPin = z.string().regex(/^\d{4}$/, 'Enter your 4-digit PIN')
const note = z
  .string()
  .trim()
  .max(REQUISITION_NOTE_MAX, `Use ${REQUISITION_NOTE_MAX} characters or fewer`)
  .optional()
const itemLines = (what: string) =>
  z
    .array(z.object({ storeItemId: idSchema, quantity: moreThanZero }))
    .min(1, 'Add at least one item.')
    .max(REQUISITION_LINES_MAX, `Use ${REQUISITION_LINES_MAX} lines or fewer`)
    .refine((lines) => new Set(lines.map((l) => l.storeItemId)).size === lines.length, {
      message: `Each item can be on the ${what} once.`,
    })
const answerLines = (empty: string) =>
  z
    .array(z.object({ lineId: idSchema, quantity: quantitySchema }))
    .min(1, empty)
    .max(REQUISITION_LINES_MAX)
    .refine((lines) => new Set(lines.map((l) => l.lineId)).size === lines.length, {
      message: 'Each line can be entered once.',
    })

export const requisitionFieldsSchema = z.object({
  propertyId: idSchema,
  storeId: idSchema,
  department: requisitionDepartmentSchema,
  note,
  lines: itemLines('requisition'),
})
export type RequisitionFieldsInput = z.input<typeof requisitionFieldsSchema>

export const createRequisitionSchema = requisitionFieldsSchema.extend({
  idempotencyKey: z.uuidv7(),
})
export type CreateRequisitionInput = z.input<typeof createRequisitionSchema>
export const updateRequisitionSchema = requisitionFieldsSchema.extend({
  requisitionId: idSchema,
  version: z.number().int().min(1),
})
export type UpdateRequisitionInput = z.input<typeof updateRequisitionSchema>
export const submitRequisitionSchema = z.object({
  requisitionId: idSchema,
  version: z.number().int().min(1),
})
export const approveRequisitionSchema = z.object({ requisitionId: idSchema, pin: enteredPin })
export const requisitionReasonSchema = z.object({
  requisitionId: idSchema,
  reason: stockReasonSchema,
})
export const requisitionIdSchema = z.object({ requisitionId: idSchema })

export const issueStockSchema = z.object({
  requisitionId: idSchema,
  // "Issue now" per line; 0 or left out issues nothing on that line.
  lines: answerLines("Enter what you're issuing on at least one line."),
  // The rest isn't issued: the requisition reads Issued.
  nothingMore: z.boolean().default(false),
  pin: enteredPin,
  idempotencyKey: z.uuidv7(),
})
export type IssueStockInput = z.input<typeof issueStockSchema>

export const listRequisitionsSchema = z.object({
  propertyId: idSchema,
  status: requisitionStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})
export type ListRequisitionsInput = z.input<typeof listRequisitionsSchema>

// D35/D39: what a store holds for the lines being asked or sent, before anyone is asked for a PIN.
// The server checks it again under the store's lock on Send and Issue.
export const stockCheckSchema = z.object({
  storeId: idSchema,
  lines: z
    .array(z.object({ storeItemId: idSchema, quantity: quantitySchema }))
    .min(1)
    .max(50),
})
export type StockCheckInput = z.input<typeof stockCheckSchema>
export const stockCheckResultSchema = z.object({
  lines: z.array(
    z.object({
      storeItemId: idSchema,
      // Only those who see quantities may ask (STOCK_VALUE_READERS); blind counters are refused.
      onHand: z.string(),
      // More is asked than the store holds now.
      short: z.boolean(),
    }),
  ),
})
export type StockCheckResult = z.infer<typeof stockCheckResultSchema>

export const sendTransferSchema = z.object({
  fromStoreId: idSchema,
  toStoreId: idSchema,
  note,
  lines: itemLines('transfer'),
  pin: enteredPin,
  idempotencyKey: z.uuidv7(),
})
export type SendTransferInput = z.input<typeof sendTransferSchema>

export const receiveTransferSchema = z.object({
  transferId: idSchema,
  // "Received" per line, 0 up to what was sent; every line of the transfer.
  lines: answerLines('Enter what arrived on every line.'),
  // Needed when any line is received below what was sent.
  reason: z.string().trim().max(200, 'Use 200 characters or fewer').optional(),
  pin: enteredPin,
  idempotencyKey: z.uuidv7(),
})
export type ReceiveTransferInput = z.input<typeof receiveTransferSchema>
export const transferReasonSchema = z.object({ transferId: idSchema, reason: stockReasonSchema })
export const transferIdSchema = z.object({ transferId: idSchema })

export const listTransfersSchema = z.object({
  propertyId: idSchema,
  filter: z.enum(TRANSFER_FILTERS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})
export type ListTransfersInput = z.input<typeof listTransfersSchema>

// --- Views ---------------------------------------------------------------------------------------

export const requisitionRowSchema = z.object({
  id: idSchema,
  number: z.string().nullable(),
  status: requisitionStatusSchema,
  storeName: z.string(),
  department: requisitionDepartmentSchema,
  requestDate: calendarDateSchema,
  raisedByName: z.string(),
  lines: z.number().int(),
})
export type RequisitionRow = z.infer<typeof requisitionRowSchema>

export const requisitionListSchema = z.object({
  items: z.array(requisitionRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  hotelName: z.string(),
  can: z.object({ raise: z.boolean() }),
})
export type RequisitionList = z.infer<typeof requisitionListSchema>

export const requisitionLineSchema = z.object({
  id: idSchema,
  storeItemId: idSchema,
  name: z.string(),
  issueUnit: z.string(),
  asked: z.string(),
  issued: z.string(),
  toIssue: z.string(),
  // D35: the store's quantity on hand now (null when the reader's counts are blind), and whether
  // what is still to issue is more than that.
  onHand: z.string().nullable(),
  short: z.boolean(),
})
export type RequisitionLine = z.infer<typeof requisitionLineSchema>

// Values are null without stock.approve_count or ledger.view (brick 9's rule).
export const stockIssueSchema = z.object({
  id: idSchema,
  businessDate: calendarDateSchema,
  issuedByName: z.string(),
  nothingMore: z.boolean(),
  value: z.string().nullable(),
  journalNumber: z.string().nullable(),
  lines: z.array(
    z.object({
      name: z.string(),
      issueUnit: z.string(),
      quantity: z.string(),
      value: z.string().nullable(),
    }),
  ),
})
export type StockIssue = z.infer<typeof stockIssueSchema>

export const requisitionDetailSchema = z.object({
  id: idSchema,
  number: z.string().nullable(),
  status: requisitionStatusSchema,
  version: z.number().int(),
  propertyId: idSchema,
  hotelName: z.string(),
  storeId: idSchema,
  storeName: z.string(),
  department: requisitionDepartmentSchema,
  note: z.string().nullable(),
  requestDate: calendarDateSchema,
  raisedByName: z.string(),
  // D37: the reader raised it, so someone else approves and issues it (the owner self-approves).
  raisedByMe: z.boolean(),
  approvedByName: z.string().nullable(),
  declined: z.object({ byName: z.string(), comment: z.string() }).nullable(),
  cancelled: z.object({ byName: z.string(), reason: z.string() }).nullable(),
  // Issued with "Nothing more to come": the rest was never issued.
  nothingMore: z.boolean(),
  lines: z.array(requisitionLineSchema),
  issues: z.array(stockIssueSchema),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    approve: z.boolean(),
    decline: z.boolean(),
    cancel: z.boolean(),
    issue: z.boolean(),
  }),
})
export type RequisitionDetail = z.infer<typeof requisitionDetailSchema>

export const requisitionOptionsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  stores: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      items: z.array(z.object({ storeItemId: idSchema, name: z.string(), issueUnit: z.string() })),
    }),
  ),
})
export type RequisitionOptions = z.infer<typeof requisitionOptionsSchema>

const end = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  storeId: idSchema,
  storeName: z.string(),
})

export const transferRowSchema = z.object({
  id: idSchema,
  number: z.string(),
  status: transferStatusSchema,
  from: end,
  to: end,
  sentDate: calendarDateSchema,
  lines: z.number().int(),
  // Σ (sent − received) on a received transfer, in issue units across its lines.
  shortQuantity: z.string(),
  // Coming into this list's hotel (and not from one of its own stores).
  incoming: z.boolean(),
})
export type TransferRow = z.infer<typeof transferRowSchema>

export const transferListSchema = z.object({
  items: z.array(transferRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  hotelName: z.string(),
  can: z.object({ send: z.boolean() }),
})
export type TransferList = z.infer<typeof transferListSchema>

// Costs and values are null without stock.approve_count or ledger.view.
export const transferLineSchema = z.object({
  id: idSchema,
  name: z.string(),
  issueUnit: z.string(),
  sent: z.string(),
  received: z.string().nullable(),
  short: z.string().nullable(),
  unitCost: z.string().nullable(),
  sentValue: z.string().nullable(),
  receivedValue: z.string().nullable(),
})
export type TransferLine = z.infer<typeof transferLineSchema>

export const transferDetailSchema = z.object({
  id: idSchema,
  number: z.string(),
  status: transferStatusSchema,
  from: end,
  to: end,
  betweenHotels: z.boolean(),
  note: z.string().nullable(),
  sentByName: z.string(),
  sentAt: z.iso.datetime(),
  sentBusinessDate: calendarDateSchema,
  received: z
    .object({
      byName: z.string(),
      businessDate: calendarDateSchema,
      reason: z.string().nullable(),
    })
    .nullable(),
  cancelled: z.object({ byName: z.string(), reason: z.string() }).nullable(),
  lines: z.array(transferLineSchema),
  shortQuantity: z.string(),
  sentValue: z.string().nullable(),
  shortValue: z.string().nullable(),
  journals: z.object({
    send: z.string().nullable(),
    receive: z.string().nullable(),
    cancel: z.string().nullable(),
  }),
  can: z.object({ receive: z.boolean(), cancel: z.boolean() }),
})
export type TransferDetail = z.infer<typeof transferDetailSchema>

export const transferOptionsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  // The hotel's active stores and their active items, to send from.
  stores: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      items: z.array(z.object({ storeItemId: idSchema, name: z.string(), issueUnit: z.string() })),
    }),
  ),
  // Every active store of the company's active hotels: this hotel's first, then the others.
  destinations: z.array(
    z.object({
      storeId: idSchema,
      storeName: z.string(),
      propertyId: idSchema,
      hotelName: z.string(),
    }),
  ),
})
export type TransferOptions = z.infer<typeof transferOptionsSchema>
