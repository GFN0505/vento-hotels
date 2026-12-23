// finance.overview (docs/specs/stage-5-finance-home.md): the figures for one hotel and for All
// hotels, last month to the same day, the month before the first close, who sees which section,
// property scoping and organization isolation.
import { addDays, type FinanceOverview, newId } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addAccount } from '../city-ledger/testing.ts'
import { bankReconciliations } from '../db/schema/bank.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { ledgerJournalLines, ledgerJournals, ledgerMappings } from '../db/schema/ledger.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'
import { today } from '../finance/context.ts'
import { post } from '../ledger/testing.ts'
import {
  approveBill,
  billInput,
  type Coded,
  enterBill,
  koraPayables,
  supplier,
} from '../payables/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { periodOf } from './overview.ts'

const url = process.env.TEST_DATABASE_URL

describe('the overview period', () => {
  it('runs from the 1st to the last closed date, against the same days of last month', () => {
    expect(periodOf('2026-12-14', '2026-12-13')).toEqual({
      month: '2026-12',
      from: '2026-12-01',
      to: '2026-12-13',
      wholeMonth: false,
      previous: { month: '2026-11', from: '2026-11-01', to: '2026-11-13' },
    })
  })

  it('stops last month at its own last day', () => {
    expect(periodOf('2027-03-31', '2027-03-30').previous.to).toBe('2027-02-28')
  })

  it('shows last month in full before the month’s first close', () => {
    expect(periodOf('2026-12-01', '2026-11-30')).toMatchObject({
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-30',
      wholeMonth: true,
      previous: { month: '2026-10', from: '2026-10-01', to: '2026-10-31' },
    })
    expect(periodOf('2026-12-01', null).wholeMonth).toBe(true)
  })
})

