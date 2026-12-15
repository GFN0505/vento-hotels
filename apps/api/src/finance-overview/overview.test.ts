// finance.overview (docs/specs/stage-5-finance-home.md): the figures for one hotel and for All
// hotels, last month to the same day, the month before the first close, who sees which section,
// property scoping and organization isolation.
import { addDays, type FinanceOverview, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addAccount } from '../city-ledger/testing.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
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
    // An opening balance of Kora Hospitality Ltd, due 1 Oct: owed at both its hotels, overdue.
    const acme = await addAccount(t, k.orgId, { paymentTermsDays: 30 })
    await t.db.insert(cityLedgerInvoices).values({
      organizationId: k.orgId,
      entityId: hosp,
      propertyId: null,
      accountId: acme.id,
      kind: 'opening',
      numberText: 'VI/2609/0001',
      legacyNumber: 'VI/2609/0001',
      issueDate: '2026-09-01',
      dueDate: '2026-10-01',
      termsDays: 30,
      amount: '450000.00',
      byMemberId: k.owner.memberId,
      byName: 'Adaeze Okafor',
      businessDate: '2026-09-01',
    })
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
      current: { moneyIn: '500000.00', moneyOut: '0.00', profit: '500000.00' },
      previous: { moneyIn: '300000.00', moneyOut: '0.00', profit: '300000.00' },
      posted: true,
    })
    expect(vi.data.hotels.map((h) => h.id)).toEqual([k.vi.id])
    expect(vi.data.companies).toEqual([
      { id: k.hospitality.id, name: 'Kora Hospitality Ltd', wholeCompany: true },
    ])
    expect(vi.data.cash?.bank).toEqual({
      companies: [
        { entityId: k.hospitality.id, name: 'Kora Hospitality Ltd', balance: '550999.00' },
      ],
      total: '550999.00',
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
      current: { moneyIn: '570000.00', moneyOut: '250000.00', profit: '320000.00' },
      previous: { moneyIn: '340000.00', moneyOut: '0.00', profit: '340000.00' },
    })
    // Kora PH Ltd has no bank account mapped.
    expect(all.data.cash?.bank?.total).toBe('550999.00')
    expect(all.data.weOwe).toMatchObject({ total: '40000.00', overdue: '10000.00' })
  })

  it('shows last month in full for a hotel that has not closed a day this month', async () => {
    const ph = await overview(k.owner, k.ph.id)
    expect(ph.data.period).toMatchObject({ month: '2026-10', to: '2026-10-31', wholeMonth: true })
    expect(ph.data.profitAndLoss?.current.moneyIn).toBe('40000.00')
    expect(ph.data.profitAndLoss?.previous.moneyIn).toBe('0.00')
    expect(ph.data.owedToUs?.total).toBe('0.00')
  })

  it('keeps a GM to their hotel: no lines without a hotel, no bank balance', async () => {
    const all = await overview(k.gm, null)
    expect(all.status).toBe(200)
    expect(all.data.hotels.map((h) => h.id)).toEqual([k.vi.id])
    expect(all.data.companies[0]?.wholeCompany).toBe(false)
    expect(all.data.profitAndLoss?.current).toEqual({
      moneyIn: '500000.00',
      moneyOut: '0.00',
      profit: '500000.00',
    })
    expect(all.data.cash).toEqual({ bank: null, pettyCash: { balance: '0.00', floats: 0 } })
    expect(all.data.weOwe?.total).toBe('35000.00')
    const ikeja = await overview(k.gm, k.ikeja.id)
    expect(ikeja.status).toBe(404)
  })

  it('shows a hotel-limited finance member no bank balance for a company they half see', async () => {
    const vi = await overview(k.viFinance, k.vi.id)
    expect(vi.data.cash?.bank).toEqual({
      companies: [{ entityId: k.hospitality.id, name: 'Kora Hospitality Ltd', balance: null }],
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
