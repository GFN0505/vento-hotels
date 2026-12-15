// Bills against a goods received note (Stage 5 brick 10, spec: "Bill against a receipt"): brick 6's
// bill, one per GRN, its lines the GRN's lines filled with the received value and changed to what
// the supplier's invoice says. Each line is on goods received not invoiced (GRNI); approving posts
// per receipt line Dr GRNI its received value and the difference to the category's cost account,
// so GRNI for that receipt clears to zero. A bill whose total before VAT is above the receipt's
// value is `bill_over_order`: approved only by another bill approver, never its enterer.
import {
  type CreateReceiptBillInput,
  createReceiptBillSchema,
  dec,
  defaultDueDate,
  STOCK_CATEGORY_DEPARTMENTS,
  type StockCategory,
  toAmount,
  type UnbilledReceipt,
  type UpdateReceiptBillInput,
  updateReceiptBillSchema,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { billLines, bills, suppliers } from '../db/schema/payables.ts'
import { goodsReceiptLines, goodsReceipts, purchaseOrders } from '../db/schema/purchase-orders.ts'
import { ensureChart } from '../ledger/chart.ts'
import type { CleanLine } from '../ledger/journals.ts'
import { stockAccounts } from '../stores/ledger.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { billView } from './bill-view.ts'
import { type BillRow, findBill, lockDraft, numberTaken, requireEnter } from './bills.ts'
import { controlAccount, loadBillHotel, type Tx } from './context.ts'
import {
  billChanged,
  billFromReceipt,
  goodsReceiptNotFound,
  keyReused,
  notPositive,
  receiptBilled,
  vatTooHigh,
} from './errors.ts'

type Reader = Pick<Database, 'select'>
type ReceiptRow = typeof goodsReceipts.$inferSelect
type ReceiptLineRow = typeof goodsReceiptLines.$inferSelect

// --- Reading ---------------------------------------------------------------------------------------

const unbilled = sql`not exists (
  select 1 from ${bills} b where b.goods_receipt_id = ${goodsReceipts.id} and b.status <> 'void'
)`

// The hotel's goods received notes not yet billed, newest first, with their lines.
export async function unbilledReceipts(
  db: Reader,
  access: Access,
  propertyId: string,
): Promise<{ items: UnbilledReceipt[] }> {
  requireEnter(access)
  const { hotel } = await loadBillHotel(db, access, propertyId)
  const rows = await db
    .select({
      receipt: goodsReceipts,
      orderNumber: purchaseOrders.number,
      supplierName: suppliers.name,
    })
    .from(goodsReceipts)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.orderId))
    .innerJoin(suppliers, eq(suppliers.id, goodsReceipts.supplierId))
    .where(
      and(
        eq(goodsReceipts.organizationId, access.organizationId),
        eq(goodsReceipts.propertyId, hotel.id),
        unbilled,
      ),
    )
    .orderBy(sql`${goodsReceipts.createdAt} desc`)
    .limit(100)
  const lines = rows.length
    ? await db
        .select()
        .from(goodsReceiptLines)
        .where(
          inArray(
            goodsReceiptLines.receiptId,
            rows.map((r) => r.receipt.id),
          ),
        )
        .orderBy(asc(goodsReceiptLines.lineNo))
    : []
  return {
    items: rows.map((r) => ({
      id: r.receipt.id,
      number: r.receipt.number,
      orderNumber: r.orderNumber ?? '',
      supplierId: r.receipt.supplierId,
      supplierName: r.supplierName,
      businessDate: r.receipt.businessDate,
      value: toAmount(r.receipt.value),
      lines: lines
        .filter((l) => l.receiptId === r.receipt.id)
        .map((l) => ({
          id: l.id,
          name: l.itemName,
          quantity: dec(l.quantity).toFixed(3),
          purchaseUnit: l.purchaseUnit,
          value: toAmount(l.value),
        })),
    })),
  }
}

export async function receiptLinesOf(db: Reader, receiptId: string): Promise<ReceiptLineRow[]> {
  return db
    .select()
    .from(goodsReceiptLines)
    .where(eq(goodsReceiptLines.receiptId, receiptId))
    .orderBy(asc(goodsReceiptLines.lineNo))
}

// How much the bill's total before VAT is above what was received at the ordered price; null when
// it isn't.
export function overOrderOf(subtotal: string, received: string): string | null {
  const over = dec(subtotal).minus(received)
  return over.greaterThan(0) ? toAmount(over) : null
}

