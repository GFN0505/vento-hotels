// Supplier bills (spec: "Bill", "Statuses", "Approval"): entered by finance, the GM or the
// storekeeper (`bill.enter`) at a hotel they work at, for that hotel's company. `draft →
// pending_approval → approved → part_paid → paid`, or `void`. Approving posts the bill's journal
// (Dr each line's account by hotel and department, Dr input VAT, Cr accounts payable) dated the bill
// date. Nobody approves a bill they entered (stage-6 test fixes, D42), except the owner, whose own is
// self-approved (decision 0041). Anyone else with `bill.approve` and a limit covering the total
// approves directly; otherwise Submit for approval asks one approver in the inbox (approval kind
// `bill`, waits 30 days like a journal; never the enterer; limit and state re-checked at the yes).
import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  type BillFields,
  type BillNumberCheckInput,
  billFieldsSchema,
  billNumberCheckSchema,
  billTotals,
  type CreateBillInput,
  createBillSchema,
  dec,
  defaultDueDate,
  formatMoney,
  formatRateDate,
  LEDGER_DEPARTMENT_LABELS,
  newId,
  type UpdateBillInput,
  updateBillSchema,
} from '@vento/shared'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { approvals } from '../db/schema/approvals.ts'
import { ledgerAccounts } from '../db/schema/ledger.ts'
import {
  billLines,
  billPayments,
  bills,
  invoiceNumberKeySql,
  suppliers,
} from '../db/schema/payables.ts'
import { ensureChart } from '../ledger/chart.ts'
import type { Company } from '../ledger/context.ts'
import { requireJournalDate } from '../ledger/journals.ts'
import { type Access, can } from '../tenancy/access.ts'
import { billView } from './bill-view.ts'
import {
  type BillHotel,
  controlAccount,
  loadBillHotel,
  requirePayables,
  type Tx,
} from './context.ts'
import {
  accountNotUsable,
  approvalRequired,
  billChanged,
  billFromReceipt,
  billHasPayments,
  billMonthLocked,
  billNotDraft,
  billNotFound,
  billNumberTaken,
  cantVoid,
  ENTER_ONLY,
  keyReused,
  noPermission,
  overOrderNeedsAnother,
  ownBillNeedsAnother,
  supplierArchived,
  supplierNotFound,
} from './errors.ts'
import { takeOutOpeningBill } from './opening.ts'
import { postDocument } from './post.ts'
import { billOverOrder, closeOrderIfBilled, receiptPostingLines } from './receipt-bills.ts'

export type BillRow = typeof bills.$inferSelect
type LineRow = typeof billLines.$inferSelect

export const requireEnter = (access: Access) => requirePayables(access, ['bill.enter'], ENTER_ONLY)

// The reader's bill.approve limit: null = any, '0.00' without the permission.
export const approveLimitOf = (access: Access): string | null =>
  can(access, 'bill.approve') ? access.rules['bill.approve'].limit : '0.00'

export const withinLimit = (access: Access, total: string) => {
  const limit = approveLimitOf(access)
  return limit === null || dec(total).lessThanOrEqualTo(limit)
}

// --- Loading and locking ------------------------------------------------------------------------------

// A bill in the member's organization and hotels, else "not found".
export async function findBill(db: Pick<Database, 'select'>, access: Access, billId: string) {
  const [row] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.id, billId), eq(bills.organizationId, access.organizationId)))
  if (!row) throw billNotFound()
  if (!(access.allProperties || access.propertyIds.includes(row.propertyId))) throw billNotFound()
  return row
}

// The bill row FOR UPDATE: every change to a bill (and an approval's answer) takes it first.
export async function lockBill(tx: Tx, organizationId: string, billId: string) {
  const [row] = await tx
    .select()
    .from(bills)
    .where(and(eq(bills.id, billId), eq(bills.organizationId, organizationId)))
    .for('update')
  if (!row) throw billNotFound()
  return row
}

export async function linesOf(db: Pick<Database, 'select'>, billId: string) {
  return db
    .select()
    .from(billLines)
    .where(eq(billLines.billId, billId))
    .orderBy(asc(billLines.lineNo))
}