describe.skipIf(!url)('finance overview', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: Awaited<ReturnType<typeof koraPayables>>

  const overview = (who: Person, propertyId: string | null) =>
    t.rpc<FinanceOverview & Coded>(who.cookie, 'finance/overview', { propertyId })

  async function closeDay(propertyId: string, entityId: string, date: string) {
    const [run] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId,
        businessDate: date,
        startedByMemberId: k.owner.memberId,
        startedByUserId: k.owner.userId,
        startedByName: 'Adaeze Okafor',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning({ id: nightAuditRuns.id })
    if (!run) throw new Error('no run')
    await t.db.insert(dayCloses).values({
      organizationId: k.orgId,
      propertyId,
      businessDate: date,
      entityId,
      entityName: 'Kora Hospitality Ltd',
      vatRegistered: true,
      runId: run.id,
      closedAt: new Date(),
      closedByMemberId: k.owner.memberId,
      closedByName: 'Adaeze Okafor',
      firstClose: false,
      figures: { schemaVersion: 1 },
    })
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    // Victoria Island closed 24 Nov; Port Harcourt hasn't closed a day yet.
    await closeDay(k.vi.id, k.hospitality.id, '2026-11-24')
    const hosp = k.hospitality.id
    const ph = k.phLtd.id
    await post(t, k, hosp, '2026-11-10', 'Rooms VI', [
      { account: '1110', debit: '500000' },
      { account: '4010', credit: '500000', propertyId: k.vi.id },
    ])
    await post(t, k, hosp, '2026-11-12', 'Food Ikeja', [
      { account: '5110', debit: '200000', propertyId: k.ikeja.id },
      { account: '1110', credit: '200000' },
    ])
    // No hotel: only in All hotels, for someone who sees the whole company.
    await post(t, k, hosp, '2026-11-15', 'Head office food', [
      { account: '5110', debit: '50000' },
      { account: '1110', credit: '50000' },
    ])
    await post(t, k, hosp, '2026-10-10', 'Rooms VI October', [
      { account: '1110', debit: '300000' },
      { account: '4010', credit: '300000', propertyId: k.vi.id },
    ])
    // After 24 Oct: not in last month to the same day, but in the bank.
    await post(t, k, hosp, '2026-10-28', 'Rooms VI late October', [
      { account: '1110', debit: '999' },
      { account: '4010', credit: '999', propertyId: k.vi.id },
    ])
    // Food sold at VI with no cost of food against it; wages only at Ikeja.
    await post(t, k, hosp, '2026-11-18', 'Restaurant VI', [
      { account: '1010', debit: '20000' },
      { account: '4110', credit: '20000', propertyId: k.vi.id },
    ])
    await post(t, k, hosp, '2026-11-20', 'Wages Ikeja', [
      { account: '6010', debit: '100000', propertyId: k.ikeja.id },
      { account: '1010', credit: '100000' },
    ])
    // Laundry income with no account yet, held in Suspense: not in Sales.
    await post(t, k, hosp, '2026-11-21', 'Laundry VI', [
      { account: '1010', debit: '84000' },
      { account: '2990', credit: '84000', propertyId: k.vi.id },
    ])
    // Paid on the business date, after the last close: in the bank now, not in this period's costs.
    await post(t, k, hosp, '2026-11-25', 'Diesel VI', [
      { account: '6430', debit: '30000', propertyId: k.vi.id },
      { account: '1110', credit: '30000' },
    ])
    await post(t, k, ph, '2026-11-05', 'Rooms PH', [
      { account: '1110', debit: '70000' },
      { account: '4010', credit: '70000', propertyId: k.ph.id },
    ])
    await post(t, k, ph, '2026-10-15', 'Rooms PH October', [
      { account: '1110', debit: '40000' },
      { account: '4010', credit: '40000', propertyId: k.ph.id },
    ])
    // Bills dated in September, outside both periods: what we owe, not this month's expenses.
    const fish = await supplier(t, k.finance, { name: 'Bariga Fresh Fish Ltd' })
    const now = today()
    for (const [invoice, amount, dueDate, propertyId] of [
      ['F-1', '10000', '2026-09-16', k.vi.id],
      ['F-2', '25000', addDays(now, 3), k.vi.id],
      ['F-3', '5000', '2027-06-30', k.ikeja.id],
    ] as const) {
      const bill = await enterBill(
        t,
        k.finance,
        billInput(k, fish.id, invoice, [{ account: '5110', amount }], {
          billDate: '2026-09-15',
          dueDate,
          propertyId,
        }),
      )
      const approved = await approveBill(t, k.owner, bill)
      if (approved.status !== 200) throw new Error(`approve failed: ${approved.data.message}`)
    }
    // Opening balances of Kora Hospitality Ltd, due 1 Oct, overdue: one owed at Victoria Island, and
    // one brought in before opening balances named a hotel (none: the company's, All hotels only).
    const acme = await addAccount(t, k.orgId, { paymentTermsDays: 30 })
    const opening = {
      organizationId: k.orgId,
      entityId: hosp,
      accountId: acme.id,
      kind: 'opening' as const,
      issueDate: '2026-09-01',
      dueDate: '2026-10-01',
      termsDays: 30,
      byMemberId: k.owner.memberId,
      byName: 'Adaeze Okafor',
      businessDate: '2026-09-01',
    }
    await t.db.insert(cityLedgerInvoices).values([
      {
        ...opening,
        propertyId: k.vi.id,
        numberText: 'VI/2609/0001',
        legacyNumber: 'VI/2609/0001',
        amount: '450000.00',
      },
      {
        ...opening,
        propertyId: null,
        numberText: 'KH/2609/0002',
        legacyNumber: 'KH/2609/0002',
        amount: '120000.00',
      },
    ])
  })

  it('adds up one hotel: its own lines, against the same days of last month', async () => {
    const vi = await overview(k.owner, k.vi.id)
    expect(vi.status).toBe(200)
    expect(vi.data.period).toEqual({
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-24',
      wholeMonth: false,
      previous: { month: '2026-10', from: '2026-10-01', to: '2026-10-24' },
    })
    expect(vi.data.profitAndLoss).toEqual({
      current: { moneyIn: '520000.00', moneyOut: '0.00', profit: '520000.00' },
      previous: { moneyIn: '300000.00', moneyOut: '0.00', profit: '300000.00' },
      posted: true,
      previousPosted: true,
      booksStart: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      suspense: { amount: '84000.00', entityId: k.hospitality.id },
      openingLeftOut: false,
      missing: { wages: true, costOfSales: true },
    })
    expect(vi.data.hotels.map((h) => h.id)).toEqual([k.vi.id])
    expect(vi.data.companies).toEqual([
      { id: k.hospitality.id, name: 'Kora Hospitality Ltd', wholeCompany: true },
    ])
    expect(vi.data.cash?.bank).toEqual({
      companies: [
        {
          entityId: k.hospitality.id,
          name: 'Kora Hospitality Ltd',
          balance: '520999.00',
          reconciledTo: null,
          asOf: '2026-11-25',
        },
      ],
      total: '520999.00',
    })
    expect(vi.data.cash?.pettyCash).toEqual({ balance: '0.00', floats: 0 })
    expect(vi.data.owedToUs).toEqual({ total: '450000.00', overdue: '450000.00' })
    expect(vi.data.weOwe).toMatchObject({
      total: '35000.00',
      dueThisWeek: '25000.00',
      overdue: '10000.00',
    })
  })

  it('adds up All hotels, with lines that have no hotel', async () => {
    const all = await overview(k.owner, null)
    expect(all.status).toBe(200)
    expect(all.data.hotels).toHaveLength(3)
    expect(all.data.profitAndLoss).toMatchObject({
      current: { moneyIn: '590000.00', moneyOut: '350000.00', profit: '240000.00' },
      previous: { moneyIn: '340000.00', moneyOut: '0.00', profit: '340000.00' },
      missing: { wages: false, costOfSales: false },
    })
    // Kora PH Ltd has no bank account mapped.
    expect(all.data.cash?.bank?.total).toBe('520999.00')
    expect(all.data.weOwe).toMatchObject({ total: '40000.00', overdue: '10000.00' })
  })

  it("adds each hotel's Owed to us up to All hotels, an opening balance with no hotel only there", async () => {
    const [all, vi, ikeja, ph] = await Promise.all(
      [null, k.vi.id, k.ikeja.id, k.ph.id].map((id) => overview(k.owner, id)),
    )
    expect(all?.data.owedToUs).toEqual({ total: '570000.00', overdue: '570000.00' })
    expect(vi?.data.owedToUs?.total).toBe('450000.00')
    expect(ikeja?.data.owedToUs?.total).toBe('0.00')
    expect(ph?.data.owedToUs?.total).toBe('0.00')
  })

  it('shows last month in full for a hotel that has not closed a day this month', async () => {
    const ph = await overview(k.owner, k.ph.id)
    expect(ph.data.period).toMatchObject({ month: '2026-10', to: '2026-10-31', wholeMonth: true })
    expect(ph.data.profitAndLoss?.current.moneyIn).toBe('40000.00')
    expect(ph.data.profitAndLoss?.previous.moneyIn).toBe('0.00')
    // September holds nothing: no comparison to make.
    expect(ph.data.profitAndLoss?.previousPosted).toBe(false)
    // D14: where the books start, which Finance says instead of "nothing" when it's after September.
    expect(ph.data.profitAndLoss?.booksStart).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(ph.data.owedToUs?.total).toBe('0.00')
  })

  it('agrees the bank tile with the trial balance, payments after the last close included', async () => {
    const vi = await overview(k.owner, k.vi.id)
    const tb = await t.db.execute<{ balance: string }>(sql`
      select sum(l.debit - l.credit)::text as balance from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
      join ledger_accounts a on a.id = l.account_id
      where l.entity_id = ${k.hospitality.id}::uuid and a.number = '1110'`)
    expect(vi.data.cash?.bank?.total).toBe(tb.rows[0]?.balance)
  })

  it('leaves opening balances out of sales and costs, and says the P&L has them', async () => {
    // A go-live trial balance carrying the year's room revenue to date, dated in this month.
    const [opening] = await t.db
      .insert(ledgerJournals)
      .values({
        organizationId: k.orgId,
        entityId: k.phLtd.id,
        date: '2026-11-03',
        source: 'opening',
        memo: 'Opening balances',
        totalDebit: '1000000.00',
        totalCredit: '1000000.00',
        draftedByName: 'Kunle Ade',
        idempotencyKey: newId(),
      })
      .returning({ id: ledgerJournals.id })
    const accountOf = async (number: string) =>
      (
        await t.db.execute<{ id: string }>(
          sql`select id from ledger_accounts where entity_id = ${k.phLtd.id}::uuid and number = ${number}`,
        )
      ).rows[0]?.id as string
    const line = async (lineNo: number, number: string, debit: string, credit: string) => ({
      organizationId: k.orgId,
      entityId: k.phLtd.id,
      journalId: opening?.id as string,
      lineNo,
      accountId: await accountOf(number),
      debit,
      credit,
    })
    await t.db
      .insert(ledgerJournalLines)
      .values([
        await line(1, '3030', '1000000.00', '0.00'),
        await line(2, '4010', '0.00', '1000000.00'),
      ])
    await t.db
      .update(ledgerJournals)
      .set({ status: 'posted', number: 'JE-KPH-OPEN-TEST', postedAt: new Date(), version: 2 })
      .where(eq(ledgerJournals.id, opening?.id as string))
    const all = await overview(k.owner, null)
    expect(all.data.profitAndLoss).toMatchObject({
      current: { moneyIn: '590000.00' },
      openingLeftOut: true,
    })
    // Its lines have no hotel: not in a hotel's figures, nor in its P&L.
    const vi = await overview(k.owner, k.vi.id)
    expect(vi.data.profitAndLoss?.openingLeftOut).toBe(false)
  })

  it('says how far the bank statements are matched', async () => {
    await t.db.insert(bankReconciliations).values({
      organizationId: k.orgId,
      entityId: k.hospitality.id,
      bankAccountId: k.bankId,
      month: '2026-10',
      ledgerAccountId: k.accounts.byNumber('1110').id,
      closingBalance: '300999.00',
      ledgerBalance: '300999.00',
      figures: {},
      signedByMemberId: k.finance.memberId,
      signedByName: 'Kunle Ade',
      idempotencyKey: newId(),
    })
    const vi = await overview(k.owner, k.vi.id)
    expect(vi.data.cash?.bank?.companies[0]?.reconciledTo).toBe('2026-10-31')
  })

  it('counts an archived account the balance still holds money in as not matched', async () => {
    const [old] = await t.db
      .insert(bankAccounts)
      .values({
        organizationId: k.orgId,
        entityId: k.hospitality.id,
        bankName: 'GTBank',
        accountNumber: '0098765432',
        accountName: 'Kora Hospitality Ltd',
        archivedAt: new Date(),
      })
      .returning({ id: bankAccounts.id })
    await t.db.insert(ledgerMappings).values({
      organizationId: k.orgId,
      entityId: k.hospitality.id,
      kind: 'bank_account',
      key: old?.id as string,
      accountId: k.accounts.byNumber('1110').id,
    })
    const vi = await overview(k.owner, k.vi.id)
    // Its ledger account (1110) holds ₦520,999 and it has never been signed off.
    expect(vi.data.cash?.bank?.companies[0]).toMatchObject({
      balance: '520999.00',
      reconciledTo: null,
    })
  })

  it('keeps a GM to their hotel: no lines without a hotel, no bank balance', async () => {
    const all = await overview(k.gm, null)
    expect(all.status).toBe(200)
    expect(all.data.hotels.map((h) => h.id)).toEqual([k.vi.id])
    expect(all.data.companies[0]?.wholeCompany).toBe(false)
    expect(all.data.profitAndLoss?.current).toEqual({
      moneyIn: '520000.00',
      moneyOut: '0.00',
      profit: '520000.00',
    })
    expect(all.data.cash).toEqual({ bank: null, pettyCash: { balance: '0.00', floats: 0 } })
    expect(all.data.weOwe?.total).toBe('35000.00')
    const ikeja = await overview(k.gm, k.ikeja.id)
    expect(ikeja.status).toBe(404)
  })

  it('shows a hotel-limited finance member no bank balance for a company they half see', async () => {
    const vi = await overview(k.viFinance, k.vi.id)
    expect(vi.data.cash?.bank).toEqual({
      companies: [
        {
          entityId: k.hospitality.id,
          name: 'Kora Hospitality Ltd',
          balance: null,
          reconciledTo: null,
          asOf: null,
        },
      ],
      total: '0.00',
    })
  })

  it('refuses people without the ledger or the P&L', async () => {
    expect((await overview(k.storekeeper, k.vi.id)).status).toBe(403)
    expect((await overview(k.frontDesk, null)).status).toBe(403)
  })

  it("answers not found for another group's hotel, and FEATURE_OFF where finance is off", async () => {
    expect((await overview(k.owner, k.otherHotel.id)).status).toBe(404)
    const off = await overview(k.other, null)
    expect(off.status).toBe(403)
    expect(off.data.data?.code).toBe('FEATURE_OFF')
  })

  it('drops a section its reader lost', async () => {
    const set = await t.rpc(k.owner.cookie, 'permissions/set', {
      role: 'general_manager',
      permission: 'petty_cash.spend',
      allowed: false,
      limit: null,
      reason: 'Finance keeps petty cash',
    })
    expect(set.status).toBe(200)
    const vi = await overview(k.gm, k.vi.id)
    expect(vi.data.cash).toBeNull()
    expect(vi.data.profitAndLoss).not.toBeNull()
  })

  // Last: it archives Ikeja. Its open bill (F-3) still shows on the Bills page, so it still counts.
  it('counts a bill at an archived hotel, as the Bills page lists it', async () => {
    await t.db
      .update(properties)
      .set({ archivedAt: new Date() })
      .where(eq(properties.id, k.ikeja.id))
    const all = await overview(k.owner, null)
    expect(all.status).toBe(200)
    expect(all.data.hotels.map((h) => h.id)).not.toContain(k.ikeja.id)
    expect(all.data.weOwe).toMatchObject({ total: '40000.00', overdue: '10000.00' })
    const list = await t.rpc<{ items: unknown[] }>(k.owner.cookie, 'bills/list', {
      view: 'to_pay',
      page: 1,
      pageSize: 50,
    })
    expect(list.data.items).toHaveLength(3)
  })
})
