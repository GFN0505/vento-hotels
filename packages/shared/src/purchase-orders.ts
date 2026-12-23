// Purchase orders and receiving (spec: docs/specs/stage-5-purchase-orders.md): a hotel's orders to
// suppliers for items of one store, approved within the raiser's limit or by someone else's, sent,
// and received at the gate on goods received notes (GRNs) that move stock and average cost. Ordered
// quantities are in the item's purchase unit (numeric(14,3)), prices per purchase unit in naira
// (numeric(14,2)); a line's value and a receipt line's value are quantity × price rounded once,
// half-up, to kobo. The API checks every rule again; these drive the forms and the words.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { Decimal, dec, formatMoney, toAmount } from './money.ts'
import { receiptPhotoSchema } from './payables.ts'
import { formatRateDate } from './rates.ts'
import { quantitySchema, quantityText, stockReasonSchema } from './stores.ts'

// `pending_approval` is "Waiting for approval": a submitted order above the raiser's limit.
export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'partially_received',
  'received',
  'closed',
  'cancelled',
] as const
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number]
export const purchaseOrderStatusSchema = z.enum(PURCHASE_ORDER_STATUSES)
export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Waiting for approval',
  approved: 'Approved',
  sent: 'Sent',
  partially_received: 'Part received',
  received: 'Received',
  closed: 'Closed',
  cancelled: 'Cancelled',
}
// Deliveries are received against these (an order phoned through is received from `approved`).
export const RECEIVABLE_STATUSES: readonly PurchaseOrderStatus[] = [
  'approved',
  'sent',
  'partially_received',
]
// Cancelled only before anything is received.
export const CANCELLABLE_STATUSES: readonly PurchaseOrderStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
]

export const SEND_METHODS = ['email', 'print'] as const
export type SendMethod = (typeof SEND_METHODS)[number]

export const ORDER_LINES_MAX = 50
export const ORDER_NOTE_MAX = 200
export const DELIVERY_NOTE_MAX = 40

// "PO-VI-0001", "GRN-VI-0001": per hotel, from its booking prefix.
export const orderNumber = (prefix: string, n: number) =>
  `PO-${prefix}-${String(n).padStart(4, '0')}`
export const receiptNumber = (prefix: string, n: number) =>
  `GRN-${prefix}-${String(n).padStart(4, '0')}`

// quantity × price, rounded once half-up to kobo (a line's value, a receipt line's value).
export const lineValue = (quantity: string, price: string): string =>
  toAmount(dec(quantity).times(price))

export const orderTotal = (lines: readonly { quantity: string; price: string }[]): string =>
  toAmount(lines.reduce((sum, l) => sum.plus(lineValue(l.quantity, l.price)), dec('0')))

// Issue units into stock: received purchase units × the item's conversion, to 3 places.
export const issueQuantity = (received: string, perPurchase: string): string =>
  dec(received).times(perPurchase).toFixed(3)

// The average cost after a receipt (spec: "Average cost"), per issue unit, to 4 places, rounded once:
// with Q₀ > 0, A₁ = (Q₀ × A₀ + V) ÷ (Q₀ + q); otherwise A₁ = V ÷ q. With Q₀ < 0 the stock already
// issued at A₀ is revalued: Q₀ × (A₁ − A₀), rounded to kobo (negative = the stores lose value).
export function averageAfter(input: {
  onHand: string
  average: string
  quantity: string
  value: string
}): { average: string; revaluation: string } {
  const q0 = dec(input.onHand)
  const q = dec(input.quantity)
  if (!q.greaterThan(0)) throw new Error('A receipt line moves at least some stock')
  const a1: Decimal = q0.greaterThan(0)
    ? q0.times(input.average).plus(input.value).dividedBy(q0.plus(q))
    : dec(input.value).dividedBy(q)
  const average = a1.toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
  const revaluation = q0.lessThan(0) ? toAmount(q0.times(average.minus(input.average))) : '0.00'
  return { average: average.toFixed(4), revaluation }
}