// Whether the bill's approval request is still open (a lapsed one leaves the bill a draft again).
export async function openApproval(db: Pick<Database, 'select'>, bill: BillRow, now = new Date()) {
  if (bill.status !== 'pending_approval' || !bill.approvalId) return null
  const [row] = await db.select().from(approvals).where(eq(approvals.id, bill.approvalId))
  if (row?.status !== 'pending' || row.expiresAt.getTime() <= now.getTime()) return null
  return row
}

// What the bill shows: a bill whose request lapsed (expired) is a draft again.
export async function shownStatus(db: Pick<Database, 'select'>, bill: BillRow) {
  if (bill.status !== 'pending_approval') return bill.status
  return (await openApproval(db, bill)) ? 'pending_approval' : 'draft'
}

// A draft, made a draft again if its request lapsed.
export async function lockDraft(tx: Tx, access: Access, billId: string, version?: number) {
  const bill = await lockBill(tx, access.organizationId, billId)
  if (!(access.allProperties || access.propertyIds.includes(bill.propertyId))) throw billNotFound()
  if (version !== undefined && bill.version !== version) throw billChanged()
  if ((await shownStatus(tx, bill)) !== 'draft') throw billNotDraft()
  if (bill.status === 'pending_approval') {
    const [revived] = await tx
      .update(bills)
      .set({ status: 'draft', approvalId: null, version: bill.version + 1, updatedAt: new Date() })
      .where(eq(bills.id, bill.id))
      .returning()
    return revived ?? bill
  }
  return bill
}

// --- Checking what is entered ------------------------------------------------------------------------

type Clean = {
  fields: BillFields
  dueDate: string
  subtotal: string
  inputVat: string
  total: string
}

// Lines on active expense or asset accounts of the hotel's company.
async function requireLineAccounts(
  db: Pick<Database, 'select'>,
  company: Company,
  lines: BillFields['lines'],
) {
  const ids = [...new Set(lines.map((l) => l.accountId))]
  const found = await db
    .select({
      id: ledgerAccounts.id,
      type: ledgerAccounts.type,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, company.id), inArray(ledgerAccounts.id, ids)))
  const usable = new Set(
    found
      .filter((a) => !a.archivedAt && (a.type === 'expense' || a.type === 'asset'))
      .map((a) => a.id),
  )
  if (ids.some((id) => !usable.has(id))) throw accountNotUsable()
}

async function cleanBill(
  db: Pick<Database, 'select'>,
  access: Access,
  where: BillHotel,
  fields: BillFields,
): Promise<Clean & { supplierName: string }> {
  const [supplier] = await db
    .select()
    .from(suppliers)
    .where(
      and(eq(suppliers.id, fields.supplierId), eq(suppliers.organizationId, access.organizationId)),
    )
  if (!supplier) throw supplierNotFound()
  if (supplier.archivedAt) throw supplierArchived(supplier.name)
  await requireLineAccounts(db, where.company, fields.lines)
  const totals = billTotals(fields.lines, fields.inputVat)
  return {
    fields,
    dueDate: fields.dueDate ?? defaultDueDate(fields.billDate),
    ...totals,
    supplierName: supplier.name,
  }
}

// The supplier's bill (not void) with this invoice number, capitals and spaces aside (D43), read
// with the unique index's own expression.
async function sameNumber(
  db: Pick<Database, 'select'>,
  supplierId: string,
  invoice: string,
  exceptId?: string,
) {
  const [row] = await db
    .select({ id: bills.id, number: bills.supplierInvoiceNumber, status: bills.status })
    .from(bills)
    .where(
      and(
        eq(bills.supplierId, supplierId),
        ne(bills.status, 'void'),
        exceptId ? ne(bills.id, exceptId) : undefined,
        eq(invoiceNumberKeySql(bills.supplierInvoiceNumber), invoiceNumberKeySql(invoice)),
      ),
    )
    .limit(1)
  return row
}

export async function numberTaken(
  db: Pick<Database, 'select'>,
  supplierId: string,
  supplierName: string,
  invoice: string,
  exceptId?: string,
) {
  const taken = await sameNumber(db, supplierId, invoice, exceptId)
  return taken ? billNumberTaken(supplierName, taken.number, taken.id) : null
}

