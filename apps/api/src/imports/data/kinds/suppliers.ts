// Suppliers (spec: stage-5-suppliers-bills "Import"): the group's suppliers, each row optionally with
// a bill still to pay at the import's hotel. A supplier already in Vento (same name) is "already in
// Vento" unless the row brings an open bill, which then goes on that supplier. An open bill comes in
// approved as an opening balance for the hotel's company, with one line to opening balance equity.
// Before the company's ledger opening balances are loaded it posts nothing: it is the detail behind
// the trial balance's accounts payable, which must equal it (ledger/opening.ts). After them, the
// trial balance didn't count it, so it posts a journal (source `bill`, the import's id) Dr opening
// balance equity, Cr accounts payable, dated the hotel's business date. Undo (undo-records.ts) voids
// the bill unless it has been paid since (payables/opening.ts takes it out of the ledger), and
// archives a supplier the row added that nothing else uses.

import { ORPCError } from '@orpc/server'
import {
  dec,
  defaultDueDate,
  formatMoney,
  formatRateDate,
  newId,
  PAYEE_TYPES,
  type PayeeType,
  type SupplierFields,
  supplierFieldsSchema,
  WHT_CATEGORIES,
  WHT_CATEGORY_LABELS,
  type WhtCategory,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../../audit/record.ts'
import { billLines, billPayments, bills, suppliers } from '../../../db/schema/payables.ts'
import type { Reader } from '../../../folios/context.ts'
import { mapPayablesInTx, seedChartInTx } from '../../../ledger/chart.ts'
import { companyById, holdLedger } from '../../../ledger/context.ts'
import { companyNotFound } from '../../../ledger/errors.ts'
import { openingJournalOf } from '../../../ledger/opening.ts'
import { controlAccount } from '../../../payables/context.ts'
import { takeOutOpeningBill } from '../../../payables/opening.ts'
import { postDocument } from '../../../payables/post.ts'
import { createSupplierInTx } from '../../../payables/suppliers.ts'
import { type Access, can } from '../../../tenancy/access.ts'
import { dateCell, headerOf, moneyCell, type Problem } from '../cells.ts'
import { checked, type Kind, plural, type Tx } from './types.ts'

export type OpenBill = { invoice: string; billDate: string; dueDate: string; amount: string }
export type SupplierImportRow = { fields: SupplierFields; bill: OpenBill | null }

const h = (key: string) => headerOf('suppliers', key)
const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '')
const orUndefined = (value: string | undefined) => (value?.trim() ? value.trim() : undefined)

// "Supply of goods", "supply_of_goods", "Rent", "Professional fees", "No WHT".
const CATEGORY_WORDS = new Map<string, WhtCategory>([
  ...WHT_CATEGORIES.map((c) => [squash(c), c] as const),
  ...WHT_CATEGORIES.map((c) => [squash(WHT_CATEGORY_LABELS[c]), c] as const),
  ['goods', 'supply_of_goods'],
  ['construction', 'construction'],
  ['othercontracts', 'contracts'],
  ['contract', 'contracts'],
  ['professionalfees', 'professional_services'],
  ['professional', 'professional_services'],
  ['consultancy', 'professional_services'],
  ['rent', 'rent'],
  ['services', 'other_services'],
  ['nowht', 'none'],
  ['none', 'none'],
])

const FIELD_COLUMN: Record<string, string> = {
  name: 'name',
  tin: 'tin',
  rcNumber: 'rcNumber',
  contactName: 'contactName',
  phone: 'phone',
  email: 'email',
  address: 'address',
  bankName: 'bankName',
  accountNumber: 'accountNumber',
  accountName: 'accountName',
}

async function existingSuppliers(db: Reader, access: Access) {
  const rows = await db
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(and(eq(suppliers.organizationId, access.organizationId), isNull(suppliers.archivedAt)))
  return new Map(rows.map((r) => [r.name.toLowerCase(), r]))
}

async function invoicesOf(db: Reader, access: Access) {
  const rows = await db
    .select({ name: suppliers.name, invoice: bills.supplierInvoiceNumber })
    .from(bills)
    .innerJoin(suppliers, eq(suppliers.id, bills.supplierId))
    .where(and(eq(bills.organizationId, access.organizationId), ne(bills.status, 'void')))
  return new Set(rows.map((r) => `${r.name.toLowerCase()}|${r.invoice.toLowerCase()}`))
}

