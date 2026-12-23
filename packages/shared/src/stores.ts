// Stores, items and stock counts (spec: docs/specs/stage-5-stores.md): each hotel's stores, the
// group's items, the stock per store and item, and blind counts whose difference posts to the ledger
// (above the hotel's count approval limit, after someone else approves it). Quantities are in issue
// units with up to 3 decimals, average cost is a rate with up to 4, and every value is money rounded
// once, half-up. The API checks every rule again; these drive the forms and the words.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import type { LedgerDepartment } from './ledger.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { formatRateDate } from './rates.ts'

export const STORE_KINDS = [
  'main',
  'kitchen',
  'bar',
  'housekeeping',
  'engineering',
  'fuel',
] as const
export type StoreKind = (typeof STORE_KINDS)[number]
export const storeKindSchema = z.enum(STORE_KINDS, 'Choose what the store holds')
export const STORE_KIND_LABELS: Record<StoreKind, string> = {
  main: 'Main store',
  kitchen: 'Kitchen',
  bar: 'Bar',
  housekeeping: 'Housekeeping',
  engineering: 'Engineering',
  fuel: 'Fuel',
}

export const STOCK_CATEGORIES = [
  'food',
  'beverage',
  'guest_supplies',
  'cleaning',
  'engineering',
  'fuel',
] as const
export type StockCategory = (typeof STOCK_CATEGORIES)[number]
export const stockCategorySchema = z.enum(STOCK_CATEGORIES, 'Choose a category')
export const STOCK_CATEGORY_LABELS: Record<StockCategory, string> = {
  food: 'Food',
  beverage: 'Beverage',
  guest_supplies: 'Guest supplies',
  cleaning: 'Cleaning',
  engineering: 'Engineering',
  fuel: 'Fuel',
}
// The department a category's count difference posts under (spec: "Posting a count").
export const STOCK_CATEGORY_DEPARTMENTS: Record<StockCategory, LedgerDepartment> = {
  food: 'food',
  beverage: 'beverage',
  guest_supplies: 'rooms',
  cleaning: 'rooms',
  engineering: 'maintenance',
  fuel: 'utilities',
}
// The seeded chart's stock and cost account per category (spec: "Accounts").
export const DEFAULT_STOCK_ACCOUNTS: Record<StockCategory, { stock: string; cost: string }> = {
  food: { stock: '1310', cost: '5110' },
  beverage: { stock: '1320', cost: '5120' },
  guest_supplies: { stock: '1330', cost: '5210' },
  cleaning: { stock: '1330', cost: '5210' },
  engineering: { stock: '1330', cost: '6310' },
  fuel: { stock: '1340', cost: '6430' },
}

// Brick 10 adds receipts (a goods received note's lines); brick 11 issues and transfers out and in.
export const STOCK_MOVEMENT_KINDS = [
  'opening',
  'count',
  'receipt',
  'issue',
  'transfer_out',
  'transfer_in',
] as const
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number]

export const STOCK_COUNT_STATUSES = ['pending_approval', 'posted', 'cancelled'] as const
export type StockCountStatus = (typeof STOCK_COUNT_STATUSES)[number]
export const STOCK_COUNT_STATUS_LABELS: Record<StockCountStatus, string> = {
  pending_approval: 'Waiting for approval',
  posted: 'Posted',
  cancelled: 'Cancelled',
}

// A hotel's count approval limit until someone changes it (plan ⚑ 10).
export const DEFAULT_COUNT_LIMIT = '50000.00'

export const STORE_NAME_MAX = 60
export const STOCK_ITEM_NAME_MAX = 80
export const STOCK_UNIT_MAX = 20
export const STOCK_REASON_MIN = 3

// numeric(14,3): up to 11 digits before the point, up to 3 after; never negative when typed.
const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/
// numeric(14,4): a rate per issue unit.
const UNIT_COST = /^\d{1,10}(\.\d{1,4})?$/

// The words say what is wrong with what was typed (D36): blank, below 0, or too many decimals.
export function quantityProblem(value: string): string | undefined {
  if (QUANTITY.test(value)) return undefined
  if (value === '') return 'Enter a quantity'
  if (/^-\d/.test(value)) return "A quantity can't be below 0"
  if (/^\d+\.\d{4,}$/.test(value)) return 'Use up to 3 decimal places'
  return 'Enter a quantity with up to 3 decimal places'
}