// bills.numberTaken: the warning as the invoice number is typed (the save refuses it again).
export async function checkBillNumber(
  db: Pick<Database, 'select'>,
  access: Access,
  raw: BillNumberCheckInput,
) {
  requireEnter(access)
  const input = billNumberCheckSchema.parse(raw)
  const [supplier] = await db
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, access.organizationId)),
    )
  if (!supplier) throw supplierNotFound()
  const taken = await sameNumber(db, supplier.id, input.supplierInvoiceNumber, input.billId)
  return {
    taken: taken
      ? { billId: taken.id, supplierInvoiceNumber: taken.number, status: taken.status }
      : null,
  }
}

async function writeLines(tx: Tx, access: Access, bill: BillRow, lines: BillFields['lines']) {
  await tx.insert(billLines).values(
    lines.map((line, index) => ({
      organizationId: access.organizationId,
      entityId: bill.entityId,
      billId: bill.id,
      lineNo: index + 1,
      accountId: line.accountId,
      department: line.department ?? null,
      description: line.description,
      amount: dec(line.amount).toFixed(2),
    })),
  )
}

const auditedBill = (clean: Clean, hotelName: string, supplierName: string) => ({
  supplierName,
  hotelName,
  supplierInvoiceNumber: clean.fields.supplierInvoiceNumber,
  billDate: clean.fields.billDate,
  dueDate: clean.dueDate,
  subtotal: clean.subtotal,
  inputVat: clean.inputVat,
  total: clean.total,
  lines: clean.fields.lines.length,
})

// --- Drafts ------------------------------------------------------------------------------------------

export async function createBill(db: Database, access: Access, raw: CreateBillInput) {
  requireEnter(access)
  const input = createBillSchema.parse(raw)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return billView(db, access, replay)
  const where = await loadBillHotel(db, access, input.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  const clean = await cleanBill(db, access, where, input)
  const taken = await numberTaken(
    db,
    input.supplierId,
    clean.supplierName,
    input.supplierInvoiceNumber,
  )
  if (taken) throw taken
  try {
    const bill = await db.transaction(async (tx) => {
      const { hotel } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
      const [made] = await tx
        .insert(bills)
        .values({
          organizationId: access.organizationId,
          entityId: hotel.entityId,
          propertyId: hotel.id,
          supplierId: input.supplierId,
          supplierInvoiceNumber: input.supplierInvoiceNumber,
          billDate: input.billDate,
          dueDate: clean.dueDate,
          subtotal: clean.subtotal,
          inputVat: clean.inputVat,
          total: clean.total,
          enteredByMemberId: access.memberId,
          enteredByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw billNotFound()
      await writeLines(tx, access, made, input.lines)
      await recordAudit(tx, access, {
        action: 'bill.created',
        entityType: 'bill',
        entityId: made.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: auditedBill(clean, hotel.name, clean.supplierName),
      })
      return made
    })
    return billView(db, access, bill)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return billView(db, access, again)
      if (violatedConstraint(error) === 'bills_invoice_number_unique') {
        throw (
          (await numberTaken(
            db,
            input.supplierId,
            clean.supplierName,
            input.supplierInvoiceNumber,
          )) ?? error
        )
      }
    }
    throw error
  }
}

async function byKey(db: Pick<Database, 'select'>, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.organizationId, access.organizationId), eq(bills.idempotencyKey, key)))
  if (!row) return undefined
  if (row.enteredByMemberId !== access.memberId) throw keyReused()
  return row
}