function openBillOf(c: Record<string, string>, errors: Problem[], businessDate: string) {
  const any = [c.invoice, c.billDate, c.dueDate, c.openAmount].some((v) => v?.trim())
  if (!any) return null
  const invoice = c.invoice?.trim() ?? ''
  if (!invoice) errors.push({ field: h('invoice'), message: 'Enter the invoice number' })
  if (invoice.length > 40)
    errors.push({ field: h('invoice'), message: 'Use 40 characters or fewer' })
  const billDate = dateCell(c.billDate ?? '')
  if (!billDate)
    errors.push({ field: h('billDate'), message: 'Enter the bill date, like 28/11/2026' })
  else if (billDate > businessDate) {
    errors.push({ field: h('billDate'), message: `Use ${formatRateDate(businessDate)} or earlier` })
  }
  const dueText = c.dueDate?.trim() ?? ''
  const due = dueText ? dateCell(dueText) : billDate ? defaultDueDate(billDate) : null
  if (dueText && !due) errors.push({ field: h('dueDate'), message: 'Not a date' })
  if (billDate && due && due < billDate) {
    errors.push({ field: h('dueDate'), message: 'The due date is on or after the bill date' })
  }
  const money = moneyCell(c.openAmount ?? '')
  if (!money.ok) errors.push({ field: h('openAmount'), message: money.message })
  else if (!money.value || !dec(money.value).greaterThan(0)) {
    errors.push({ field: h('openAmount'), message: 'Enter the amount still to pay' })
  }
  if (!invoice || !billDate || !due || !money.ok || !money.value) return null
  return { invoice, billDate, dueDate: due, amount: money.value }
}

// An open bill comes in approved, posting straight to accounts payable with no second person, so
// only someone whose bill.approve has no limit (the owner or a group admin by default) brings one.
const OPENING_BILLS =
  'Only the owner or a group admin brings in open bills. Leave the bill columns empty, or ask them to import this file.'
const mayImportBills = (access: Access) =>
  can(access, 'bill.approve') && access.rules['bill.approve'].limit === null

export const suppliersKind: Kind<SupplierImportRow> = {
  async check({ db, access, hotel }, rows) {
    const existing = await existingSuppliers(db, access)
    const invoices = await invoicesOf(db, access)
    const seenName = new Map<string, number>()
    const seenInvoice = new Map<string, number>()
    return rows.map((row) => {
      const c = row.cells
      const errors: Problem[] = []
      const category = CATEGORY_WORDS.get(squash(c.whtCategory ?? ''))
      if (!category) {
        errors.push({
          field: h('whtCategory'),
          message: 'Enter a WHT category, like Supply of goods',
        })
      }
      const payeeWord = squash(c.payeeType ?? '')
      const payeeType: PayeeType | undefined = payeeWord
        ? PAYEE_TYPES.find((p) => p === payeeWord)
        : 'company'
      if (!payeeType) errors.push({ field: h('payeeType'), message: 'Enter Company or Individual' })
      const parsed = supplierFieldsSchema.safeParse({
        name: c.name ?? '',
        tin: orUndefined(c.tin),
        rcNumber: orUndefined(c.rcNumber),
        contactName: orUndefined(c.contactName),
        phone: orUndefined(c.phone),
        email: orUndefined(c.email),
        address: orUndefined(c.address),
        bankName: orUndefined(c.bankName),
        accountNumber: orUndefined(c.accountNumber),
        accountName: orUndefined(c.accountName),
        whtCategory: category ?? 'none',
        payeeType: payeeType ?? 'company',
      })
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            field: h(FIELD_COLUMN[String(issue.path[0])] ?? 'name'),
            message: issue.message,
          })
        }
      }
      const bill = openBillOf(c, errors, hotel.businessDate)
      if (bill && !mayImportBills(access))
        errors.push({ field: h('openAmount'), message: OPENING_BILLS })
      const name = parsed.success ? parsed.data.name.toLowerCase() : ''
      if (bill && name) {
        const key = `${name}|${bill.invoice.toLowerCase()}`
        const twin = seenInvoice.get(key)
        if (twin) errors.push({ field: h('invoice'), message: `Same bill as row ${twin}` })
        else seenInvoice.set(key, row.rowNumber)
        if (invoices.has(key)) {
          errors.push({
            field: h('invoice'),
            message: `${parsed.success ? parsed.data.name : ''} already has bill ${bill.invoice}.`,
          })
        }
      }
      // The same supplier again is fine only to bring another open bill.
      const first = name ? seenName.get(name) : undefined
      if (first && !bill)
        errors.push({ field: h('name'), message: `Same supplier as row ${first}` })
      if (name && !first) seenName.set(name, row.rowNumber)
      if (errors.length || !parsed.success) return checked(row, errors, null)
      const already = existing.get(name)
      const normalized: SupplierImportRow = { fields: parsed.data, bill }
      return checked(
        row,
        [],
        normalized,
        already && !bill ? `Already in Vento: ${already.name}` : undefined,
      )
    })
  },

  async apply({ tx, access, hotel, jobId }, row) {
    const created: { kind: string; id: string; version?: number }[] = []
    const [found] = await tx
      .select()
      .from(suppliers)
      .where(
        and(
          eq(suppliers.organizationId, access.organizationId),
          isNull(suppliers.archivedAt),
          sql`lower(${suppliers.name}) = lower(${row.fields.name})`,
        ),
      )
    const supplier = found ?? (await createSupplierInTx(tx, access, row.fields, jobId))
    if (!row.bill) return { created: [{ kind: 'supplier', id: supplier.id, version: 1 }] }
    // Checked at preview too; the person applying may not be the one who previewed.
    if (!mayImportBills(access)) throw new ORPCError('FORBIDDEN', { message: OPENING_BILLS })
    const billId = await openingBill(tx, access, hotel, jobId, supplier, row.bill)
    created.push({ kind: 'opening_bill', id: billId })
    if (!found) created.push({ kind: 'supplier', id: supplier.id, version: 1 })
    return { created }
  },

  previewHeaders: ['Supplier', 'WHT category', 'Open bill', 'Still to pay'],
  previewCells: (row) => [
    row.fields.name,
    WHT_CATEGORY_LABELS[row.fields.whtCategory],
    row.bill ? `${row.bill.invoice} · due ${formatRateDate(row.bill.dueDate)}` : 'None',
    row.bill ? naira(row.bill.amount) : '',
  ],
  summary(list) {
    const withBills = list.filter((r) => r.bill)
    const owed = withBills.reduce((sum, r) => sum.plus(r.bill?.amount ?? '0'), dec('0'))
    return [
      { label: 'Rows', value: plural(list.length, 'supplier', 'suppliers') },
      { label: 'Open bills', value: plural(withBills.length, 'bill', 'bills') },
      { label: 'Still to pay', value: naira(owed.toFixed(2)) },
    ]
  },
}