// The receipt a bill is against, with its lines and order number, for the bill page.
export async function receiptOfBill(db: Reader, bill: BillRow) {
  if (!bill.goodsReceiptId) return null
  const [row] = await db
    .select({ receipt: goodsReceipts, orderNumber: purchaseOrders.number })
    .from(goodsReceipts)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.orderId))
    .where(eq(goodsReceipts.id, bill.goodsReceiptId))
  if (!row) return null
  const lines = await receiptLinesOf(db, row.receipt.id)
  const billed = await db
    .select({ receiptLineId: billLines.goodsReceiptLineId, amount: billLines.amount })
    .from(billLines)
    .where(eq(billLines.billId, bill.id))
  return {
    id: row.receipt.id,
    number: row.receipt.number,
    value: toAmount(row.receipt.value),
    orderId: row.receipt.orderId,
    orderNumber: row.orderNumber ?? '',
    lines: lines.map((l) => ({
      id: l.id,
      name: l.itemName,
      quantity: dec(l.quantity).toFixed(3),
      purchaseUnit: l.purchaseUnit,
      value: toAmount(l.value),
      billed: toAmount(billed.find((b) => b.receiptLineId === l.id)?.amount ?? '0'),
    })),
  }
}

// Is this bill over its receipt (bill_over_order)? null for a bill not against a receipt.
export async function billOverOrder(db: Reader, bill: BillRow): Promise<string | null> {
  if (!bill.goodsReceiptId) return null
  const [row] = await db
    .select({ value: goodsReceipts.value })
    .from(goodsReceipts)
    .where(eq(goodsReceipts.id, bill.goodsReceiptId))
  return row ? overOrderOf(bill.subtotal, row.value) : null
}

// --- Posting (payables/bills.ts postApproval) ---------------------------------------------------------

// Per receipt line: Dr GRNI its received value; the difference (billed − received) Dr the
// category's cost account, or Cr when billed less. Lines the bill leaves at ₦0 still clear GRNI.
// A receipt taken while finance was off has no journal, so nothing sits on GRNI for it: its bill
// debits the category's stock account with the received value instead (putting the stock on the
// books now), with the same difference line.
export async function receiptPostingLines(
  tx: Tx,
  bill: BillRow,
  entityId: string,
  propertyId: string,
): Promise<{ lines: CleanLine[]; receiptNumber: string; orderId: string; value: string }> {
  const [receipt] = await tx
    .select()
    .from(goodsReceipts)
    .where(eq(goodsReceipts.id, bill.goodsReceiptId ?? ''))
  if (!receipt) throw goodsReceiptNotFound()
  const receiptLines = await receiptLinesOf(tx, receipt.id)
  const billed = await tx
    .select({ receiptLineId: billLines.goodsReceiptLineId, amount: billLines.amount })
    .from(billLines)
    .where(eq(billLines.billId, bill.id))
  const grni = await controlAccount(tx, entityId, 'grni')
  const accounts = await stockAccounts(tx, entityId)
  const lines: CleanLine[] = []
  for (const r of receiptLines) {
    const category = r.category as StockCategory
    const department = STOCK_CATEGORY_DEPARTMENTS[category]
    const amount = billed.find((b) => b.receiptLineId === r.id)?.amount ?? '0'
    lines.push({
      accountId: receipt.journalId ? grni : accounts[category].stock.accountId,
      propertyId,
      department,
      debit: toAmount(r.value),
      credit: '0.00',
      memo: `${r.itemName} · ${receipt.number}`,
    })
    const difference = dec(amount).minus(r.value)
    if (difference.isZero()) continue
    const cost = accounts[category].cost
    lines.push({
      accountId: cost.accountId,
      propertyId,
      department,
      debit: difference.greaterThan(0) ? toAmount(difference) : '0.00',
      credit: difference.isNegative() ? toAmount(difference.abs()) : '0.00',
      memo: `${r.itemName} · billed ${difference.greaterThan(0) ? 'above' : 'below'} received`,
    })
  }
  return { lines, receiptNumber: receipt.number, orderId: receipt.orderId, value: receipt.value }
}