export async function updateBill(db: Database, access: Access, raw: UpdateBillInput) {
  requireEnter(access)
  const input = updateBillSchema.parse(raw)
  const current = await findBill(db, access, input.billId)
  // A bill against a goods received note changes from its receipt lines (receipt-bills.ts).
  if (current.goodsReceiptId) throw billFromReceipt()
  // The draft may move to another hotel (of any company): its lines are checked against that
  // hotel's company.
  const where = await loadBillHotel(db, access, input.propertyId)
  const clean = await cleanBill(db, access, where, billFieldsSchema.parse(input))
  const taken = await numberTaken(
    db,
    input.supplierId,
    clean.supplierName,
    input.supplierInvoiceNumber,
    current.id,
  )
  if (taken) throw taken
  try {
    const bill = await db.transaction(async (tx) => {
      const { hotel } = await loadBillHotel(tx, access, input.propertyId, { hold: true })
      const draft = await lockDraft(tx, access, input.billId, input.version)
      // The lines go first: they name the bill's company, which may change with the hotel.
      await tx.delete(billLines).where(eq(billLines.billId, draft.id))
      const [saved] = await tx
        .update(bills)
        .set({
          entityId: hotel.entityId,
          propertyId: hotel.id,
          supplierId: input.supplierId,
          supplierInvoiceNumber: input.supplierInvoiceNumber,
          billDate: input.billDate,
          dueDate: clean.dueDate,
          subtotal: clean.subtotal,
          inputVat: clean.inputVat,
          total: clean.total,
          version: draft.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(bills.id, draft.id))
        .returning()
      if (!saved) throw billNotFound()
      await writeLines(tx, access, saved, input.lines)
      await recordAudit(tx, access, {
        action: 'bill.updated',
        entityType: 'bill',
        entityId: saved.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: {
          supplierInvoiceNumber: draft.supplierInvoiceNumber,
          billDate: draft.billDate,
          dueDate: draft.dueDate,
          total: draft.total,
        },
        after: auditedBill(clean, hotel.name, clean.supplierName),
      })
      return saved
    })
    return billView(db, access, bill)
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'bills_invoice_number_unique') {
      throw (
        (await numberTaken(
          db,
          input.supplierId,
          clean.supplierName,
          input.supplierInvoiceNumber,
          current.id,
        )) ?? error
      )
    }
    throw error
  }
}

export async function discardBill(db: Database, access: Access, billId: string) {
  requireEnter(access)
  const current = await findBill(db, access, billId)
  await db.transaction(async (tx) => {
    await loadBillHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, billId)
    await tx.delete(bills).where(eq(bills.id, draft.id))
    await recordAudit(tx, access, {
      action: 'bill.discarded',
      entityType: 'bill',
      entityId: draft.id,
      propertyId: draft.propertyId,
      after: {
        supplierInvoiceNumber: draft.supplierInvoiceNumber,
        total: draft.total,
        enteredByName: draft.enteredByName,
      },
    })
  })
  return { ok: true as const }
}

// --- Approval -----------------------------------------------------------------------------------------

// What an approval binds to: the bill as it was asked for. Any change (a draft edited after a lapse)
// makes an old yes stale.
export function billBinding(bill: BillRow, lines: LineRow[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: bill.id,
        supplierId: bill.supplierId,
        propertyId: bill.propertyId,
        invoice: bill.supplierInvoiceNumber,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        subtotal: dec(bill.subtotal).toFixed(2),
        inputVat: dec(bill.inputVat).toFixed(2),
        total: dec(bill.total).toFixed(2),
        lines: lines.map((l) => [
          l.accountId,
          l.department,
          l.description,
          dec(l.amount).toFixed(2),
        ]),
      }),
    )
    .digest('hex')
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export function linesInWords(lines: Pick<LineRow, 'description' | 'department' | 'amount'>[]) {
  return lines
    .map(
      (l) =>
        `${l.description}${l.department ? ` (${LEDGER_DEPARTMENT_LABELS[l.department]})` : ''} ${naira(dec(l.amount).toFixed(2))}`,
    )
    .join(' · ')
}

export const billDateWords = (billDate: string) => `Bill dated ${formatRateDate(billDate)}`