// An open bill as an opening balance (the import, and the demo's once script, which passes
// `inOpeningBalances` because its trial balance already holds the bills; never from a procedure).
export async function openingBill(
  tx: Tx,
  access: Access,
  hotel: { id: string; entityId: string; businessDate: string },
  jobId: string | null,
  supplier: { id: string; name: string },
  bill: OpenBill,
  options: { inOpeningBalances?: true } = {},
): Promise<string> {
  const company = await companyById(tx, access.organizationId, hotel.entityId)
  if (!company) throw companyNotFound()
  await seedChartInTx(tx, access.organizationId, company)
  await mapPayablesInTx(tx, access.organizationId, company)
  // Under the company's ledger lock, so the trial balance's check and this bill never cross.
  await holdLedger(tx, company.id)
  const loaded = options.inOpeningBalances ? null : await openingJournalOf(tx, company.id)
  const payable = await controlAccount(tx, company.id, 'accounts_payable')
  const equity = await controlAccount(tx, company.id, 'opening_equity')
  const amount = dec(bill.amount).toFixed(2)
  const [made] = await tx
    .insert(bills)
    .values({
      organizationId: access.organizationId,
      entityId: company.id,
      propertyId: hotel.id,
      supplierId: supplier.id,
      supplierInvoiceNumber: bill.invoice,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      subtotal: amount,
      inputVat: '0.00',
      total: amount,
      enteredByMemberId: access.memberId,
      enteredByName: access.userName,
      opening: true,
      importJobId: jobId,
      idempotencyKey: newId(),
    })
    .returning()
  if (!made) throw companyNotFound()
  await tx.insert(billLines).values({
    organizationId: access.organizationId,
    entityId: company.id,
    billId: made.id,
    lineNo: 1,
    accountId: equity,
    description: 'Opening balance',
    amount,
  })
  const posted = loaded
    ? await postDocument(tx, access, company, {
        date: hotel.businessDate,
        source: 'bill',
        memo: `Opening balance · bill ${bill.invoice} · ${supplier.name}`,
        idempotencyKey: newId(),
        importJobId: jobId,
        lines: [
          {
            accountId: equity,
            propertyId: hotel.id,
            department: null,
            debit: amount,
            credit: '0.00',
            memo: 'Opening balance',
          },
          {
            accountId: payable,
            propertyId: hotel.id,
            department: null,
            debit: '0.00',
            credit: amount,
            memo: supplier.name,
          },
        ],
      })
    : null
  const now = new Date()
  await tx
    .update(bills)
    .set({
      status: 'approved',
      approvedByMemberId: access.memberId,
      approvedByName: access.userName,
      approvedAt: now,
      journalId: posted?.id ?? null,
      version: made.version + 1,
      updatedAt: now,
    })
    .where(eq(bills.id, made.id))
  await recordAudit(tx, access, {
    action: 'bill.created',
    entityType: 'bill',
    entityId: made.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      opening: true,
      importJobId: jobId,
      supplierName: supplier.name,
      supplierInvoiceNumber: bill.invoice,
      billDate: bill.billDate,
      dueDate: bill.dueDate,
      total: amount,
      // Null: the detail behind the trial balance's accounts payable, posted with it.
      journalNumber: posted?.number ?? null,
      inOpeningBalances: posted === null,
    },
  })
  return made.id
}

