// Bill payments (spec: "Payment", plan ⚑ 12): Vento records a payment made at the bank or from the
// hotel's petty cash; it never moves money. Gross ≤ what is still owed, dated on or after the bill
// date, not after the company's latest business date nor in a locked month. WHT is worked out from
// the supplier's category and the rule in force on the payment date (ruleFor), may be lowered down
// to ₦0.00 with a reason, never raised. Journal: Dr accounts payable (gross), Cr bank or petty cash
// (net), Cr WHT payable. A payment is reversed (never deleted) by a second row and a reversing
// journal on the hotel's business date; the bill's status recomputes.
import {
  dec,
  newId,
  PAYABLES_REASON_MIN,
  type RecordPaymentInput,
  recordPaymentSchema,
  toAmount,
  type WhtPreview,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { bankLineLinks } from '../db/schema/bank.ts'
import {
  billPayments,
  bills,
  pettyCashEntries,
  pettyCashFloats,
  suppliers,
} from '../db/schema/payables.ts'
import { ensureChart } from '../ledger/chart.ts'
import type { Access } from '../tenancy/access.ts'
import { billView } from './bill-view.ts'
import { type BillRow, findBill, lockBill, paidOn } from './bills.ts'
import { companyBank, controlAccount, loadBillHotel, requirePayables, type Tx } from './context.ts'
import {
  billNotFound,
  billNotOpen,
  keyReused,
  notPositive,
  PAY_ONLY,
  paymentBeforeBill,
  paymentNotFound,
  paymentOnStatement,
  paymentReversed,
  paymentTooLarge,
  pettyCashNotSetUp,
  pettyCashShort,
  whtReasonRequired,
  whtTooHigh,
} from './errors.ts'
import { pettyBalance } from './petty-balance.ts'
import { postDocument, reverseDocument } from './post.ts'
import { ruleFor, whtFigures } from './wht.ts'

const requirePay = (access: Access) => requirePayables(access, ['bill.pay'], PAY_ONLY)

const isOpen = (bill: BillRow) => bill.status === 'approved' || bill.status === 'part_paid'

async function supplierOf(db: Pick<Database, 'select'>, bill: BillRow) {
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, bill.supplierId))
  if (!supplier) throw billNotFound()
  return supplier
}

// What the rule gives on a payment, shown before saving.
export async function whtPreview(
  db: Database,
  access: Access,
  input: { billId: string; paidOn: string; amount: string },
): Promise<WhtPreview> {
  requirePay(access)
  const bill = await findBill(db, access, input.billId)
  const supplier = await supplierOf(db, bill)
  const gross = toAmount(input.amount)
  const rule = await ruleFor(db, access.organizationId, supplier, input.paidOn)
  const figures = whtFigures(rule, supplier.whtCategory, gross)
  return {
    wht: figures.wht,
    net: figures.net,
    rate: rule?.rate ?? '0',
    category: supplier.whtCategory,
    withoutTin: rule?.withoutTin ?? false,
    toVerify: rule?.toVerify ?? false,
  }
}

async function byKey(db: Pick<Database, 'select'>, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(billPayments)
    .where(
      and(
        eq(billPayments.organizationId, access.organizationId),
        eq(billPayments.idempotencyKey, key),
      ),
    )
  if (!row) return undefined
  if (row.byMemberId !== access.memberId) throw keyReused()
  return row
}

// The bill's status from what is still owed.
async function settle(tx: Tx, bill: BillRow) {
  const paid = await paidOn(tx, bill.id)
  const status = paid.isZero()
    ? 'approved'
    : paid.greaterThanOrEqualTo(bill.total)
      ? 'paid'
      : 'part_paid'
  if (status === bill.status) return bill
  const [saved] = await tx
    .update(bills)
    .set({ status, version: bill.version + 1, updatedAt: new Date() })
    .where(eq(bills.id, bill.id))
    .returning()
  return saved ?? bill
}

// The hotel's petty cash, FOR UPDATE: spending from it is serialized, so it never goes below ₦0.00.
export async function lockFloat(tx: Tx, propertyId: string) {
  const [float] = await tx
    .select()
    .from(pettyCashFloats)
    .where(eq(pettyCashFloats.propertyId, propertyId))
    .for('update')
  if (!float) throw pettyCashNotSetUp()
  return float
}