// A received order closes itself once every receipt on it has an approved bill.
export async function closeOrderIfBilled(tx: Tx, access: Access, orderId: string): Promise<void> {
  const [order] = await tx
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, orderId))
    .for('update')
  if (order?.status !== 'received') return
  const [open] = await tx
    .select({ id: goodsReceipts.id })
    .from(goodsReceipts)
    .where(
      and(
        eq(goodsReceipts.orderId, orderId),
        sql`not exists (
          select 1 from ${bills} b where b.goods_receipt_id = ${goodsReceipts.id}
            and b.status in ('approved', 'part_paid', 'paid')
        )`,
      ),
    )
    .limit(1)
  if (open) return
  const now = new Date()
  await tx
    .update(purchaseOrders)
    .set({
      status: 'closed',
      closedAt: now,
      closedByName: 'Vento',
      version: order.version + 1,
      updatedAt: now,
    })
    .where(eq(purchaseOrders.id, orderId))
  await recordAudit(tx, access, {
    action: 'purchase_order.closed',
    entityType: 'purchase_order',
    entityId: orderId,
    propertyId: order.propertyId,
    before: { status: 'received' },
    after: { status: 'closed', number: order.number, every_receipt_billed: true },
  })
}

// --- Drafts ------------------------------------------------------------------------------------------

type Fields = {
  supplierInvoiceNumber: string
  billDate: string
  dueDate?: string | undefined
  lines: { receiptLineId: string; amount: string }[]
  inputVat?: string | undefined
}

// The bill's lines checked against the receipt's lines, and its totals.
async function cleanReceiptBill(db: Reader, receipt: ReceiptRow, fields: Fields) {
  const receiptLines = await receiptLinesOf(db, receipt.id)
  const amounts = new Map(fields.lines.map((l) => [l.receiptLineId, toAmount(l.amount)]))
  for (const id of amounts.keys()) {
    if (!receiptLines.some((r) => r.id === id)) throw goodsReceiptNotFound()
  }
  const subtotal = toAmount(
    [...amounts.values()].reduce((sum, amount) => sum.plus(amount), dec('0')),
  )
  if (!dec(subtotal).greaterThan(0)) throw notPositive('lines')
  const inputVat = toAmount(fields.inputVat ?? '0')
  if (dec(inputVat).greaterThan(subtotal)) throw vatTooHigh()
  const [supplier] = await db
    .select({ name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.id, receipt.supplierId))
  return {
    receiptLines,
    amounts,
    subtotal,
    inputVat,
    total: toAmount(dec(subtotal).plus(inputVat)),
    dueDate: fields.dueDate ?? defaultDueDate(fields.billDate),
    supplierName: supplier?.name ?? '',
    overOrder: overOrderOf(subtotal, receipt.value),
  }
}

type Clean = Awaited<ReturnType<typeof cleanReceiptBill>>

async function writeReceiptLines(
  tx: Tx,
  access: Access,
  bill: { id: string; entityId: string },
  clean: Clean,
  receipt: ReceiptRow,
) {
  const receiptNumber = receipt.number
  const grni = await controlAccount(tx, bill.entityId, 'grni')
  // No receipt journal (finance was off): the lines sit on stock, as receiptPostingLines posts them.
  const accounts = receipt.journalId ? null : await stockAccounts(tx, bill.entityId)
  const rows = clean.receiptLines.flatMap((r) => {
    const amount = clean.amounts.get(r.id) ?? '0.00'
    if (!dec(amount).greaterThan(0)) return []
    return [
      {
        organizationId: access.organizationId,
        entityId: bill.entityId,
        billId: bill.id,
        accountId: accounts ? accounts[r.category as StockCategory].stock.accountId : grni,
        department: STOCK_CATEGORY_DEPARTMENTS[r.category as StockCategory],
        description: `${r.itemName} · ${receiptNumber}`,
        amount,
        goodsReceiptLineId: r.id,
      },
    ]
  })
  await tx.insert(billLines).values(rows.map((row, index) => ({ ...row, lineNo: index + 1 })))
}

async function findReceipt(db: Reader, access: Access, receiptId: string): Promise<ReceiptRow> {
  const [row] = await db
    .select()
    .from(goodsReceipts)
    .where(
      and(
        eq(goodsReceipts.id, receiptId),
        eq(goodsReceipts.organizationId, access.organizationId),
        scopeToProperties(access, goodsReceipts.propertyId),
      ),
    )
  if (!row) throw goodsReceiptNotFound()
  return row
}

async function billedAlready(db: Reader, receiptId: string, exceptBillId?: string) {
  const [row] = await db
    .select({ id: bills.id })
    .from(bills)
    .where(
      and(
        eq(bills.goodsReceiptId, receiptId),
        ne(bills.status, 'void'),
        exceptBillId ? ne(bills.id, exceptBillId) : undefined,
      ),
    )
  return Boolean(row)
}