export const quantitySchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const problem = quantityProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
  .transform((value) => dec(value).toFixed(3))

export const unitCostSchema = z
  .string()
  .trim()
  .regex(UNIT_COST, 'Enter a cost with up to 4 decimal places')
  .transform((value) => dec(value).toFixed(4))

const positiveQuantity = quantitySchema.refine((value) => dec(value).greaterThan(0), {
  message: 'Enter a number above 0',
})

// quantity × unit cost, rounded once, half-up (non-negotiable 5).
export const stockValue = (quantity: string, unitCost: string): string =>
  toAmount(dec(quantity).times(unitCost))

// A count's sizes from its line values: short (the shortages, as a positive amount), over, net, and
// the size the limit is checked against: the shortage or the net, whichever is larger, so overages
// can't hide a shortage under the limit.
export function countSizes(values: readonly string[]): {
  short: string
  over: string
  net: string
  size: string
} {
  let short = dec('0')
  let over = dec('0')
  for (const value of values) {
    if (dec(value).isNegative()) short = short.plus(dec(value).abs())
    else over = over.plus(value)
  }
  const net = over.minus(short)
  return {
    short: toAmount(short),
    over: toAmount(over),
    net: toAmount(net),
    size: toAmount(short.greaterThan(net.abs()) ? short : net.abs()),
  }
}

// "12", "2.5", "0.125": a quantity without trailing zeros.
export const quantityText = (quantity: string): string => dec(quantity).toString()

// "12 bottles", "−2.5 kg"
export function formatStockQuantity(quantity: string, unit: string): string {
  const text = quantityText(quantity).replace(/^-/, '−')
  return `${text} ${unit}`
}

