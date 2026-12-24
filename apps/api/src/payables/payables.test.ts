// Stage 5 brick 6 (docs/specs/stage-5-suppliers-bills.md, "Tests"): suppliers and their bank change
// exception, bills through approval within and above limits (never by the enterer), decline and
// void, payments with WHT (with and without a TIN, lowered with a reason), caps and locked months,
// reversals and the status they leave, the journals each event posts, petty cash and its count,
// What we owe, the suppliers import with undo, and who may see what.
import {
  type ApprovalView,
  type BillDetail,
  type BillList,
  type CountResult,
  type DataImportJob,
  dec,
  newId,
  type PettyCashView,
  type ReportView,
  type Supplier,
  type SupplierList,
  toAmount,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { bills } from '../db/schema/payables.ts'
import { switchFeature } from '../features/switches.ts'
import { draft, PINS } from '../ledger/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  approveBill,
  billInput,
  type Coded,
  enterBill,
  type KoraPayables,
  koraPayables,
  supplier,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('suppliers, bills and petty cash', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let bariga: Supplier
  let diesel: Supplier

  // A journal's lines as [account number, debit, credit], in line order.
  async function linesOf(journalId: string | null | undefined) {
    const rows = await t.db
      .select({
        number: ledgerAccounts.number,
        debit: ledgerJournalLines.debit,
        credit: ledgerJournalLines.credit,
      })
      .from(ledgerJournalLines)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
      .where(eq(ledgerJournalLines.journalId, journalId ?? ''))
      .orderBy(asc(ledgerJournalLines.lineNo))
    return rows.map((r) => [r.number, r.debit, r.credit])
  }

  async function journalOf(billId: string) {
    const [row] = await t.db.select().from(bills).where(eq(bills.id, billId))
    return row
  }

  const pay = (who: typeof k.finance, billId: string, input: Record<string, unknown>) =>
    t.rpc<BillDetail & Coded>(who.cookie, 'bills/pay', {
      billId,
      source: 'bank',
      bankAccountId: k.bankId,
      paidOn: '2026-11-24',
      reference: 'ZEN/TRF/0001',
      idempotencyKey: newId(),
      ...input,
    })

  beforeAll(async () => {
    k = await koraPayables(t)
    bariga = await supplier(t, k.finance, {
      name: 'Bariga Fresh Fish Ltd',
      tin: '20394857-0001',
      bankName: 'Access Bank',
      accountNumber: '0123456789',
      accountName: 'Bariga Fresh Fish Ltd',
      whtCategory: 'supply_of_goods',
    })
    // No TIN: WHT at the higher rate.
    diesel = await supplier(t, k.gm, {
      name: 'Mainland Diesel Supply Ltd',
      whtCategory: 'contracts',
      bankName: 'GTBank',
      accountNumber: '0234567891',
      accountName: 'Mainland Diesel Supply Ltd',
    })
  })

  describe('suppliers', () => {
    it('keeps names unique among active suppliers, whatever the capitals', async () => {
      const twin = await t.rpc<Coded>(k.finance.cookie, 'suppliers/create', {
        name: 'BARIGA FRESH FISH LTD',
        whtCategory: 'supply_of_goods',
        payeeType: 'company',
      })
      expect(twin.status).toBe(409)
      expect(twin.data.data?.code).toBe('SUPPLIER_NAME_TAKEN')
    })

    it('wants the bank details together', async () => {
      const half = await t.rpc<Coded>(k.finance.cookie, 'suppliers/create', {
        name: 'Half Bank Ltd',
        bankName: 'Zenith Bank',
        whtCategory: 'none',
        payeeType: 'company',
      })
      expect(half.status).toBe(400)
    })

    it('archives and restores with a reason; an archived supplier gets no new bill', async () => {
      const temp = await supplier(t, k.finance, { name: 'Temporary Ice Ltd' })
      const archived = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/archive', {
        supplierId: temp.id,
        reason: 'Stopped supplying',
      })
      expect(archived.data.archived).toBe(true)
      const refused = await t.rpc<Coded>(
        k.finance.cookie,
        'bills/create',
        billInput(k, temp.id, 'ICE-1', [{ account: '5110', amount: '1000' }]),
      )
      expect(refused.data.data?.code).toBe('SUPPLIER_ARCHIVED')
      const restored = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/restore', {
        supplierId: temp.id,
        reason: 'Back again',
      })
      expect(restored.data.archived).toBe(false)
      expect(await auditFor(t, k.orgId, 'supplier.archived', temp.id)).toHaveLength(1)
      expect(await auditFor(t, k.orgId, 'supplier.restored', temp.id)).toHaveLength(1)
    })

    it('front desk can neither see nor keep suppliers', async () => {
      const list = await t.rpc<Coded>(k.frontDesk.cookie, 'suppliers/list', {})
      expect(list.status).toBe(403)
    })

    it('a bank change on a supplier with no bill is no exception and no email', async () => {
      const before = t.email.sent.length
      const fresh = await supplier(t, k.finance, { name: 'Fresh Farms Ltd' })
      const changed = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/update', {
        supplierId: fresh.id,
        version: fresh.version,
        name: fresh.name,
        whtCategory: 'supply_of_goods',
        payeeType: 'company',
        bankName: 'UBA',
        accountNumber: '1098765432',
        accountName: 'Fresh Farms Ltd',
      })
      expect(changed.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'supplier.updated', fresh.id)
      expect((event?.after ?? {}) as { exception?: string }).not.toHaveProperty('exception')
      expect(t.email.sent.length).toBe(before)
    })
  })

  describe('bills', () => {
    it('refuses the same invoice number for the same supplier', async () => {
      await enterBill(
        t,
        k.finance,
        billInput(k, bariga.id, 'INV-2041', [{ account: '5110', amount: '5000' }]),
      )
      const twin = await t.rpc<Coded>(
        k.finance.cookie,
        'bills/create',
        billInput(k, bariga.id, 'inv-2041', [{ account: '5110', amount: '7000' }]),
      )
      expect(twin.status).toBe(409)
      expect(twin.data.message).toBe('Bariga Fresh Fish Ltd already has bill INV-2041.')
    })

    it('finance approves within the limit; the journal posts Dr lines and VAT, Cr payables', async () => {
      const bill = await enterBill(
        t,
        k.owner,
        billInput(
          k,
          bariga.id,
          'INV-2050',
          [{ account: '5110', amount: '800000', department: 'food' }],
          {
            inputVat: '60000',
          },
        ),
      )
      expect(bill).toMatchObject({ status: 'draft', total: '860000.00', dueDate: '2026-12-20' })
      const approved = await approveBill(t, k.finance, bill)
      expect(approved.status).toBe(200)
      expect(approved.data.status).toBe('approved')
      const row = await journalOf(bill.id)
      expect(await linesOf(row?.journalId)).toEqual([
        ['5110', '800000.00', '0.00'],
        ['1250', '60000.00', '0.00'],
        ['2010', '0.00', '860000.00'],
      ])
      const [journal] = await t.db
        .select()
        .from(ledgerJournals)
        .where(eq(ledgerJournals.id, row?.journalId ?? ''))
      expect(journal).toMatchObject({ source: 'bill', status: 'posted', date: '2026-11-20' })
      // A bill journal is reversed from the bill, never by hand.
      const byHand = await t.rpc<Coded>(k.finance.cookie, 'ledger/reverseJournal', {
        id: journal?.id,
        date: '2026-11-25',
        reason: 'Trying',
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(byHand.data.data?.code).toBe('JOURNAL_NOT_POSTED')
    })

    it('above the GM limit goes to the inbox; never to the enterer; finance approves with a PIN', async () => {
      const bill = await enterBill(
        t,
        k.gm,
        billInput(k, diesel.id, 'MDS-0099', [
          { account: '6430', amount: '850000', department: 'utilities' },
        ]),
      )
      const direct = await approveBill(t, k.gm, bill)
      expect(direct.status).toBe(403)
      expect(direct.data.message).toBe(
        'Over your ₦500,000.00 limit. A GM, finance or the owner approves it.',
      )
      const self = await t.rpc<Coded>(k.gm.cookie, 'bills/submit', {
        billId: bill.id,
        approverMemberId: k.gm.memberId,
        idempotencyKey: newId(),
      })
      expect(self.data.data?.code).toBe('SELF_APPROVAL')
      const asked = await t.rpc<BillDetail & Coded>(k.gm.cookie, 'bills/submit', {
        billId: bill.id,
        approverMemberId: k.finance.memberId,
        idempotencyKey: newId(),
      })
      expect(asked.status).toBe(200)
      expect(asked.data.status).toBe('pending_approval')
      const approvalId = asked.data.approval?.id ?? ''
      const yes = await t.rpc<ApprovalView>(k.finance.cookie, 'approvals/approve', {
        id: approvalId,
        pin: PINS.kunle,
      })
      expect(yes.status).toBe(200)
      const after = await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: bill.id })
      expect(after.data).toMatchObject({ status: 'approved', approvedByName: 'Kunle Ade' })
      const [event] = await auditFor(t, k.orgId, 'bill.approved', bill.id)
      expect(event?.approverMemberId).toBe(k.finance.memberId)
    })

    it('checks the approver limit: finance can not take a ₦6,000,000 bill, the owner can', async () => {
      const big = await enterBill(
        t,
        k.finance,
        billInput(k, diesel.id, 'MDS-0100', [{ account: '6430', amount: '6000000' }]),
      )
      const own = await t.rpc<Coded>(k.finance.cookie, 'bills/submit', {
        billId: big.id,
        approverMemberId: k.finance.memberId,
        idempotencyKey: newId(),
      })
      expect(own.data.data?.code).toBe('SELF_APPROVAL')
      const gm = await t.rpc<Coded>(k.finance.cookie, 'bills/submit', {
        billId: big.id,
        approverMemberId: k.gm.memberId,
        idempotencyKey: newId(),
      })
      expect(gm.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')
      const asked = await t.rpc<BillDetail>(k.finance.cookie, 'bills/submit', {
        billId: big.id,
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(asked.data.status).toBe('pending_approval')
      // Declined: back to draft with the owner's words.
      const no = await t.rpc<ApprovalView>(k.owner.cookie, 'approvals/decline', {
        id: asked.data.approval?.id,
        comment: 'Get a second quote',
      })
      expect(no.status).toBe(200)
      const back = await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: big.id })
      expect(back.data).toMatchObject({
        status: 'draft',
        declined: { byName: 'Adaeze Okafor', comment: 'Get a second quote' },
      })
      expect(await auditFor(t, k.orgId, 'bill.declined', big.id)).toHaveLength(1)
    })

    it('the storekeeper enters but never approves', async () => {
      const bill = await enterBill(
        t,
        k.storekeeper,
        billInput(k, bariga.id, 'INV-2060', [{ account: '5110', amount: '1000' }]),
      )
      const direct = await approveBill(t, k.storekeeper, bill)
      expect(direct.status).toBe(403)
      const asked = await t.rpc<BillDetail>(k.storekeeper.cookie, 'bills/submit', {
        billId: bill.id,
        approverMemberId: k.gm.memberId,
        idempotencyKey: newId(),
      })
      expect(asked.data.status).toBe('pending_approval')
    })

    it('voids a draft, and an approved bill with a reversing journal', async () => {
      const draft = await enterBill(
        t,
        k.finance,
        billInput(k, bariga.id, 'INV-2070', [{ account: '5110', amount: '2000' }]),
      )
      const voided = await t.rpc<BillDetail>(k.finance.cookie, 'bills/void', {
        billId: draft.id,
        reason: 'Entered twice',
      })
      expect(voided.data.status).toBe('void')
      const posted = await enterBill(
        t,
        k.owner,
        billInput(k, bariga.id, 'INV-2071', [{ account: '5110', amount: '3000' }]),
      )
      await approveBill(t, k.finance, posted)
      const undone = await t.rpc<BillDetail>(k.finance.cookie, 'bills/void', {
        billId: posted.id,
        reason: 'Wrong supplier',
      })
      expect(undone.data.status).toBe('void')
      const row = await journalOf(posted.id)
      expect(await linesOf(row?.voidJournalId)).toEqual([
        ['5110', '0.00', '3000.00'],
        ['2010', '3000.00', '0.00'],
      ])
      // The number is free again once void.
      await enterBill(
        t,
        k.finance,
        billInput(k, bariga.id, 'INV-2071', [{ account: '5110', amount: '3000' }]),
      )
    })
  })

  describe('payments', () => {
    let fish: BillDetail
    beforeAll(async () => {
      fish = await enterBill(
        t,
        k.owner,
        billInput(k, bariga.id, 'INV-3000', [{ account: '5110', amount: '850000' }]),
      )
      fish = (await approveBill(t, k.finance, fish)).data
    })

    it('shows WHT at 2% for supply of goods with a TIN', async () => {
      const preview = await t.rpc<{ wht: string; net: string; rate: string; toVerify: boolean }>(
        k.finance.cookie,
        'bills/whtPreview',
        { billId: fish.id, paidOn: '2026-11-24', amount: '850000' },
      )
      expect(preview.data).toMatchObject({
        wht: '17000.00',
        net: '833000.00',
        rate: '2',
        toVerify: true,
      })
    })

    it('refuses more than is owed, a date before the bill, and WHT above the rule', async () => {
      expect((await pay(k.finance, fish.id, { amount: '850000.01' })).data.data?.code).toBe(
        'PAYMENT_TOO_LARGE',
      )
      expect(
        (await pay(k.finance, fish.id, { amount: '1000', paidOn: '2026-11-19' })).data.data?.code,
      ).toBe('PAYMENT_BEFORE_BILL')
      expect((await pay(k.finance, fish.id, { amount: '1000', wht: '30' })).data.data?.code).toBe(
        'WHT_TOO_HIGH',
      )
      expect((await pay(k.finance, fish.id, { amount: '1000', wht: '0' })).data.data?.code).toBe(
        'WHT_REASON_REQUIRED',
      )
      expect((await pay(k.gm, fish.id, { amount: '1000' })).status).toBe(403)
    })

    it('records a part payment, then the rest: Paid, with Dr payables, Cr bank and WHT payable', async () => {
      const part = await pay(k.finance, fish.id, { amount: '350000' })
      expect(part.data).toMatchObject({ status: 'part_paid', open: '500000.00' })
      const rest = await pay(k.finance, fish.id, { amount: '500000' })
      expect(rest.data.status).toBe('paid')
      const [first] = rest.data.payments
      expect(first).toMatchObject({
        gross: '350000.00',
        wht: '7000.00',
        net: '343000.00',
        whtRate: '2',
      })
      const [journal] = await t.db
        .select()
        .from(ledgerJournals)
        .where(
          and(
            eq(ledgerJournals.organizationId, k.orgId),
            eq(ledgerJournals.number, first?.journalNumber ?? ''),
          ),
        )
      expect(journal?.source).toBe('bill_payment')
      expect(await linesOf(journal?.id)).toEqual([
        ['2010', '350000.00', '0.00'],
        ['1110', '0.00', '343000.00'],
        ['2110', '0.00', '7000.00'],
      ])
      // Void after a payment: refused.
      const voided = await t.rpc<Coded>(k.finance.cookie, 'bills/void', {
        billId: fish.id,
        reason: 'Mistake',
      })
      expect(voided.data.message).toBe('Reverse the payment first.')
    })

    it('reverses a payment with a reason; the status recomputes', async () => {
      const bill = await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: fish.id })
      const last = bill.data.payments.at(-1)
      const reversed = await t.rpc<BillDetail>(k.finance.cookie, 'bills/reversePayment', {
        paymentId: last?.id,
        reason: 'Bounced',
        idempotencyKey: newId(),
      })
      expect(reversed.data).toMatchObject({ status: 'part_paid', open: '500000.00' })
      expect(reversed.data.payments.at(-1)?.reversed).toMatchObject({ reason: 'Bounced' })
      const again = await t.rpc<Coded>(k.finance.cookie, 'bills/reversePayment', {
        paymentId: last?.id,
        reason: 'Again',
        idempotencyKey: newId(),
      })
      expect(again.data.data?.code).toBe('PAYMENT_REVERSED')
    })

    it('without a TIN, WHT is at the higher rate; lowered only with a reason', async () => {
      const bill = await enterBill(
        t,
        k.owner,
        billInput(k, diesel.id, 'MDS-0200', [{ account: '6430', amount: '200000' }]),
      )
      await approveBill(t, k.finance, bill)
      const paid = await pay(k.finance, bill.id, { amount: '100000' })
      expect(paid.data.payments[0]).toMatchObject({
        wht: '10000.00',
        net: '90000.00',
        whtRate: '10',
      })
      const lowered = await pay(k.finance, bill.id, {
        amount: '100000',
        wht: '5000',
        whtReason: 'Supplier gave its TIN certificate',
      })
      expect(lowered.data.status).toBe('paid')
      expect(lowered.data.payments[1]).toMatchObject({
        wht: '5000.00',
        whtOverrideReason: 'Supplier gave its TIN certificate',
      })
    })

    it('refuses a payment dated in a locked month', async () => {
      const october = await enterBill(
        t,
        k.owner,
        billInput(k, bariga.id, 'INV-OCT', [{ account: '5110', amount: '10000' }], {
          billDate: '2026-10-20',
        }),
      )
      await approveBill(t, k.finance, october)
      const locked = await t.rpc<Coded>(k.finance.cookie, 'ledger/lockMonth', {
        entityId: k.hospitality.id,
        month: '2026-10',
      })
      expect(locked.status).toBe(200)
      const late = await pay(k.finance, october.id, { amount: '10000', paidOn: '2026-10-31' })
      expect(late.data.data?.code).toBe('MONTH_LOCKED')
    })
  })

  describe('the bank change exception', () => {
    it('raises setup_changed and emails the owner when the supplier has bills', async () => {
      const current = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/get', {
        supplierId: diesel.id,
      })
      const changed = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/update', {
        supplierId: diesel.id,
        version: current.data.version,
        name: diesel.name,
        whtCategory: 'contracts',
        payeeType: 'company',
        bankName: 'GTBank',
        accountNumber: '0999999999',
        accountName: 'Mainland Diesel Supply Ltd',
      })
      expect(changed.status).toBe(200)
      const events = await auditFor(t, k.orgId, 'supplier.updated', diesel.id)
      const after = events.at(-1)?.after as Record<string, unknown>
      expect(after).toMatchObject({
        exception: 'setup_changed',
        bankBefore: 'GTBank ••••7891',
        bankAfter: 'GTBank ••••9999',
        accountNumber: '••••9999',
      })
      expect(JSON.stringify(events.at(-1))).not.toContain('0999999999')
      const mail = t.email.lastTo(k.owner.email)
      expect(mail?.subject).toBe('Bank details changed for Mainland Diesel Supply Ltd')
    })
  })

  describe('petty cash', () => {
    it('is set up by finance, refuses to go below zero, and counts against the balance', async () => {
      const none = await t.rpc<PettyCashView>(k.gm.cookie, 'pettyCash/get', { propertyId: k.vi.id })
      expect(none.data.pettyCash).toBeNull()
      const gmSetUp = await t.rpc<Coded>(k.gm.cookie, 'pettyCash/setUp', {
        propertyId: k.vi.id,
        accountId: k.accounts.byNumber('1020').id,
        float: '100000',
      })
      expect(gmSetUp.status).toBe(403)
      const set = await t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/setUp', {
        propertyId: k.vi.id,
        accountId: k.accounts.byNumber('1020').id,
        float: '100000',
      })
      expect(set.data.pettyCash).toMatchObject({ float: '100000.00', balance: '0.00' })
      const expense = (amount: string, extra: Record<string, unknown> = {}) =>
        t.rpc<PettyCashView & Coded>(k.gm.cookie, 'pettyCash/expense', {
          propertyId: k.vi.id,
          date: '2026-11-25',
          amount,
          accountId: k.accounts.byNumber('6310').id,
          department: 'maintenance',
          note: 'Plumber for room 204',
          idempotencyKey: newId(),
          ...extra,
        })
      expect((await expense('5000')).data.data?.code).toBe('PETTY_CASH_SHORT')
      const topped = await t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/topUp', {
        propertyId: k.vi.id,
        bankAccountId: k.bankId,
        amount: '100000',
        date: '2026-11-25',
        reference: 'ZEN/TRF/0100',
        idempotencyKey: newId(),
      })
      expect(topped.data.pettyCash?.balance).toBe('100000.00')
      const spent = await expense('32250', { inputVat: '2250' })
      expect(spent.data.pettyCash?.balance).toBe('67750.00')
      const [journal] = await t.db
        .select()
        .from(ledgerJournals)
        .where(
          and(
            eq(ledgerJournals.organizationId, k.orgId),
            eq(ledgerJournals.source, 'petty_cash'),
            eq(ledgerJournals.memo, 'Petty cash · Plumber for room 204'),
          ),
        )
      expect(await linesOf(journal?.id)).toEqual([
        ['6310', '30000.00', '0.00'],
        ['1250', '2250.00', '0.00'],
        ['1020', '0.00', '32250.00'],
      ])
      const counted = await t.rpc<CountResult>(k.gm.cookie, 'pettyCash/count', {
        propertyId: k.vi.id,
        counted: '67250',
        idempotencyKey: newId(),
      })
      expect(counted.data).toEqual({
        counted: '67250.00',
        expected: '67750.00',
        difference: '-500.00',
      })
      const [event] = await auditFor(t, k.orgId, 'petty_cash.counted')
      expect(event).toMatchObject({ propertyId: k.vi.id, businessDate: '2026-11-25' })
      expect(event?.after).toMatchObject({
        exception: 'petty_cash_variance',
        difference: '-500.00',
      })
      const after = await t.rpc<PettyCashView>(k.gm.cookie, 'pettyCash/get', {
        propertyId: k.vi.id,
      })
      expect(after.data.pettyCash).toMatchObject({ balance: '67250.00', toFloat: '32750.00' })
      const exact = await t.rpc<CountResult>(k.gm.cookie, 'pettyCash/count', {
        propertyId: k.vi.id,
        counted: '67250',
        idempotencyKey: newId(),
      })
      expect(exact.data.difference).toBe('0.00')
      expect(await auditFor(t, k.orgId, 'petty_cash.counted')).toHaveLength(2)
    })
  })

  describe('What we owe and the bills list', () => {
    it('ages open bills by days past due, as of a date', async () => {
      const owed = async (date: string) => {
        const report = await t.rpc<ReportView>(k.finance.cookie, 'reports/get', {
          report: 'payables',
          propertyId: k.vi.id,
          date,
        })
        expect(report.status).toBe(200)
        return report.data.tables[0]?.rows.find((r) => r.cells.supplier === 'Bariga Fresh Fish Ltd')
          ?.cells
      }
      // INV-2050 (₦860,000) and what is left of INV-3000 (₦500,000) are due 20 Dec; INV-OCT
      // (₦10,000) was due 19 Nov. The voided INV-2071 is not owed.
      expect(await owed('2026-11-25')).toMatchObject({
        current: '1360000.00',
        d1_30: '10000.00',
        total: '1370000.00',
      })
      expect(await owed('2027-03-25')).toMatchObject({ d90: '1370000.00', current: null })
      const list = await t.rpc<BillList>(k.finance.cookie, 'bills/list', {
        propertyId: k.vi.id,
        overdue: true,
      })
      expect(list.data.items.map((b) => b.supplierInvoiceNumber)).toContain('INV-OCT')
      expect(list.data.overdue.count).toBeGreaterThanOrEqual(1)
    })
  })

  describe('scoping and isolation', () => {
    it('keeps bills to the member hotels and to the group', async () => {
      const ikeja = await t.rpc<Coded>(k.gm.cookie, 'bills/list', { propertyId: k.ikeja.id })
      expect(ikeja.status).toBe(404)
      const [any] = await t.db.select({ id: bills.id }).from(bills).limit(1)
      const theirs = await t.rpc<Coded>(k.other.cookie, 'bills/get', { billId: any?.id })
      expect(theirs.status).toBe(403)
      const supplierOfOther = await t.rpc<Coded>(k.other.cookie, 'suppliers/get', {
        supplierId: bariga.id,
      })
      expect(supplierOfOther.status).toBe(403)
    })
  })

  describe('masked phone and bank, and Show (privacy gaps)', () => {
    let fish: Supplier
    beforeAll(async () => {
      fish = await supplier(t, k.finance, {
        name: 'Epe Smoked Fish Ltd',
        contactName: 'Iya Basira',
        phone: '0802 555 0199',
        bankName: 'Access Bank',
        accountNumber: '0123454471',
        accountName: 'Epe Smoked Fish Ltd',
      })
    })
    const reveal = (who: typeof k.finance, which: 'phone' | 'account', supplierId = fish.id) =>
      t.rpc<{ value: string } & Coded>(who.cookie, 'suppliers/reveal', { supplierId, which })

    it('lists and opens the supplier with the phone masked and only the last 4 digits', async () => {
      expect(fish).toMatchObject({ maskedPhone: '+234 802 ••• 0199', accountLast4: '4471' })
      const list = await t.rpc<SupplierList>(k.storekeeper.cookie, 'suppliers/list', {
        q: 'Epe Smoked',
      })
      expect(list.data.can).toEqual({ manage: true, showBank: false })
      expect((await t.rpc<SupplierList>(k.finance.cookie, 'suppliers/list', {})).data.can).toEqual({
        manage: true,
        showBank: true,
      })
      const one = await t.rpc<Supplier>(k.finance.cookie, 'suppliers/get', { supplierId: fish.id })
      for (const body of [JSON.stringify(list.data), JSON.stringify(one.data)]) {
        expect(body).not.toContain('0123454471')
        expect(body).not.toContain('8025550199')
      }
    })

    it('shows the account number to finance, uncached and audited masked', async () => {
      const response = await t.call('/rpc/suppliers/reveal', {
        cookie: k.finance.cookie,
        body: { json: { supplierId: fish.id, which: 'account' } },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(((await response.json()) as { json: { value: string } }).json.value).toBe('0123454471')
      const [event] = await auditFor(t, k.orgId, 'supplier.bank_viewed', fish.id)
      expect(event?.actorMemberId).toBe(k.finance.memberId)
      expect(event?.after).toMatchObject({ bankName: 'Access Bank', last4: '4471' })
      expect(JSON.stringify(event?.after)).not.toContain('0123454471')
    })

    it('refuses the account number to the storekeeper and the GM, recording nothing', async () => {
      const before = (await auditFor(t, k.orgId, 'supplier.bank_viewed', fish.id)).length
      for (const who of [k.storekeeper, k.gm]) {
        expect((await reveal(who, 'account')).status).toBe(403)
      }
      expect(await auditFor(t, k.orgId, 'supplier.bank_viewed', fish.id)).toHaveLength(before)
    })

    it('shows the phone to any supplier reader, audited masked', async () => {
      const phone = await reveal(k.storekeeper, 'phone')
      expect(phone.data.value).toBe('+2348025550199')
      const [event] = await auditFor(t, k.orgId, 'supplier.phone_viewed', fish.id)
      expect(event?.after).toMatchObject({
        name: 'Epe Smoked Fish Ltd',
        phone: '+234 802 ••• 0199',
      })
      expect((await reveal(k.frontDesk, 'phone')).status).toBe(403)
    })

    it("answers not found for another group's supplier and an unknown one", async () => {
      await switchFeature(t.db, k.otherOrgId, { feature: 'finance', to: 'on', reason: 'Test' })
      try {
        expect((await reveal(k.other, 'phone')).status).toBe(404)
        expect((await reveal(k.finance, 'phone', newId())).status).toBe(404)
      } finally {
        await switchFeature(t.db, k.otherOrgId, { feature: 'finance', to: 'reset', reason: 'Test' })
      }
    })

    it('keeps the phone and account number when an edit leaves them blank', async () => {
      const current = (
        await t.rpc<Supplier>(k.finance.cookie, 'suppliers/get', { supplierId: fish.id })
      ).data
      const saved = await t.rpc<Supplier>(k.storekeeper.cookie, 'suppliers/update', {
        supplierId: fish.id,
        version: current.version,
        name: fish.name,
        contactName: 'Basira Adeyemi',
        phone: '',
        bankName: 'Access Bank',
        accountNumber: '',
        accountName: 'Epe Smoked Fish Ltd',
        whtCategory: 'supply_of_goods',
        payeeType: 'company',
      })
      expect(saved.status).toBe(200)
      expect(saved.data).toMatchObject({
        contactName: 'Basira Adeyemi',
        maskedPhone: '+234 802 ••• 0199',
        accountLast4: '4471',
      })
      expect((await reveal(k.finance, 'account')).data.value).toBe('0123454471')
      const events = await auditFor(t, k.orgId, 'supplier.updated', fish.id)
      expect(Object.keys((events.at(-1)?.after ?? {}) as object)).toEqual(['name', 'contactName'])
    })

    it('keeps only masked phones and account numbers in the audit trail', async () => {
      const [created] = await auditFor(t, k.orgId, 'supplier.created', fish.id)
      expect(created?.after).toMatchObject({
        phone: '+234 802 ••• 0199',
        accountNumber: '••••4471',
      })
      const trail = JSON.stringify(await auditFor(t, k.orgId, 'supplier.updated', fish.id))
      expect(JSON.stringify(created)).not.toContain('8025550199')
      expect(trail).not.toContain('0123454471')
    })

    it('asks for an account number when keeping a bank the supplier never had', async () => {
      const bare = await supplier(t, k.finance, { name: 'No Bank Yet Ltd' })
      const refused = await t.rpc<Coded>(k.finance.cookie, 'suppliers/update', {
        supplierId: bare.id,
        version: bare.version,
        name: bare.name,
        bankName: 'UBA',
        accountName: 'No Bank Yet Ltd',
        whtCategory: 'supply_of_goods',
        payeeType: 'company',
      })
      expect(refused.status).toBe(400)
      expect(refused.data.message).toBe('Enter the 10-digit account number.')
    })
  })

  describe('the suppliers import', () => {
    const csv = (rows: string[][]) =>
      Buffer.from(
        [
          'Name,WHT category,TIN,Open bill: invoice number,Bill date,Due date,Amount still to pay',
          ...rows.map((r) => r.join(',')),
        ].join('\n'),
      ).toString('base64')

    it('brings suppliers with open bills as opening balances, and undo takes them back', async () => {
      const job = await t.rpc<DataImportJob & Coded>(k.owner.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'suppliers',
        fileName: 'suppliers.csv',
        content: csv([
          ['Lekki Linen Ltd', 'Supply of goods', '', 'LL-77', '01/11/2026', '01/12/2026', '250000'],
          ['Bariga Fresh Fish Ltd', 'Supply of goods', '', 'INV-1999', '05/11/2026', '', '120000'],
          ['Bariga Fresh Fish Ltd', 'Supply of goods', '', 'INV-2041', '05/11/2026', '', '1000'],
        ]),
      })
      expect(job.status).toBe(200)
      expect(job.data.counts.problems).toBe(1)
      const applied = await t.rpc<DataImportJob & Coded>(k.owner.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: true,
      })
      expect(applied.data.status).toBe('applied')
      const opening = await t.db.select().from(bills).where(eq(bills.importJobId, job.data.id))
      expect(opening).toHaveLength(2)
      expect(opening.every((b) => b.status === 'approved' && b.opening)).toBe(true)
      // No opening trial balance yet: the bills are its accounts payable, posted with it
      // (apps/api/src/imports/data/opening-controls.test.ts covers both orders).
      expect(opening.every((b) => b.journalId === null)).toBe(true)
      const undone = await t.rpc<DataImportJob & Coded>(k.owner.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        reason: 'Wrong file',
      })
      expect(undone.data.status).toBe('undone')
      const after = await t.db.select().from(bills).where(eq(bills.importJobId, job.data.id))
      expect(after.every((b) => b.status === 'void' && b.voidJournalId === null)).toBe(true)
      const lekkiNow = await t.rpc<{ items: Supplier[] }>(k.finance.cookie, 'suppliers/list', {
        segment: 'archived',
        q: 'Lekki',
      })
      expect(lekkiNow.data.items).toHaveLength(1)
    })
  })

  describe('races, replays, isolation and the ledger (review)', () => {
    const viExpense = (who: typeof k.gm, amount: string, key = newId()) =>
      t.rpc<PettyCashView & Coded>(who.cookie, 'pettyCash/expense', {
        propertyId: k.vi.id,
        date: '2026-11-25',
        amount,
        accountId: k.accounts.byNumber('6310').id,
        department: 'maintenance',
        note: 'Race for the tin',
        idempotencyKey: key,
      })
    const balanceAt = async (propertyId: string) =>
      (await t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/get', { propertyId })).data.pettyCash
        ?.balance
    const approvedBill = async (invoice: string, amount: string, propertyId = k.vi.id) => {
      const made = await enterBill(t, k.owner, {
        ...billInput(k, bariga.id, invoice, [{ account: '5110', amount }]),
        propertyId,
      })
      return (await approveBill(t, k.finance, made)).data
    }
    const reverseByHand = (journalId: string | null | undefined) =>
      t.rpc<Coded>(k.finance.cookie, 'ledger/reverseJournal', {
        id: journalId,
        date: '2026-11-25',
        reason: 'Trying',
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })

    it('two expenses at once never take the tin below zero', async () => {
      const before = (await balanceAt(k.vi.id)) ?? '0.00'
      const share = toAmount(dec(before).times('0.75'))
      const results = await Promise.all([viExpense(k.gm, share), viExpense(k.finance, share)])
      expect(results.map((r) => r.status).sort()).toEqual([200, 400])
      expect(results.find((r) => r.status === 400)?.data.data?.code).toBe('PETTY_CASH_SHORT')
      expect(await balanceAt(k.vi.id)).toBe(toAmount(dec(before).minus(share)))
      const top = await t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/topUp', {
        propertyId: k.vi.id,
        bankAccountId: k.bankId,
        amount: '100000',
        date: '2026-11-25',
        reference: 'ZEN/TRF/0200',
        idempotencyKey: newId(),
      })
      expect(top.status).toBe(200)
    })

    it('two payments at once never pay a bill twice', async () => {
      const bill = await approvedBill('INV-RACE', '100000')
      const results = await Promise.all([
        pay(k.finance, bill.id, { amount: '100000' }),
        pay(k.owner, bill.id, { amount: '100000' }),
      ])
      // The second waits for the bill, then finds it paid.
      const refused = results.filter((r) => r.status !== 200)
      expect(refused).toHaveLength(1)
      expect(['BILL_NOT_OPEN', 'PAYMENT_TOO_LARGE']).toContain(refused[0]?.data.data?.code)
      expect(await auditFor(t, k.orgId, 'bill.payment_recorded', bill.id)).toHaveLength(1)
    })

    it('replays a payment and its reversal by key, once each, with their audit events', async () => {
      const bill = await approvedBill('INV-REPLAY', '50000')
      const key = newId()
      const first = await pay(k.finance, bill.id, { amount: '50000', idempotencyKey: key })
      const again = await pay(k.finance, bill.id, { amount: '50000', idempotencyKey: key })
      expect([first.status, again.status]).toEqual([200, 200])
      expect(again.data.payments).toHaveLength(1)
      const [recorded] = await auditFor(t, k.orgId, 'bill.payment_recorded', bill.id)
      expect(recorded?.after).toMatchObject({ gross: '50000.00', wht: '1000.00', net: '49000.00' })
      const paymentId = first.data.payments[0]?.id
      const undoKey = newId()
      const reverse = () =>
        t.rpc<BillDetail & Coded>(k.finance.cookie, 'bills/reversePayment', {
          paymentId,
          reason: 'Paid twice at the bank',
          idempotencyKey: undoKey,
        })
      expect((await reverse()).status).toBe(200)
      const replay = await reverse()
      expect(replay.status).toBe(200)
      expect(replay.data.status).toBe('approved')
      const reversed = await auditFor(t, k.orgId, 'bill.payment_reversed', bill.id)
      expect(reversed).toHaveLength(1)
      expect(reversed[0]?.reason).toBe('Paid twice at the bank')
    })

    it('replays an expense, a top up and a count by key, once each, with their audit events', async () => {
      const before = (await balanceAt(k.vi.id)) ?? '0.00'
      const expenses = (await auditFor(t, k.orgId, 'petty_cash.expense')).length
      const tops = (await auditFor(t, k.orgId, 'petty_cash.topped_up')).length
      const counts = (await auditFor(t, k.orgId, 'petty_cash.counted')).length
      const spendKey = newId()
      expect((await viExpense(k.gm, '1000', spendKey)).status).toBe(200)
      expect((await viExpense(k.gm, '1000', spendKey)).status).toBe(200)
      const topKey = newId()
      const topUp = () =>
        t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/topUp', {
          propertyId: k.vi.id,
          bankAccountId: k.bankId,
          amount: '2000',
          date: '2026-11-25',
          reference: 'ZEN/TRF/0300',
          idempotencyKey: topKey,
        })
      expect((await topUp()).status).toBe(200)
      expect((await topUp()).status).toBe(200)
      expect(await balanceAt(k.vi.id)).toBe(toAmount(dec(before).plus(1000)))
      const countKey = newId()
      const count = () =>
        t.rpc<CountResult>(k.gm.cookie, 'pettyCash/count', {
          propertyId: k.vi.id,
          counted: toAmount(dec(before).plus(1000)),
          idempotencyKey: countKey,
        })
      // Sent twice at once: one count, the same answer both times.
      const [a, b] = await Promise.all([count(), count()])
      expect(a.data).toEqual(b.data)
      expect(a.data.difference).toBe('0.00')
      expect(await auditFor(t, k.orgId, 'petty_cash.expense')).toHaveLength(expenses + 1)
      expect(await auditFor(t, k.orgId, 'petty_cash.topped_up')).toHaveLength(tops + 1)
      expect(await auditFor(t, k.orgId, 'petty_cash.counted')).toHaveLength(counts + 1)
      const [setUp] = await auditFor(t, k.orgId, 'petty_cash.set_up')
      expect(setUp?.after).toMatchObject({ float: '100000.00' })
    })

    it('answers another group with not found for payments, petty cash and receipts', async () => {
      await switchFeature(t.db, k.otherOrgId, {
        feature: 'finance',
        to: 'on',
        reason: 'Isolation test',
      })
      const bill = await approvedBill('INV-ISO', '10000')
      const paid = await pay(k.finance, bill.id, { amount: '10000' })
      const theirPay = await pay(k.other, bill.id, { amount: '10000' })
      expect(theirPay.status).toBe(404)
      const theirReverse = await t.rpc<Coded>(k.other.cookie, 'bills/reversePayment', {
        paymentId: paid.data.payments[0]?.id,
        reason: 'Not ours',
        idempotencyKey: newId(),
      })
      expect(theirReverse.status).toBe(404)
      const theirTin = await t.rpc<Coded>(k.other.cookie, 'pettyCash/get', { propertyId: k.vi.id })
      expect(theirTin.status).toBe(404)
      const entries = await t.rpc<{ items: { id: string }[] }>(k.gm.cookie, 'pettyCash/entries', {
        propertyId: k.vi.id,
      })
      const theirReceipt = await t.rpc<Coded>(k.other.cookie, 'pettyCash/receipt', {
        entryId: entries.data.items[0]?.id,
      })
      expect(theirReceipt.status).toBe(404)
    })

    it('keeps Ikeja payments, petty cash and receipts from a Victoria Island member', async () => {
      const set = await t.rpc<PettyCashView>(k.finance.cookie, 'pettyCash/setUp', {
        propertyId: k.ikeja.id,
        accountId: k.accounts.byNumber('1020').id,
        float: '50000',
      })
      expect(set.status).toBe(200)
      await t.rpc(k.finance.cookie, 'pettyCash/topUp', {
        propertyId: k.ikeja.id,
        bankAccountId: k.bankId,
        amount: '50000',
        date: '2026-11-25',
        reference: 'ZEN/TRF/0400',
        idempotencyKey: newId(),
      })
      await t.rpc(k.finance.cookie, 'pettyCash/expense', {
        propertyId: k.ikeja.id,
        date: '2026-11-25',
        amount: '500',
        accountId: k.accounts.byNumber('6310').id,
        note: 'Ikeja bulbs',
        idempotencyKey: newId(),
      })
      const ikejaEntries = await t.rpc<{ items: { id: string }[] }>(
        k.finance.cookie,
        'pettyCash/entries',
        { propertyId: k.ikeja.id },
      )
      const bill = await approvedBill('INV-IKJ', '20000', k.ikeja.id)
      const paid = await pay(k.finance, bill.id, { amount: '10000' })
      const notHers = [
        await pay(k.viFinance, bill.id, { amount: '10000' }),
        await t.rpc<Coded>(k.viFinance.cookie, 'bills/reversePayment', {
          paymentId: paid.data.payments[0]?.id,
          reason: 'Not mine',
          idempotencyKey: newId(),
        }),
        await t.rpc<Coded>(k.viFinance.cookie, 'pettyCash/get', { propertyId: k.ikeja.id }),
        await t.rpc<Coded>(k.viFinance.cookie, 'pettyCash/expense', {
          propertyId: k.ikeja.id,
          date: '2026-11-25',
          amount: '100',
          accountId: k.accounts.byNumber('6310').id,
          note: 'Not my tin',
          idempotencyKey: newId(),
        }),
        await t.rpc<Coded>(k.viFinance.cookie, 'pettyCash/receipt', {
          entryId: ikejaEntries.data.items[0]?.id,
        }),
      ]
      expect(notHers.map((r) => r.status)).toEqual([404, 404, 404, 404, 404])
    })

    it('refuses the yes when the approver limit was lowered after the request', async () => {
      const bill = await enterBill(
        t,
        k.gm,
        billInput(k, diesel.id, 'MDS-LIMIT', [{ account: '6430', amount: '850000' }]),
      )
      const asked = await t.rpc<BillDetail>(k.gm.cookie, 'bills/submit', {
        billId: bill.id,
        approverMemberId: k.finance.memberId,
        idempotencyKey: newId(),
      })
      const lower = (limit: string) =>
        t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'finance',
          permission: 'bill.approve',
          allowed: true,
          limit,
          reason: 'Tighter this week',
        })
      await lower('500000')
      const yes = await t.rpc<Coded>(k.finance.cookie, 'approvals/approve', {
        id: asked.data.approval?.id,
        pin: PINS.kunle,
      })
      await lower('5000000')
      expect(yes.status).not.toBe(200)
      const still = await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: bill.id })
      expect(still.data.status).not.toBe('approved')
      expect(still.data.journalNumber).toBeNull()
    })

    it('the ledger refuses reversing payment and petty cash journals by hand', async () => {
      const bill = await approvedBill('INV-HAND', '10000')
      await pay(k.finance, bill.id, { amount: '10000' })
      const [payment] = await t.db
        .select()
        .from(ledgerJournals)
        .where(
          and(
            eq(ledgerJournals.organizationId, k.orgId),
            eq(ledgerJournals.source, 'bill_payment'),
            eq(ledgerJournals.status, 'posted'),
          ),
        )
      const [petty] = await t.db
        .select()
        .from(ledgerJournals)
        .where(
          and(
            eq(ledgerJournals.organizationId, k.orgId),
            eq(ledgerJournals.source, 'petty_cash'),
            eq(ledgerJournals.status, 'posted'),
          ),
        )
      for (const journal of [payment, petty]) {
        expect((await reverseByHand(journal?.id)).data.data?.code).toBe('JOURNAL_NOT_POSTED')
      }
    })

    it('keeps payables control accounts out of manual journals', async () => {
      for (const account of ['2010', '1250', '2110']) {
        const made = await draft(t, k.finance, k.hospitality.id, '2026-11-25', 'Fix payables', [
          { account, debit: '1000' },
          { account: '6110', credit: '1000' },
        ])
        expect(made.status).toBe(409)
        expect(made.data.data?.code).toBe('ACCOUNT_CONTROLLED')
      }
    })

    it('refuses open bills in the suppliers import from someone with a bill limit', async () => {
      const job = await t.rpc<DataImportJob & Coded>(k.finance.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'suppliers',
        fileName: 'suppliers.csv',
        content: Buffer.from(
          [
            'Name,WHT category,Open bill: invoice number,Bill date,Amount still to pay',
            'Ikoyi Ice Ltd,Supply of goods,II-1,01/11/2026,5000',
            'Yaba Gas Ltd,Supply of goods,,,',
          ].join('\n'),
        ).toString('base64'),
      })
      expect(job.status).toBe(200)
      expect(job.data.counts.problems).toBe(1)
    })
  })

  describe('who approves a bill, and twin numbers (stage-6 test fixes)', () => {
    // D42 (stage-6 test fixes): nobody approves a bill they entered, within their limit or not;
    // the owner approves their own, marked self-approved and listed on the owner's report.
    it('never lets the enterer approve their own bill within their limit: someone else is asked', async () => {
      const bill = await enterBill(
        t,
        k.finance,
        billInput(k, bariga.id, 'INV-2090', [{ account: '5110', amount: '2000' }]),
      )
      expect(bill.enteredByMe).toBe(true)
      expect(bill.can).toMatchObject({ approve: false, submit: true })
      const direct = await approveBill(t, k.finance, bill)
      expect(direct.status).toBe(403)
      expect(direct.data.data?.code).toBe('OWN_BILL_NEEDS_ANOTHER')
      expect(direct.data.message).toBe(
        'You raised this bill, so someone else approves it. Submit it for approval.',
      )
      const asked = await t.rpc<BillDetail & Coded>(k.finance.cookie, 'bills/submit', {
        billId: bill.id,
        approverMemberId: k.gm.memberId,
        idempotencyKey: newId(),
      })
      expect(asked.status).toBe(200)
      expect(asked.data.status).toBe('pending_approval')
      // Another member with the limit approves it directly.
      const other = await enterBill(
        t,
        k.gm,
        billInput(k, bariga.id, 'INV-2091', [{ account: '5110', amount: '2000' }]),
      )
      const theirs = await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: other.id })
      expect(theirs.data).toMatchObject({ enteredByMe: false, can: { approve: true } })
      expect((await approveBill(t, k.finance, theirs.data)).status).toBe(200)
    })

    it('approves the owner’s own bill at once, self-approved and on the owner’s report', async () => {
      const bill = await enterBill(
        t,
        k.owner,
        billInput(k, bariga.id, 'INV-2092', [{ account: '5110', amount: '3000' }]),
      )
      expect(bill.can).toMatchObject({ approve: true })
      const done = await approveBill(t, k.owner, bill)
      expect(done.status).toBe(200)
      expect(done.data.status).toBe('approved')
      const [approved] = await auditFor(t, k.orgId, 'bill.approved', bill.id)
      expect(approved?.after).toMatchObject({ selfApproved: true })
      const [listed] = await auditFor(t, k.orgId, 'approval.self_approved', bill.id)
      expect(listed?.after).toMatchObject({ kind: 'bill', exception: 'owner_self_approved' })
    })

    // D43: the same supplier and invoice number, whatever the capitals and spaces.
    it('finds a bill number already used, ignoring capitals and spaces, and refuses it', async () => {
      const check = (supplierInvoiceNumber: string, supplierId = bariga.id) =>
        t.rpc<{ taken: { supplierInvoiceNumber: string } | null } & Coded>(
          k.gm.cookie,
          'bills/numberTaken',
          { supplierId, supplierInvoiceNumber },
        )
      expect((await check(' inv-2041 ')).data.taken).toMatchObject({
        supplierInvoiceNumber: 'INV-2041',
      })
      expect((await check('INV-9999')).data.taken).toBeNull()
      expect((await check('INV-2041', diesel.id)).data.taken).toBeNull()
      const twin = await t.rpc<Coded>(
        k.gm.cookie,
        'bills/create',
        billInput(k, bariga.id, 'inv - 2041', [{ account: '5110', amount: '7000' }]),
      )
      expect(twin.status).toBe(409)
      // Another group never learns this group's numbers.
      const outsider = await t.rpc<Coded>(k.other.cookie, 'bills/numberTaken', {
        supplierId: bariga.id,
        supplierInvoiceNumber: 'INV-2041',
      })
      expect(outsider.status).toBe(404)
    })

    it('the database refuses a twin number that differs only in spaces and capitals', async () => {
      const [row] = await t.db
        .select()
        .from(bills)
        .where(eq(bills.supplierInvoiceNumber, 'INV-2041'))
      if (!row) throw new Error('no INV-2041')
      await expect(
        t.db.insert(bills).values({ ...row, id: newId(), supplierInvoiceNumber: 'inv- 2041' }),
      ).rejects.toThrow()
    })
  })

  it('every payables journal balances', async () => {
    const posted = await t.db
      .select()
      .from(ledgerJournals)
      .where(eq(ledgerJournals.entityId, k.hospitality.id))
    for (const journal of posted.filter((j) => j.status === 'posted')) {
      expect(journal.totalDebit).toBe(journal.totalCredit)
    }
    expect(posted.some((j) => j.source === 'petty_cash')).toBe(true)
  })
})