export async function recordPayment(db: Database, access: Access, raw: RecordPaymentInput) {
  requirePay(access)
  const input = recordPaymentSchema.parse(raw)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return billView(db, access, await findBill(db, access, replay.billId))
  const current = await findBill(db, access, input.billId)
  if (!isOpen(current)) throw billNotOpen()
  if (input.paidOn < current.billDate) throw paymentBeforeBill(current.billDate)
  const gross = toAmount(input.amount)
  if (!dec(gross).greaterThan(0)) throw notPositive('amount')
  const supplier = await supplierOf(db, current)
  const rule = await ruleFor(db, access.organizationId, supplier, input.paidOn)
  const computed = whtFigures(rule, supplier.whtCategory, gross)
  const wht = input.wht === undefined ? computed.wht : toAmount(input.wht)
  if (dec(wht).lessThan(0)) throw notPositive('wht')
  if (dec(wht).greaterThan(computed.wht)) throw whtTooHigh(computed.wht)
  const lowered = dec(wht).lessThan(computed.wht)
  const reason = input.whtReason?.trim() ?? ''
  if (lowered && reason.length < PAYABLES_REASON_MIN) throw whtReasonRequired()
  const net = toAmount(dec(gross).minus(wht))
  const where = await loadBillHotel(db, access, current.propertyId)
  await ensureChart(db, access.organizationId, where.company)
  try {
    const bill = await db.transaction(async (tx) => {
      // The hotel FOR SHARE first (lock step 2), then the bill: the order the inbox's yes takes
      // (approvals/service.ts), so night audit (hotel FOR UPDATE) can't cross it.
      const { hotel, company } = await loadBillHotel(tx, access, current.propertyId, { hold: true })
      const bill = await lockBill(tx, access.organizationId, input.billId)
      if (!isOpen(bill)) throw billNotOpen()
      const open = dec(bill.total).minus(await paidOn(tx, bill.id))
      if (dec(gross).greaterThan(open)) throw paymentTooLarge(toAmount(open))
      const payable = await controlAccount(tx, company.id, 'accounts_payable')
      const whtAccount = dec(wht).isZero()
        ? null
        : await controlAccount(tx, company.id, 'wht_payable')
      let from: {
        accountId: string
        label: string
        bankAccountId: string | null
        pettyCashId: string | null
      }
      if (input.source === 'bank') {
        const bank = await companyBank(tx, access, company.id, input.bankAccountId ?? '')
        from = {
          accountId: bank.ledgerAccountId,
          label: bank.label,
          bankAccountId: bank.id,
          pettyCashId: null,
        }
      } else {
        const float = await lockFloat(tx, hotel.id)
        const balance = await pettyBalance(tx, float.id)
        if (dec(net).greaterThan(balance)) throw pettyCashShort(balance)
        from = {
          accountId: float.accountId,
          label: 'Petty cash',
          bankAccountId: null,
          pettyCashId: float.id,
        }
      }
      const posted = await postDocument(tx, access, company, {
        date: input.paidOn,
        source: 'bill_payment',
        memo: `Payment of bill ${bill.supplierInvoiceNumber} · ${supplier.name} · ${input.reference}`,
        idempotencyKey: newId(),
        lines: [
          {
            accountId: payable,
            propertyId: hotel.id,
            department: null,
            debit: gross,
            credit: '0.00',
            memo: supplier.name,
          },
          {
            accountId: from.accountId,
            propertyId: hotel.id,
            department: null,
            debit: '0.00',
            credit: net,
            memo: from.label,
          },
          ...(whtAccount
            ? [
                {
                  accountId: whtAccount,
                  propertyId: hotel.id,
                  department: null,
                  debit: '0.00',
                  credit: wht,
                  memo: `WHT · ${supplier.name}`,
                },
              ]
            : []),
        ],
      })
      const [payment] = await tx
        .insert(billPayments)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          billId: bill.id,
          paidOn: input.paidOn,
          source: input.source,
          bankAccountId: from.bankAccountId,
          pettyCashId: from.pettyCashId,
          reference: input.reference,
          gross,
          wht,
          net,
          whtRuleId: rule?.id ?? null,
          whtRate: rule?.rate ?? null,
          whtCategory: rule ? supplier.whtCategory : null,
          whtToVerify: rule?.toVerify ?? false,
          whtOverrideReason: lowered ? reason : null,
          journalId: posted.id,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!payment) throw paymentNotFound()
      if (from.pettyCashId) {
        await tx.insert(pettyCashEntries).values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          pettyCashId: from.pettyCashId,
          kind: 'bill_payment',
          date: input.paidOn,
          amount: toAmount(dec(net).negated()),
          description: `Bill ${bill.supplierInvoiceNumber} · ${supplier.name}`,
          supplierId: supplier.id,
          reference: input.reference,
          billPaymentId: payment.id,
          journalId: posted.id,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: newId(),
        })
      }
      const saved = await settle(tx, bill)
      await recordAudit(tx, access, {
        action: 'bill.payment_recorded',
        entityType: 'bill',
        entityId: bill.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        reason: lowered ? reason : null,
        after: {
          paymentId: payment.id,
          supplierName: supplier.name,
          supplierInvoiceNumber: bill.supplierInvoiceNumber,
          paidOn: input.paidOn,
          from: from.label,
          reference: input.reference,
          gross,
          wht,
          net,
          whtRate: rule?.rate ?? null,
          whtComputed: computed.wht,
          whtToVerify: rule?.toVerify ?? false,
          status: saved.status,
          journalNumber: posted.number,
        },
      })
      return saved
    })
    return billView(db, access, bill)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return billView(db, access, await findBill(db, access, again.billId))
    }
    throw error
  }
}