// Posts the bill's journal and marks it approved. In the approver's transaction (direct or inbox).
async function postApproval(
  tx: Tx,
  access: Access,
  bill: BillRow,
  approver: {
    memberId: string
    name: string
    approvalId: string | null
    // The owner approving their own bill above what was received (decision 0041).
    selfApproved?: boolean
  },
): Promise<BillRow> {
  if (bill.status === 'void') throw billNotDraft()
  const { hotel, company } = await loadBillHotel(tx, access, bill.propertyId, { hold: true })
  const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, bill.supplierId))
  if (!supplier) throw supplierNotFound()
  const lines = await linesOf(tx, bill.id)
  await requireJournalDate(tx, company, bill.billDate)
  const payable = await controlAccount(tx, company.id, 'accounts_payable')
  const vat = dec(bill.inputVat).isZero() ? null : await controlAccount(tx, company.id, 'input_vat')
  const memo = `Bill ${bill.supplierInvoiceNumber} · ${supplier.name}`
  // Against a goods received note (brick 10): Dr GRNI at the received value, the difference to
  // the category's cost account, instead of the bill's own lines.
  const receipt = bill.goodsReceiptId
    ? await receiptPostingLines(tx, bill, company.id, hotel.id)
    : null
  const overOrder = receipt ? await billOverOrder(tx, bill) : null
  const posted = await postDocument(tx, access, company, {
    date: bill.billDate,
    source: 'bill',
    memo,
    idempotencyKey: newId(),
    lines: [
      ...(receipt
        ? receipt.lines
        : lines.map((l) => ({
            accountId: l.accountId,
            propertyId: hotel.id,
            department: l.department,
            debit: dec(l.amount).toFixed(2),
            credit: '0.00',
            memo: l.description,
          }))),
      ...(vat
        ? [
            {
              accountId: vat,
              propertyId: hotel.id,
              department: null,
              debit: dec(bill.inputVat).toFixed(2),
              credit: '0.00',
              memo: 'Input VAT',
            },
          ]
        : []),
      {
        accountId: payable,
        propertyId: hotel.id,
        department: null,
        debit: '0.00',
        credit: dec(bill.total).toFixed(2),
        memo: supplier.name,
      },
    ],
  })
  const now = new Date()
  const [saved] = await tx
    .update(bills)
    .set({
      status: 'approved',
      approvedByMemberId: approver.memberId,
      approvedByName: approver.name,
      approvedAt: now,
      approvalId: approver.approvalId ?? bill.approvalId,
      journalId: posted.id,
      version: bill.version + 1,
      updatedAt: now,
    })
    .where(eq(bills.id, bill.id))
    .returning()
  if (!saved) throw billNotFound()
  await recordAudit(tx, access, {
    action: 'bill.approved',
    entityType: 'bill',
    entityId: bill.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    approverMemberId: approver.approvalId ? approver.memberId : null,
    after: {
      supplierName: supplier.name,
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      total: dec(bill.total).toFixed(2),
      enteredByName: bill.enteredByName,
      approverName: approver.name,
      approvalId: approver.approvalId,
      journalNumber: posted.number,
      ...(receipt
        ? {
            goodsReceiptNumber: receipt.receiptNumber,
            receivedValue: dec(receipt.value).toFixed(2),
          }
        : {}),
      // Above what was received at the ordered price: on the owner's report (brick 10).
      ...(overOrder ? { exception: 'bill_over_order', liveProperty: hotel.live, overOrder } : {}),
      // Decision 0041: the owner's own is self-approved. Above what was received, this line
      // already says who approved it, so it gets no separate "Self-approved by the owner" line.
      ...(approver.selfApproved ? selfApprovedMark : {}),
    },
  })
  if (approver.selfApproved && !overOrder) {
    await recordSelfApproval(tx, access, {
      kind: 'bill',
      kindLabel: 'Bill',
      entityType: 'bill',
      entityId: bill.id,
      reference: `${supplier.name} · ${bill.supplierInvoiceNumber}`,
      amount: dec(bill.total).toFixed(2),
      hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate, live: hotel.live },
    })
  }
  if (receipt) await closeOrderIfBilled(tx, access, receipt.orderId)
  return saved
}

// Approve directly: anyone with bill.approve whose limit covers the total, except the person who
// entered it; the owner approves their own, self-approved (decision 0041, D42).
export async function approveBill(
  db: Database,
  access: Access,
  input: { billId: string; version: number },
) {
  requirePayables(access, ['bill.approve'], 'Only a GM, finance or the owner approves bills.')
  const current = await findBill(db, access, input.billId)
  if (!withinLimit(access, current.total)) {
    throw approvalRequired(approveLimitOf(access) ?? '0.00', dec(current.total).toFixed(2))
  }
  const own = current.enteredByMemberId === access.memberId
  // Decision 0041: the owner approves their own, self-approved.
  const selfApproved = own && ownerSelfApproves(access)
  if (own && !selfApproved) {
    // Above what was received says so (bill_over_order); any other bill, the plain rule.
    const over = await billOverOrder(db, current)
    throw over ? overOrderNeedsAnother(over) : ownBillNeedsAnother()
  }
  const where = await loadBillHotel(db, access, current.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  const bill = await db.transaction(async (tx) => {
    // The hotel FOR SHARE first (lock step 2), then the bill: the order the inbox's yes takes
    // (approvals/service.ts), so night audit (hotel FOR UPDATE) can't cross it.
    await loadBillHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.billId, input.version)
    return postApproval(tx, access, draft, {
      memberId: access.memberId,
      name: access.userName,
      approvalId: null,
      selfApproved,
    })
  })
  return billView(db, access, bill)
}

