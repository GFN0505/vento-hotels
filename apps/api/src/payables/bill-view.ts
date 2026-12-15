// Reading bills (spec: "Bill", "What we owe" counts on Finance › Bills): the list with its segments
// and the Due this week / Overdue counts, one bill with its lines and payments, and what the bill
// and petty cash forms pick from at a hotel. Only the member's hotels; due dates and overdue are
// calendar dates in Africa/Lagos.
import {
  addDays,
  BILL_READERS,
  type BillDetail,
  type BillList,
  type BillPayment,
  bankAccountLabel,
  dec,
  type ListBillsInput,
  listBillsSchema,
  type PayablesOptions,
  pageOffset,
  toAmount,
  toPage,
} from '@vento/shared'
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm'
import { ownerSelfApproves } from '../approvals/owner-self-approval.ts'
import type { Database } from '../db/client.ts'
import { approvals } from '../db/schema/approvals.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { ledgerAccounts, ledgerJournals } from '../db/schema/ledger.ts'
import {
  billLines,
  billPayments,
  bills,
  pettyCashFloats,
  suppliers,
} from '../db/schema/payables.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { today } from '../finance/context.ts'
import { ensureChart } from '../ledger/chart.ts'
import { type Access, can, requireListableHotel, scopeToProperties } from '../tenancy/access.ts'
import {
  approveLimitOf,
  type BillRow,
  findBill,
  openApproval,
  shownStatus,
  withinLimit,
} from './bills.ts'
import { loadBillHotel, requirePayables } from './context.ts'
import { BILLS_ONLY } from './errors.ts'
import { pettyBalance } from './petty-balance.ts'
import { overOrderOf, receiptOfBill } from './receipt-bills.ts'
import { openOf } from './sql.ts'
import { ruleFor } from './wht.ts'

const likeOf = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export const requireBillRead = (access: Access) => requirePayables(access, BILL_READERS, BILLS_ONLY)

// A waiting bill whose request lapsed shows as a draft.
const shownSql = sql<string>`case when ${bills.status} = 'pending_approval' and not exists (
  select 1 from ${approvals} a where a.id = ${bills.approvalId} and a.status = 'pending'
    and a.expires_at > now()
) then 'draft' else ${bills.status}::text end`

const owedSql = sql<string>`case when ${bills.status} in ('approved', 'part_paid') then ${openOf} else 0 end`

export async function listBills(
  db: Database,
  access: Access,
  raw: ListBillsInput,
): Promise<BillList> {
  requireBillRead(access)
  const input = listBillsSchema.parse(raw)
  if (input.propertyId) await requireListableHotel(db, access, input.propertyId)
  const now = today()
  const scope = and(
    eq(bills.organizationId, access.organizationId),
    scopeToProperties(access, bills.propertyId),
    input.propertyId ? eq(bills.propertyId, input.propertyId) : undefined,
  )
  const view =
    input.view === 'waiting'
      ? sql`${shownSql} = 'pending_approval'`
      : input.view === 'to_pay'
        ? inArray(bills.status, ['approved', 'part_paid'])
        : input.view === 'paid'
          ? eq(bills.status, 'paid')
          : input.view === 'void'
            ? eq(bills.status, 'void')
            : undefined
  const where = and(
    scope,
    view,
    input.supplierId ? eq(bills.supplierId, input.supplierId) : undefined,
    input.overdue
      ? and(inArray(bills.status, ['approved', 'part_paid']), sql`${bills.dueDate} < ${now}::date`)
      : undefined,
    input.q
      ? or(
          ilike(suppliers.name, likeOf(input.q)),
          ilike(bills.supplierInvoiceNumber, likeOf(input.q)),
        )
      : undefined,
  )
  const order =
    input.view === 'to_pay' || input.overdue
      ? [asc(bills.dueDate), asc(bills.id)]
      : [desc(bills.billDate), desc(bills.createdAt)]
  const [rows, [total], counts] = await Promise.all([
    db
      .select({
        bill: bills,
        supplierName: suppliers.name,
        hotelName: properties.name,
        companyName: entities.name,
        shown: shownSql,
        owed: owedSql,
      })
      .from(bills)
      .innerJoin(suppliers, eq(suppliers.id, bills.supplierId))
      .innerJoin(properties, eq(properties.id, bills.propertyId))
      .innerJoin(entities, eq(entities.id, bills.entityId))
      .where(where)
      .orderBy(...order)
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db
      .select({ n: count() })
      .from(bills)
      .innerJoin(suppliers, eq(suppliers.id, bills.supplierId))
      .where(where),
    db
      .select({
        weekCount: sql<number>`count(*) filter (where ${bills.dueDate} between ${now}::date and ${addDays(now, 7)}::date)::int`,
        weekAmount: sql<string>`coalesce(sum(${openOf}) filter (where ${bills.dueDate} between ${now}::date and ${addDays(now, 7)}::date), 0)::text`,
        overdueCount: sql<number>`count(*) filter (where ${bills.dueDate} < ${now}::date)::int`,
        overdueAmount: sql<string>`coalesce(sum(${openOf}) filter (where ${bills.dueDate} < ${now}::date), 0)::text`,
      })
      .from(bills)
      .where(and(scope, inArray(bills.status, ['approved', 'part_paid']))),
  ])
  const c = counts[0]
  return {
    ...toPage(
      rows.map((r) => ({
        id: r.bill.id,
        supplierId: r.bill.supplierId,
        supplierName: r.supplierName,
        propertyId: r.bill.propertyId,
        hotelName: r.hotelName,
        entityId: r.bill.entityId,
        companyName: r.companyName,
        supplierInvoiceNumber: r.bill.supplierInvoiceNumber,
        billDate: r.bill.billDate,
        dueDate: r.bill.dueDate,
        status: r.shown as BillRow['status'],
        total: toAmount(r.bill.total),
        open: toAmount(r.owed),
        overdue: dec(r.owed).greaterThan(0) && r.bill.dueDate < now,
        enteredByName: r.bill.enteredByName,
        opening: r.bill.opening,
      })),
      total?.n ?? 0,
      input,
    ),
    dueThisWeek: { count: Number(c?.weekCount ?? 0), amount: toAmount(c?.weekAmount ?? '0') },
    overdue: { count: Number(c?.overdueCount ?? 0), amount: toAmount(c?.overdueAmount ?? '0') },
    today: now,
    can: { enter: can(access, 'bill.enter') },
  }
}