// "₦1,250.5000" would read oddly: costs show 2 decimals unless the 3rd or 4th matter.
export function formatUnitCost(cost: string): string {
  const value = dec(cost)
  const [whole = '0', fraction = '00'] = value
    .abs()
    .toFixed(Math.max(2, value.decimalPlaces()))
    .split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${value.isNegative() ? '−' : ''}₦${grouped}.${fraction}`
}

// At or below the reorder level (spec: "Below reorder level").
export const isBelowReorder = (onHand: string, reorder: string): boolean =>
  dec(onHand).lessThanOrEqualTo(reorder)

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "₦12,400.00 short", "₦3,000.00 over", "No difference"
export function stockDifferenceWords(total: string): string {
  const value = dec(total)
  if (value.isZero()) return 'No difference'
  return `${naira(toAmount(value.abs()))} ${value.isNegative() ? 'short' : 'over'}`
}

// "3 items below reorder level"
export function belowReorderWords(n: number): string {
  return `${n} ${n === 1 ? 'item' : 'items'} below reorder level`
}

// "Stores ₦2,400,000.00 · ledger ₦2,400,000.00" (spec: "Opening stock").
export function storesLedgerWords(stores: string, ledger: string): string {
  return `Stores ${naira(stores)} · ledger ${naira(ledger)}`
}

export const countDateWords = (date: string) => `Counted ${formatRateDate(date)}`

// --- Inputs --------------------------------------------------------------------------------------

const name = (max: number) =>
  z.string().trim().min(2, 'Use at least 2 characters').max(max, `Use ${max} characters or fewer`)

const unit = z
  .string()
  .trim()
  .min(1, 'Enter the unit, like bottle or kg')
  .max(STOCK_UNIT_MAX, `Use ${STOCK_UNIT_MAX} characters or fewer`)

export const stockReasonSchema = z
  .string()
  .trim()
  .min(STOCK_REASON_MIN, 'Say why in a few words')
  .max(200, 'Use 200 characters or fewer')

export const storeFieldsSchema = z.object({ name: name(STORE_NAME_MAX), kind: storeKindSchema })
export type StoreFields = z.input<typeof storeFieldsSchema>
export const createStoreSchema = storeFieldsSchema.extend({ propertyId: idSchema })
export const updateStoreSchema = storeFieldsSchema.extend({
  storeId: idSchema,
  version: z.number().int().min(1),
})
export const archiveStoreSchema = z.object({ storeId: idSchema, reason: stockReasonSchema })

export const stockItemFieldsSchema = z.object({
  name: name(STOCK_ITEM_NAME_MAX),
  category: stockCategorySchema,
  purchaseUnit: unit,
  issueUnit: unit,
  // How many issue units are in one purchase unit (carton = 24 bottles).
  perPurchase: positiveQuantity,
})
export type StockItemFields = z.input<typeof stockItemFieldsSchema>
export const createStockItemSchema = stockItemFieldsSchema
export const updateStockItemSchema = stockItemFieldsSchema.extend({
  itemId: idSchema,
  version: z.number().int().min(1),
})
export const archiveStockItemSchema = z.object({ itemId: idSchema, reason: stockReasonSchema })
export const listStockItemsSchema = z.object({
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

const levels = {
  par: quantitySchema,
  reorder: quantitySchema,
}
const levelsRefine = (v: { par: string; reorder: string }) =>
  dec(v.reorder).lessThanOrEqualTo(v.par)
const levelsMessage = { path: ['reorder'], message: 'Reorder at must be at or below par' }

export const addToStoreSchema = z
  .object({ storeId: idSchema, itemId: idSchema, ...levels })
  .refine(levelsRefine, levelsMessage)
export type AddToStoreInput = z.input<typeof addToStoreSchema>
export const setLevelsSchema = z
  .object({ storeItemId: idSchema, ...levels })
  .refine(levelsRefine, levelsMessage)
export type SetLevelsInput = z.input<typeof setLevelsSchema>
export const setOpeningStockSchema = z.object({
  storeItemId: idSchema,
  quantity: quantitySchema,
  unitCost: unitCostSchema,
  // Needed once the hotel is live: opening stock then changes the books' stock (setup_changed).
  reason: stockReasonSchema.optional(),
  idempotencyKey: z.uuidv7(),
})
export type SetOpeningStockInput = z.input<typeof setOpeningStockSchema>

const enteredPin = z.string().regex(/^\d{4}$/, 'Enter your 4-digit PIN')

export const submitStockCountSchema = z.object({
  storeId: idSchema,
  lines: z
    .array(z.object({ storeItemId: idSchema, counted: quantitySchema }))
    .min(1, 'Count at least one item.')
    .max(1000)
    .refine((lines) => new Set(lines.map((l) => l.storeItemId)).size === lines.length, {
      message: 'Each item can be counted once.',
    }),
  pin: enteredPin,
  idempotencyKey: z.uuidv7(),
})
export type SubmitStockCountInput = z.input<typeof submitStockCountSchema>
export const cancelCountSchema = z.object({ countId: idSchema, reason: stockReasonSchema })
export const setCountLimitSchema = z.object({
  propertyId: idSchema,
  limit: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places')
    .transform((value) => toAmount(value)),
  reason: stockReasonSchema,
})

// --- Views ---------------------------------------------------------------------------------------

export const storeSummarySchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: storeKindSchema,
  archived: z.boolean(),
  items: z.number().int(),
  // Everyone sees how many are below reorder level; the value is null without STOCK_VALUE_READERS.
  belowReorder: z.number().int(),
  value: z.string().nullable(),
  waiting: z.boolean(),
})
export type StoreSummary = z.infer<typeof storeSummarySchema>

export const storesLedgerLineSchema = z.object({
  companyName: z.string(),
  accountNumber: z.string(),
  accountName: z.string(),
  // What the stores hold now, and what was sent between them and not yet received (brick 11).
  stores: z.string(),
  onTheWay: z.string(),
  ledger: z.string(),
  // stores + on the way − ledger.
  difference: z.string(),
})
export type StoresLedgerLine = z.infer<typeof storesLedgerLineSchema>

export const storesViewSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  stores: z.array(storeSummarySchema),
  countLimit: z.string(),
  canSetUp: z.boolean(),
  canCount: z.boolean(),
  canChangeLimit: z.boolean(),
  // The hotel's company's stock accounts against Stores, for someone who reads its ledger.
  ledger: z.array(storesLedgerLineSchema).nullable(),
})
export type StoresView = z.infer<typeof storesViewSchema>

export const stockItemSchema = z.object({
  id: idSchema,
  name: z.string(),
  category: stockCategorySchema,
  purchaseUnit: z.string(),
  issueUnit: z.string(),
  perPurchase: z.string(),
  archived: z.boolean(),
  version: z.number().int(),
  stores: z.number().int(),
})
export type StockItem = z.infer<typeof stockItemSchema>

export const storeLineSchema = z.object({
  storeItemId: idSchema,
  itemId: idSchema,
  name: z.string(),
  category: stockCategorySchema,
  issueUnit: z.string(),
  par: z.string(),
  reorder: z.string(),
  // Null without STOCK_VALUE_READERS (the count is blind); `below` is for everyone, null if archived.
  onHand: z.string().nullable(),
  averageCost: z.string().nullable(),
  value: z.string().nullable(),
  below: z.boolean().nullable(),
  // Opening stock can still be typed (nothing but opening has moved it).
  openingOpen: z.boolean(),
  archived: z.boolean(),
})
export type StoreLine = z.infer<typeof storeLineSchema>

export const countSummarySchema = z.object({
  id: idSchema,
  status: z.enum(STOCK_COUNT_STATUSES),
  businessDate: z.string(),
  // Null without STOCK_VALUE_READERS (the count is blind).
  total: z.string().nullable(),
  counted: z.number().int(),
  submittedByName: z.string(),
  approverName: z.string().nullable(),
})
export type CountSummary = z.infer<typeof countSummarySchema>

export const storeDetailSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  hotelName: z.string(),
  name: z.string(),
  kind: storeKindSchema,
  archived: z.boolean(),
  version: z.number().int(),
  lines: z.array(storeLineSchema),
  belowReorder: z.number().int(),
  value: z.string().nullable(),
  counts: z.array(countSummarySchema),
  canSetUp: z.boolean(),
  canCount: z.boolean(),
  // The hotel is live: opening stock then needs a reason.
  live: z.boolean(),
})
export type StoreDetail = z.infer<typeof storeDetailSchema>

// What the counter sees before submitting: names and units, never a quantity.
export const countSheetSchema = z.object({
  storeId: idSchema,
  storeName: z.string(),
  hotelName: z.string(),
  items: z.array(
    z.object({
      storeItemId: idSchema,
      name: z.string(),
      category: stockCategorySchema,
      issueUnit: z.string(),
    }),
  ),
  // Another count of this store waits for approval: a new one can't be submitted.
  waiting: z.boolean(),
})
export type CountSheet = z.infer<typeof countSheetSchema>

// Expected, difference, cost and value are null without STOCK_VALUE_READERS: the counter sees
// what they typed, never what was expected.
export const stockCountLineSchema = z.object({
  name: z.string(),
  issueUnit: z.string(),
  expected: z.string().nullable(),
  counted: z.string(),
  difference: z.string().nullable(),
  unitCost: z.string().nullable(),
  value: z.string().nullable(),
})
export type StockCountLine = z.infer<typeof stockCountLineSchema>

export const countViewSchema = z.object({
  id: idSchema,
  storeId: idSchema,
  storeName: z.string(),
  propertyId: idSchema,
  hotelName: z.string(),
  status: z.enum(STOCK_COUNT_STATUSES),
  businessDate: z.string(),
  // Net, shortages and overages; null without STOCK_VALUE_READERS.
  total: z.string().nullable(),
  short: z.string().nullable(),
  over: z.string().nullable(),
  limit: z.string(),
  submittedByName: z.string(),
  submittedAt: z.iso.datetime(),
  // Who it waits for, or who approved it.
  approverName: z.string().nullable(),
  postedBusinessDate: z.string().nullable(),
  journalNumber: z.string().nullable(),
  cancelReason: z.string().nullable(),
  cancelledByName: z.string().nullable(),
  lines: z.array(stockCountLineSchema),
  // Items left out, with what they were worth at submit (null without STOCK_VALUE_READERS).
  notCounted: z.array(
    z.object({ name: z.string(), issueUnit: z.string(), value: z.string().nullable() }),
  ),
  notCountedValue: z.string().nullable(),
  canCancel: z.boolean(),
})
export type CountView = z.infer<typeof countViewSchema>