// --- Undo ---------------------------------------------------------------------------------------------

type UndoAt = { tx: Tx; access: Access; hotel: { businessDate: string } }

export async function assessSupplierRow(
  c: UndoAt,
  records: { kind: string; id: string }[],
): Promise<{ keep: string | null; money?: string }> {
  const bill = records.find((r) => r.kind === 'opening_bill')
  if (!bill) return { keep: null }
  const [row] = await c.tx.select().from(bills).where(eq(bills.id, bill.id))
  if (!row || row.status === 'void') return { keep: null }
  const [paid] = await c.tx
    .select({ id: billPayments.id })
    .from(billPayments)
    .where(eq(billPayments.billId, row.id))
    .limit(1)
  if (paid) return { keep: `Bill ${row.supplierInvoiceNumber} has a payment recorded since` }
  return { keep: null, money: row.total }
}

export async function removeSupplierRow(
  c: UndoAt,
  records: { kind: string; id: string }[],
  reason: string,
): Promise<string | null> {
  for (const record of records) {
    if (record.kind === 'opening_bill') await voidOpeningBill(c, record.id, reason)
  }
  for (const record of records) {
    if (record.kind === 'supplier') await archiveIfUnused(c, record.id, reason)
  }
  return null
}

async function voidOpeningBill(c: UndoAt, billId: string, reason: string) {
  const [bill] = await c.tx.select().from(bills).where(eq(bills.id, billId)).for('update')
  if (bill?.status !== 'approved') return
  const company = await companyById(c.tx, c.access.organizationId, bill.entityId)
  if (!company) return
  const voidJournalId = await takeOutOpeningBill(c.tx, c.access, company, bill, {
    date: c.hotel.businessDate,
    reason,
  })
  const now = new Date()
  await c.tx
    .update(bills)
    .set({
      status: 'void',
      voidedAt: now,
      voidedByName: c.access.userName,
      voidReason: reason,
      voidJournalId,
      version: bill.version + 1,
      updatedAt: now,
    })
    .where(eq(bills.id, bill.id))
  await recordAudit(c.tx, c.access, {
    action: 'bill.voided',
    entityType: 'bill',
    entityId: bill.id,
    propertyId: bill.propertyId,
    businessDate: c.hotel.businessDate,
    reason,
    before: { status: 'approved' },
    after: {
      status: 'void',
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      total: bill.total,
      voidJournalId,
    },
  })
}

async function archiveIfUnused(c: UndoAt, supplierId: string, reason: string) {
  const [used] = await c.tx
    .select({ id: bills.id })
    .from(bills)
    .where(and(eq(bills.supplierId, supplierId), ne(bills.status, 'void')))
    .limit(1)
  if (used) return
  const [row] = await c.tx
    .select()
    .from(suppliers)
    .where(eq(suppliers.id, supplierId))
    .for('update')
  if (!row || row.archivedAt) return
  const now = new Date()
  await c.tx
    .update(suppliers)
    .set({ archivedAt: now, archiveReason: reason, version: row.version + 1, updatedAt: now })
    .where(eq(suppliers.id, row.id))
  await recordAudit(c.tx, c.access, {
    action: 'supplier.archived',
    entityType: 'supplier',
    entityId: row.id,
    reason,
    after: { name: row.name },
  })
}