async function paymentsOf(db: Pick<Database, 'select'>, billId: string): Promise<BillPayment[]> {
  const rows = await db
    .select({
      payment: billPayments,
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      journalNumber: ledgerJournals.number,
    })
    .from(billPayments)
    .leftJoin(bankAccounts, eq(bankAccounts.id, billPayments.bankAccountId))
    .leftJoin(ledgerJournals, eq(ledgerJournals.id, billPayments.journalId))
    .where(eq(billPayments.billId, billId))
    .orderBy(asc(billPayments.paidOn), asc(billPayments.createdAt))
  const reversalOf = new Map(
    rows.filter((r) => r.payment.reversesId).map((r) => [r.payment.reversesId, r.payment]),
  )
  return rows
    .filter((r) => !r.payment.reversesId)
    .map((r) => {
      const p = r.payment
      const reversal = reversalOf.get(p.id)
      return {
        id: p.id,
        paidOn: p.paidOn,
        source: p.source,
        fromLabel:
          p.source === 'petty_cash' || !r.bankName || !r.accountNumber
            ? 'Petty cash'
            : bankAccountLabel({ bankName: r.bankName, accountNumber: r.accountNumber }),
        reference: p.reference,
        gross: toAmount(p.gross),
        wht: toAmount(p.wht),
        net: toAmount(p.net),
        whtRate: p.whtRate ? dec(p.whtRate).toString() : null,
        whtCategory: p.whtCategory,
        whtToVerify: p.whtToVerify,
        whtOverrideReason: p.whtOverrideReason,
        byName: p.byName,
        reversed: reversal
          ? { on: reversal.paidOn, byName: reversal.byName, reason: reversal.reason ?? '' }
          : null,
        journalNumber: r.journalNumber,
      }
    })
}