export async function reversePayment(
  db: Database,
  access: Access,
  input: { paymentId: string; reason: string; idempotencyKey: string },
) {
  requirePay(access)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return billView(db, access, await findBill(db, access, replay.billId))
  const [peek] = await db
    .select()
    .from(billPayments)
    .where(
      and(
        eq(billPayments.id, input.paymentId),
        eq(billPayments.organizationId, access.organizationId),
      ),
    )
  if (!peek || peek.reversesId) throw paymentNotFound()
  const current = await findBill(db, access, peek.billId)
  const reason = input.reason.trim()
  try {
    const bill = await db.transaction(async (tx) => {
      // The hotel FOR SHARE first (lock step 2), then the bill: the order the inbox's yes takes
      // (approvals/service.ts), so night audit (hotel FOR UPDATE) can't cross it.
      const { hotel, company } = await loadBillHotel(tx, access, current.propertyId, { hold: true })
      const bill = await lockBill(tx, access.organizationId, current.id)
      const [already] = await tx
        .select({ id: billPayments.id })
        .from(billPayments)
        .where(eq(billPayments.reversesId, peek.id))
      if (already) throw paymentReversed()
      // Stage 5 brick 7: a payment matched to a bank line is unmatched first (Matching › Money out).
      const [onStatement] = await tx
        .select({ id: bankLineLinks.id })
        .from(bankLineLinks)
        .where(and(eq(bankLineLinks.billPaymentId, peek.id), isNull(bankLineLinks.releasedAt)))
      if (onStatement) throw paymentOnStatement()
      const supplier = await supplierOf(tx, bill)
      const reversed = await reverseDocument(tx, access, company, {
        journalId: peek.journalId,
        date: hotel.businessDate,
        reason,
        idempotencyKey: newId(),
      })
      const [row] = await tx
        .insert(billPayments)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          billId: bill.id,
          paidOn: hotel.businessDate,
          source: peek.source,
          bankAccountId: peek.bankAccountId,
          pettyCashId: peek.pettyCashId,
          reference: peek.reference,
          gross: peek.gross,
          wht: peek.wht,
          net: peek.net,
          whtRuleId: peek.whtRuleId,
          whtRate: peek.whtRate,
          whtCategory: peek.whtCategory,
          whtToVerify: peek.whtToVerify,
          journalId: reversed.id,
          reversesId: peek.id,
          reason,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!row) throw paymentNotFound()
      if (peek.pettyCashId) {
        await lockFloat(tx, hotel.id)
        await tx.insert(pettyCashEntries).values({
          organizationId: access.organizationId,
          entityId: company.id,
          propertyId: hotel.id,
          pettyCashId: peek.pettyCashId,
          kind: 'bill_payment_reversed',
          date: hotel.businessDate,
          amount: toAmount(peek.net),
          description: `Payment of bill ${bill.supplierInvoiceNumber} reversed · ${supplier.name}`,
          supplierId: supplier.id,
          reference: peek.reference,
          billPaymentId: row.id,
          journalId: reversed.id,
          byMemberId: access.memberId,
          byName: access.userName,
          idempotencyKey: newId(),
        })
      }
      const saved = await settle(tx, bill)
      await recordAudit(tx, access, {
        action: 'bill.payment_reversed',
        entityType: 'bill',
        entityId: bill.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        reason,
        after: {
          paymentId: peek.id,
          supplierName: supplier.name,
          supplierInvoiceNumber: bill.supplierInvoiceNumber,
          gross: toAmount(peek.gross),
          wht: toAmount(peek.wht),
          net: toAmount(peek.net),
          status: saved.status,
          journalNumber: reversed.number,
        },
      })
      return saved
    })
    return billView(db, access, bill)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return billView(db, access, await findBill(db, access, again.billId))
      throw paymentReversed()
    }
    throw error
  }
}