const auditedReceiptBill = (clean: Clean, fields: Fields, receipt: ReceiptRow, hotel: string) => ({
  supplierName: clean.supplierName,
  hotelName: hotel,
  supplierInvoiceNumber: fields.supplierInvoiceNumber,
  billDate: fields.billDate,
  dueDate: clean.dueDate,
  subtotal: clean.subtotal,
  inputVat: clean.inputVat,
  total: clean.total,
  goodsReceiptNumber: receipt.number,
  receivedValue: toAmount(receipt.value),
  overOrder: clean.overOrder,
})

export async function createReceiptBill(db: Database, access: Access, raw: CreateReceiptBillInput) {
  requireEnter(access)
  const input = createReceiptBillSchema.parse(raw)
  const [replay] = await db
    .select()
    .from(bills)
    .where(
      and(
        eq(bills.organizationId, access.organizationId),
        eq(bills.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (replay) {
    if (replay.enteredByMemberId !== access.memberId) throw keyReused()
    return billView(db, access, replay)
  }
  const receipt = await findReceipt(db, access, input.goodsReceiptId)
  if (await billedAlready(db, receipt.id)) throw receiptBilled(receipt.number)
  const where = await loadBillHotel(db, access, receipt.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  const clean = await cleanReceiptBill(db, receipt, input)
  const taken = await numberTaken(
    db,
    receipt.supplierId,
    clean.supplierName,
    input.supplierInvoiceNumber,
  )
  if (taken) throw taken
  try {
    const bill = await db.transaction(async (tx) => {
      const { hotel } = await loadBillHotel(tx, access, receipt.propertyId, { hold: true })
      const [made] = await tx
        .insert(bills)
        .values({
          organizationId: access.organizationId,
          entityId: hotel.entityId,
          propertyId: hotel.id,
          supplierId: receipt.supplierId,
          supplierInvoiceNumber: input.supplierInvoiceNumber,
          billDate: input.billDate,
          dueDate: clean.dueDate,
          subtotal: clean.subtotal,
          inputVat: clean.inputVat,
          total: clean.total,
          enteredByMemberId: access.memberId,
          enteredByName: access.userName,
          goodsReceiptId: receipt.id,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw billChanged()
      await writeReceiptLines(tx, access, made, clean, receipt)
      await recordAudit(tx, access, {
        action: 'bill.created',
        entityType: 'bill',
        entityId: made.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: auditedReceiptBill(clean, input, receipt, hotel.name),
      })
      return made
    })
    return billView(db, access, bill)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const constraint = violatedConstraint(error)
      if (constraint === 'bills_one_per_receipt') throw receiptBilled(receipt.number)
      if (constraint === 'bills_invoice_number_unique') {
        throw (
          (await numberTaken(
            db,
            receipt.supplierId,
            clean.supplierName,
            input.supplierInvoiceNumber,
          )) ?? error
        )
      }
      const [again] = await db
        .select()
        .from(bills)
        .where(
          and(
            eq(bills.organizationId, access.organizationId),
            eq(bills.idempotencyKey, input.idempotencyKey),
          ),
        )
      if (again) return billView(db, access, again)
    }
    throw error
  }
}

export async function updateReceiptBill(db: Database, access: Access, raw: UpdateReceiptBillInput) {
  requireEnter(access)
  const input = updateReceiptBillSchema.parse(raw)
  const current = await findBill(db, access, input.billId)
  if (!current.goodsReceiptId) throw billFromReceipt()
  const receipt = await findReceipt(db, access, current.goodsReceiptId)
  const clean = await cleanReceiptBill(db, receipt, input)
  const taken = await numberTaken(
    db,
    receipt.supplierId,
    clean.supplierName,
    input.supplierInvoiceNumber,
    current.id,
  )
  if (taken) throw taken
  const bill = await db.transaction(async (tx) => {
    const { hotel } = await loadBillHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.billId, input.version)
    await tx.delete(billLines).where(eq(billLines.billId, draft.id))
    const [saved] = await tx
      .update(bills)
      .set({
        supplierInvoiceNumber: input.supplierInvoiceNumber,
        billDate: input.billDate,
        dueDate: clean.dueDate,
        subtotal: clean.subtotal,
        inputVat: clean.inputVat,
        total: clean.total,
        version: draft.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(bills.id, draft.id), isNull(bills.voidedAt)))
      .returning()
    if (!saved) throw billChanged()
    await writeReceiptLines(tx, access, saved, clean, receipt)
    await recordAudit(tx, access, {
      action: 'bill.updated',
      entityType: 'bill',
      entityId: saved.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { supplierInvoiceNumber: draft.supplierInvoiceNumber, total: draft.total },
      after: auditedReceiptBill(clean, input, receipt, hotel.name),
    })
    return saved
  })
  return billView(db, access, bill)
}