export async function billView(db: Database, access: Access, bill: BillRow): Promise<BillDetail> {
  const [about] = await db
    .select({
      supplier: suppliers,
      hotelName: properties.name,
      hotelArchived: properties.archivedAt,
      companyName: entities.name,
    })
    .from(suppliers)
    .innerJoin(properties, eq(properties.id, bill.propertyId))
    .innerJoin(entities, eq(entities.id, bill.entityId))
    .where(eq(suppliers.id, bill.supplierId))
  if (!about) throw new Error('bill without supplier')
  const lines = await db
    .select({
      line: billLines,
      number: ledgerAccounts.number,
      name: ledgerAccounts.name,
    })
    .from(billLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, billLines.accountId))
    .where(eq(billLines.billId, bill.id))
    .orderBy(asc(billLines.lineNo))
  const payments = await paymentsOf(db, bill.id)
  const paid = payments.filter((p) => !p.reversed).reduce((sum, p) => sum.plus(p.gross), dec('0'))
  const open = ['approved', 'part_paid'].includes(bill.status)
    ? toAmount(dec(bill.total).minus(paid))
    : '0.00'
  const status = await shownStatus(db, bill)
  const approval = await openApproval(db, bill)
  const now = today()
  const rule = await ruleFor(db, access.organizationId, about.supplier, now)
  const [journalRow] = bill.journalId
    ? await db
        .select({ number: ledgerJournals.number })
        .from(ledgerJournals)
        .where(eq(ledgerJournals.id, bill.journalId))
    : []
  const hotelOpen = about.hotelArchived === null
  const draft = status === 'draft'
  const limit = approveLimitOf(access)
  const receipt = await receiptOfBill(db, bill)
  const overOrder = receipt ? overOrderOf(bill.subtotal, receipt.value) : null
  // Above what was received: another bill approver, never the enterer (bill_over_order).
  // The owner approves their own (decision 0041).
  const enteredByMe = bill.enteredByMemberId === access.memberId && !ownerSelfApproves(access)
  const mayApprove = can(access, 'bill.approve') && withinLimit(access, bill.total)
  return {
    id: bill.id,
    supplierId: bill.supplierId,
    supplierName: about.supplier.name,
    propertyId: bill.propertyId,
    hotelName: about.hotelName,
    entityId: bill.entityId,
    companyName: about.companyName,
    supplierInvoiceNumber: bill.supplierInvoiceNumber,
    billDate: bill.billDate,
    dueDate: bill.dueDate,
    status,
    total: toAmount(bill.total),
    open,
    overdue: dec(open).greaterThan(0) && bill.dueDate < now,
    enteredByName: bill.enteredByName,
    opening: bill.opening,
    subtotal: toAmount(bill.subtotal),
    inputVat: toAmount(bill.inputVat),
    lines: lines.map(({ line, number, name }) => ({
      lineNo: line.lineNo,
      accountId: line.accountId,
      accountLabel: `${number} ${name}`,
      department: line.department,
      description: line.description,
      amount: toAmount(line.amount),
    })),
    payments,
    version: bill.version,
    supplier: {
      name: about.supplier.name,
      tin: about.supplier.tin,
      whtCategory: about.supplier.whtCategory,
      payeeType: about.supplier.payeeType,
      archived: about.supplier.archivedAt !== null,
    },
    wht: rule ? { rate: rule.rate, withoutTin: rule.withoutTin, toVerify: rule.toVerify } : null,
    approval: approval
      ? {
          id: approval.id,
          approverName: approval.approverName ?? '',
          requestedAt: approval.requestedAt.toISOString(),
        }
      : null,
    declined:
      draft && bill.declinedByName
        ? { byName: bill.declinedByName, comment: bill.declineComment ?? '' }
        : null,
    approvedByName: bill.approvedByName,
    journalNumber: journalRow?.number ?? null,
    voidReason: bill.voidReason,
    voidedByName: bill.voidedByName,
    receipt,
    overOrder,
    myLimit: limit,
    can: {
      edit: draft && hotelOpen && can(access, 'bill.enter'),
      approve: draft && hotelOpen && mayApprove && !(overOrder && enteredByMe),
      submit:
        draft &&
        hotelOpen &&
        can(access, 'bill.enter') &&
        (!withinLimit(access, bill.total) || (overOrder !== null && enteredByMe)),
      void:
        draft || status === 'pending_approval'
          ? can(access, 'bill.enter')
          : status === 'approved' && can(access, 'bill.approve') && withinLimit(access, bill.total),
      pay:
        (status === 'approved' || status === 'part_paid') && hotelOpen && can(access, 'bill.pay'),
    },
  }
}

// One bill, in the member's hotels.
export async function getBill(db: Database, access: Access, billId: string) {
  requireBillRead(access)
  return billView(db, access, await findBill(db, access, billId))
}

// What the bill and petty cash forms pick from at a hotel.
export async function billOptions(
  db: Database,
  access: Access,
  propertyId: string,
): Promise<PayablesOptions> {
  requirePayables(access, [...BILL_READERS, 'petty_cash.spend'], BILLS_ONLY)
  const { hotel, company } = await loadBillHotel(db, access, propertyId)
  await ensureChart(db, access.organizationId, company)
  const [accounts, banks, [float]] = await Promise.all([
    db
      .select()
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.entityId, company.id),
          isNull(ledgerAccounts.archivedAt),
          inArray(ledgerAccounts.type, ['asset', 'expense']),
        ),
      )
      .orderBy(asc(ledgerAccounts.number)),
    db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, company.id),
          eq(bankAccounts.currency, 'NGN'),
          isNull(bankAccounts.archivedAt),
        ),
      )
      .orderBy(asc(bankAccounts.bankName)),
    db.select().from(pettyCashFloats).where(eq(pettyCashFloats.propertyId, hotel.id)),
  ])
  return {
    entityId: company.id,
    companyName: company.name,
    hotelName: hotel.name,
    businessDate: hotel.businessDate,
    accounts: accounts.map((a) => ({
      id: a.id,
      label: `${a.number} ${a.name}`,
      type: a.type as 'asset' | 'expense',
      department: a.department,
    })),
    bankAccounts: banks.map((b) => ({ id: b.id, label: bankAccountLabel(b) })),
    pettyCash: float ? { id: float.id, balance: await pettyBalance(db, float.id) } : null,
    myLimit: approveLimitOf(access),
  }
}