// What is still to come on a line: ordered less received, never below zero.
export const toCome = (ordered: string, received: string): string => {
  const left = dec(ordered).minus(received)
  return (left.isNegative() ? dec('0') : left).toFixed(3)
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "₦12,000.00 above what was received at the ordered price"
export const aboveReceivedWords = (amount: string) =>
  `${naira(amount)} above what was received at the ordered price`

// "2 cartons", "1.5 kg"
export const unitsText = (quantity: string, unit: string) => `${quantityText(quantity)} ${unit}`

export const expectedWords = (date: string | null) =>
  date ? `Expected ${formatRateDate(date)}` : 'No date given'

// --- Inputs --------------------------------------------------------------------------------------

const positiveQuantity = quantitySchema.refine((value) => dec(value).greaterThan(0), {
  message: 'Enter a quantity above 0',
})
const PRICE = /^\d{1,12}(\.\d{1,2})?$/
// D36: say what is wrong with the price typed.
export function priceProblem(value: string): string | undefined {
  if (PRICE.test(value)) return undefined
  if (value === '') return 'Enter the price'
  if (/^-\d/.test(value)) return "A price can't be below 0"
  if (/^\d+\.\d{3,}$/.test(value)) return 'Use up to 2 decimal places (kobo)'
  return 'Enter a price with up to 2 decimal places'
}
const price = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const problem = priceProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .transform((value) => toAmount(value))

export const orderLineInputSchema = z.object({
  storeItemId: idSchema,
  quantity: positiveQuantity,
  price,
})
export type OrderLineInput = z.input<typeof orderLineInputSchema>

export const orderFieldsSchema = z.object({
  propertyId: idSchema,
  storeId: idSchema,
  supplierId: idSchema,
  expectedDate: calendarDateSchema.optional(),
  note: z
    .string()
    .trim()
    .max(ORDER_NOTE_MAX, `Use ${ORDER_NOTE_MAX} characters or fewer`)
    .optional(),
  lines: z
    .array(orderLineInputSchema)
    .min(1, 'Add at least one item.')
    .max(ORDER_LINES_MAX, `Use ${ORDER_LINES_MAX} lines or fewer`)
    .refine((lines) => new Set(lines.map((l) => l.storeItemId)).size === lines.length, {
      message: 'Each item can be on the order once.',
    }),
})
export type OrderFieldsInput = z.input<typeof orderFieldsSchema>

export const createPurchaseOrderSchema = orderFieldsSchema.extend({ idempotencyKey: z.uuidv7() })
export type CreatePurchaseOrderInput = z.input<typeof createPurchaseOrderSchema>
export const updatePurchaseOrderSchema = orderFieldsSchema.extend({
  orderId: idSchema,
  version: z.number().int().min(1),
})
export type UpdatePurchaseOrderInput = z.input<typeof updatePurchaseOrderSchema>
export const submitPurchaseOrderSchema = z.object({
  orderId: idSchema,
  version: z.number().int().min(1),
  idempotencyKey: z.uuidv7(),
})
export const sendPurchaseOrderSchema = z.object({
  orderId: idSchema,
  method: z.enum(SEND_METHODS),
})
export const orderReasonSchema = z.object({ orderId: idSchema, reason: stockReasonSchema })
export const orderIdSchema = z.object({ orderId: idSchema })

export const listPurchaseOrdersSchema = z.object({
  propertyId: idSchema,
  status: purchaseOrderStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})
export type ListPurchaseOrdersInput = z.input<typeof listPurchaseOrdersSchema>

const enteredPin = z.string().regex(/^\d{4}$/, 'Enter your 4-digit PIN')

export const receiveGoodsSchema = z.object({
  orderId: idSchema,
  lines: z
    .array(z.object({ orderLineId: idSchema, quantity: quantitySchema }))
    .min(1, 'Enter what arrived on at least one line.')
    .max(ORDER_LINES_MAX)
    .refine((lines) => new Set(lines.map((l) => l.orderLineId)).size === lines.length, {
      message: 'Each line can be received once.',
    }),
  // Required: refused in the spec's words when missing ("Take a photo of the delivery note.").
  photo: receiptPhotoSchema.optional(),
  deliveryNote: z
    .string()
    .trim()
    .max(DELIVERY_NOTE_MAX, `Use ${DELIVERY_NOTE_MAX} characters or fewer`)
    .optional(),
  // Needed when any line is received above what is still to come.
  overReason: z.string().trim().max(200, 'Use 200 characters or fewer').optional(),
  pin: enteredPin,
  idempotencyKey: z.uuidv7(),
})
export type ReceiveGoodsInput = z.input<typeof receiveGoodsSchema>

// --- Views ---------------------------------------------------------------------------------------

export const purchaseOrderRowSchema = z.object({
  id: idSchema,
  number: z.string().nullable(),
  status: purchaseOrderStatusSchema,
  supplierName: z.string(),
  storeName: z.string(),
  orderDate: calendarDateSchema,
  expectedDate: calendarDateSchema.nullable(),
  total: z.string(),
  lines: z.number().int(),
  raisedByName: z.string(),
})
export type PurchaseOrderRow = z.infer<typeof purchaseOrderRowSchema>

export const purchaseOrderListSchema = z.object({
  items: z.array(purchaseOrderRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  hotelName: z.string(),
  can: z.object({ raise: z.boolean() }),
})
export type PurchaseOrderList = z.infer<typeof purchaseOrderListSchema>

export const purchaseOrderLineSchema = z.object({
  id: idSchema,
  storeItemId: idSchema,
  name: z.string(),
  purchaseUnit: z.string(),
  issueUnit: z.string(),
  perPurchase: z.string(),
  quantity: z.string(),
  price: z.string(),
  value: z.string(),
  received: z.string(),
  toCome: z.string(),
})
export type PurchaseOrderLine = z.infer<typeof purchaseOrderLineSchema>

export const goodsReceiptSchema = z.object({
  id: idSchema,
  number: z.string(),
  businessDate: calendarDateSchema,
  value: z.string(),
  receivedByName: z.string(),
  deliveryNote: z.string().nullable(),
  overReason: z.string().nullable(),
  journalNumber: z.string().nullable(),
  lines: z.array(
    z.object({
      name: z.string(),
      quantity: z.string(),
      purchaseUnit: z.string(),
      price: z.string(),
      value: z.string(),
      over: z.boolean(),
    }),
  ),
  // The bill against it (one per receipt), when there is one that isn't void.
  bill: z
    .object({ id: idSchema, supplierInvoiceNumber: z.string(), status: z.string() })
    .nullable(),
})
export type GoodsReceipt = z.infer<typeof goodsReceiptSchema>

export const purchaseOrderDetailSchema = z.object({
  id: idSchema,
  number: z.string().nullable(),
  status: purchaseOrderStatusSchema,
  version: z.number().int(),
  propertyId: idSchema,
  hotelName: z.string(),
  storeId: idSchema,
  storeName: z.string(),
  supplierId: idSchema,
  supplier: z.object({
    name: z.string(),
    email: z.string().nullable(),
    archived: z.boolean(),
  }),
  orderDate: calendarDateSchema,
  expectedDate: calendarDateSchema.nullable(),
  note: z.string().nullable(),
  total: z.string(),
  lines: z.array(purchaseOrderLineSchema),
  receipts: z.array(goodsReceiptSchema),
  raisedByName: z.string(),
  // Waiting: who it waits for. Approved: who approved it (null when within the raiser's limit).
  approval: z.object({ approverName: z.string(), requestedAt: z.iso.datetime() }).nullable(),
  approvedByName: z.string().nullable(),
  declined: z.object({ byName: z.string(), comment: z.string() }).nullable(),
  sent: z
    .object({ method: z.enum(SEND_METHODS), byName: z.string(), at: z.iso.datetime() })
    .nullable(),
  cancelReason: z.string().nullable(),
  closeReason: z.string().nullable(),
  closedByName: z.string().nullable(),
  // The reader's own purchase_order.approve limit (null = any; '0.00' without it).
  myLimit: z.string().nullable(),
  can: z.object({
    edit: z.boolean(),
    submit: z.boolean(),
    send: z.boolean(),
    receive: z.boolean(),
    cancel: z.boolean(),
    close: z.boolean(),
  }),
})
export type PurchaseOrderDetail = z.infer<typeof purchaseOrderDetailSchema>

export const orderOptionsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  stores: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      items: z.array(
        z.object({
          storeItemId: idSchema,
          name: z.string(),
          purchaseUnit: z.string(),
          issueUnit: z.string(),
          perPurchase: z.string(),
          below: z.boolean(),
        }),
      ),
    }),
  ),
  suppliers: z.array(z.object({ id: idSchema, name: z.string(), hasEmail: z.boolean() })),
  myLimit: z.string().nullable(),
})
export type OrderOptions = z.infer<typeof orderOptionsSchema>