type RequestApproval = (
  tx: Tx,
  billId: string,
  approverMemberId: string,
  idempotencyKey: string,
) => Promise<unknown>

// Submit for approval: the bill waits, and one approver is asked in the inbox, in one transaction.
export async function submitBill(
  db: Database,
  access: Access,
  input: { billId: string; approverMemberId: string; idempotencyKey: string },
  request: RequestApproval,
) {
  requireEnter(access)
  const current = await findBill(db, access, input.billId)
  // Asked again with the same key (a double tap): the request already made.
  if (current.status === 'pending_approval' && current.approvalId) {
    const [asked] = await db
      .select({ key: approvals.idempotencyKey })
      .from(approvals)
      .where(eq(approvals.id, current.approvalId))
    if (asked?.key === input.idempotencyKey) return billView(db, access, current)
  }
  // Someone else approves the enterer's own bill (D42), and a bill above what was received, even
  // within the submitter's limit. The owner never asks (decision 0041): they approve directly.
  const own = current.enteredByMemberId === access.memberId
  if (
    withinLimit(access, current.total) &&
    (ownerSelfApproves(access) || (!own && !(await billOverOrder(db, current))))
  )
    throw noPermission('This bill is within your limit: approve it yourself.')
  const where = await loadBillHotel(db, access, current.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  const bill = await db.transaction(async (tx) => {
    await loadBillHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.billId)
    await requireJournalDate(tx, where.company, draft.billDate)
    await controlAccount(tx, where.company.id, 'accounts_payable')
    if (!dec(draft.inputVat).isZero()) await controlAccount(tx, where.company.id, 'input_vat')
    const [waiting] = await tx
      .update(bills)
      .set({
        status: 'pending_approval',
        declinedByName: null,
        declineComment: null,
        version: draft.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(bills.id, draft.id))
      .returning()
    if (!waiting) throw billNotFound()
    await request(tx, draft.id, input.approverMemberId, input.idempotencyKey)
    const [sent] = await tx.select().from(bills).where(eq(bills.id, draft.id))
    await recordAudit(tx, access, {
      action: 'bill.submitted',
      entityType: 'bill',
      entityId: draft.id,
      propertyId: draft.propertyId,
      businessDate: where.hotel.businessDate,
      after: {
        supplierInvoiceNumber: draft.supplierInvoiceNumber,
        total: dec(draft.total).toFixed(2),
        approvalId: sent?.approvalId ?? null,
      },
    })
    return sent ?? waiting
  })
  return billView(db, access, bill)
}

// --- Approval kind hooks (approvals/service.ts) --------------------------------------------------------

// Locks the bill before the approval row: the order approve, decline, cancel and void all take.
export async function lockBillForAnswer(tx: Tx, organizationId: string, billId: string) {
  return lockBill(tx, organizationId, billId)
}

export async function markBillSent(tx: Tx, billId: string, approvalId: string) {
  await tx.update(bills).set({ approvalId, updatedAt: new Date() }).where(eq(bills.id, billId))
}

// The approver's yes (inbox): the bill as asked, still waiting on this request, posts now.
export async function applyBillApproval(
  tx: Tx,
  access: Access,
  row: { id: string; actionKey: string; bindingHash: string },
) {
  const bill = await lockBill(tx, access.organizationId, row.actionKey)
  if (bill.status !== 'pending_approval' || bill.approvalId !== row.id) throw billChanged()
  if (billBinding(bill, await linesOf(tx, bill.id)) !== row.bindingHash) throw billChanged()
  try {
    await postApproval(tx, access, bill, {
      memberId: access.memberId,
      name: access.userName,
      approvalId: row.id,
    })
  } catch (error) {
    // The approver can't re-date someone else's bill: say what to do instead.
    if (error instanceof ORPCError && error.data?.code === 'MONTH_LOCKED') {
      throw billMonthLocked(String(error.data.month ?? bill.billDate.slice(0, 7)))
    }
    throw error
  }
}

// Declined (with the approver's words) or withdrawn: the bill is a draft again.
export async function billBackToDraft(
  tx: Tx,
  access: Access,
  billId: string,
  declined: { comment: string } | null,
) {
  const [bill] = await tx.select().from(bills).where(eq(bills.id, billId)).for('update')
  if (bill?.status !== 'pending_approval') return
  await tx
    .update(bills)
    .set({
      status: 'draft',
      approvalId: null,
      ...(declined ? { declinedByName: access.userName, declineComment: declined.comment } : {}),
      version: bill.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(bills.id, bill.id))
  if (declined) {
    await recordAudit(tx, access, {
      action: 'bill.declined',
      entityType: 'bill',
      entityId: bill.id,
      propertyId: bill.propertyId,
      reason: declined.comment,
      after: {
        status: 'draft',
        supplierInvoiceNumber: bill.supplierInvoiceNumber,
        total: dec(bill.total).toFixed(2),
        enteredByName: bill.enteredByName,
      },
    })
  }
}

// --- Void ---------------------------------------------------------------------------------------------

// A draft or waiting bill is voided by whoever enters bills; an approved one undoes an approval, so
// it needs bill.approve with a limit covering it, and reverses the bill's journal on the hotel's
// business date (an opening bill the trial balance holds posts its correction: payables/opening.ts).
// A bill with any payment standing is refused: reverse the payment first.
export async function voidBill(
  db: Database,
  access: Access,
  input: { billId: string; reason: string },
) {
  requireEnter(access)
  const current = await findBill(db, access, input.billId)
  const bill = await db.transaction(async (tx) => {
    // The hotel FOR SHARE first (lock step 2), then the bill: the order the inbox's yes takes
    // (approvals/service.ts), so night audit (hotel FOR UPDATE) can't cross it.
    const { hotel, company } = await loadBillHotel(tx, access, current.propertyId, { hold: true })
    const bill = await lockBill(tx, access.organizationId, input.billId)
    if (bill.status === 'part_paid' || bill.status === 'paid') throw billHasPayments()
    if (bill.status === 'void') throw cantVoid('void')
    const now = new Date()
    let voidJournalId: string | null = null
    if (bill.status === 'approved') {
      if (!can(access, 'bill.approve') || !withinLimit(access, bill.total)) {
        throw approvalRequired(approveLimitOf(access) ?? '0.00', dec(bill.total).toFixed(2))
      }
      const paid = await paidOn(tx, bill.id)
      if (!paid.isZero()) throw billHasPayments()
      voidJournalId = await takeOutOpeningBill(tx, access, company, bill, {
        date: hotel.businessDate,
        reason: input.reason,
      })
    }
    if (bill.status === 'pending_approval' && bill.approvalId) {
      // The open request is withdrawn with the bill.
      const [open] = await tx
        .select()
        .from(approvals)
        .where(and(eq(approvals.id, bill.approvalId), eq(approvals.status, 'pending')))
        .for('update')
      if (open) {
        await tx
          .update(approvals)
          .set({ status: 'cancelled', reason: 'Bill voided', updatedAt: now })
          .where(eq(approvals.id, open.id))
        await recordAudit(tx, access, {
          action: 'approval.cancelled',
          entityType: 'approval',
          entityId: open.id,
          propertyId: open.propertyId,
          businessDate: open.businessDate,
          reason: 'Bill voided',
          before: { status: 'pending' },
          after: { status: 'cancelled', approverName: open.approverName },
        })
      }
    }
    const [saved] = await tx
      .update(bills)
      .set({
        status: 'void',
        voidedAt: now,
        voidedByName: access.userName,
        voidReason: input.reason,
        voidJournalId,
        version: bill.version + 1,
        updatedAt: now,
      })
      .where(eq(bills.id, bill.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'bill.voided',
      entityType: 'bill',
      entityId: bill.id,
      propertyId: bill.propertyId,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: bill.status },
      after: {
        status: 'void',
        supplierInvoiceNumber: bill.supplierInvoiceNumber,
        total: dec(bill.total).toFixed(2),
        voidJournalId,
      },
    })
    return saved ?? bill
  })
  return billView(db, access, bill)
}

// What has been paid on a bill (gross), payments less reversals.
export async function paidOn(tx: Pick<Database, 'select'>, billId: string) {
  const rows = await tx
    .select({ gross: billPayments.gross, reversesId: billPayments.reversesId })
    .from(billPayments)
    .where(eq(billPayments.billId, billId))
  return rows.reduce((sum, r) => (r.reversesId ? sum.minus(r.gross) : sum.plus(r.gross)), dec('0'))
}
