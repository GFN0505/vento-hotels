// Ask Vento's profit_and_loss against the test database: journals posted at Victoria Island and
// Ikeja GRA (and one with no hotel). The tool is closed with the finance switch off and to the front
// desk; a GM limited to Victoria Island never reads Ikeja; its totals are the Finance overview's for
// the same dates; dates with nothing posted say so.
import { type FinanceOverview, formatMoney } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hotelsInView } from '../../analytics/view.ts'
import { switchFeature } from '../../features/switches.ts'
import { financeOverview } from '../../finance-overview/overview.ts'
import { post } from '../../ledger/testing.ts'
import { type KoraPayables, koraPayables } from '../../payables/testing.ts'
import { type Access, loadAccess } from '../../tenancy/access.ts'
import { createTestApp } from '../../test/harness.ts'
import { type ToolState, toolHandler } from '../tools.ts'
import { yearBefore } from './profit.ts'

const url = process.env.TEST_DATABASE_URL

type Figures = { sales: string; costs: string; profit: string }
type Output = {
  total: Figures & { lastYear: Figures | null }
  notComplete: string[]
  byHotel: (Figures & { hotel: string })[]
}

describe('a year before', () => {
  it('keeps the day, and moves 29 February to the 28th', () => {
    expect(yearBefore('2026-11-30')).toBe('2025-11-30')
    expect(yearBefore('2028-02-29')).toBe('2027-02-28')
  })
})

describe.skipIf(!url)('Ask Vento profit and loss', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraPayables
  let owner: Access
  const signIn = async (id: string, name: string) => {
    const access = await loadAccess(t.db, k.orgId, { id, name })
    if (!access) throw new Error('no access')
    return access
  }
  const run = async (access: Access, input: Record<string, unknown>) => {
    const { live, notLive } = await hotelsInView(t.db, access, null)
    const visible = [...live, ...notLive]
    const state: ToolState = { used: [], links: [] }
    const ctx = { db: t.db, access, visible, inView: null, today: '2026-11-25' }
    const result = await toolHandler(ctx, state)('profit_and_loss', input)
    return { ...result, links: state.links }
  }
  const november = { hotel: 'All hotels', period: 'dates', from: '2026-11-01', to: '2026-11-30' }

  beforeAll(async () => {
    k = await koraPayables(t)
    for (const feature of ['analytics', 'ask_vento', 'finance']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const hosp = k.hospitality.id
    await post(t, k, hosp, '2026-11-10', 'Rooms VI', [
      { account: '1110', debit: '500000' },
      { account: '4010', credit: '500000', propertyId: k.vi.id },
    ])
    await post(t, k, hosp, '2026-11-12', 'Food Ikeja', [
      { account: '5110', debit: '200000', propertyId: k.ikeja.id },
      { account: '1110', credit: '200000' },
    ])
    await post(t, k, hosp, '2026-11-15', 'Head office food', [
      { account: '5110', debit: '50000' },
      { account: '1110', credit: '50000' },
    ])
    await post(t, k, hosp, '2025-11-10', 'Rooms VI last year', [
      { account: '1110', debit: '300000' },
      { account: '4010', credit: '300000', propertyId: k.vi.id },
    ])
    owner = await signIn(k.owner.userId, 'Adaeze Okafor')
  })

  it('gives sales, costs and profit by hotel and in total, with last year', async () => {
    const { output, links } = await run(owner, november)
    const o = output as Output
    expect(o.total).toMatchObject({
      sales: '₦500,000.00',
      costs: '₦250,000.00',
      profit: '₦250,000.00',
      lastYear: { sales: '₦300,000.00', profit: '₦300,000.00' },
    })
    expect(o.byHotel.map((h) => [h.hotel, h.profit])).toEqual([
      ['Kora Victoria Island', '₦500,000.00'],
      ['Kora Port Harcourt', '₦0.00'],
      ['Kora Ikeja GRA', '−₦200,000.00'],
    ])
    expect(links.map((l) => l.to)).toEqual(['/finance'])
  })

  it('matches the Finance overview for the same dates', async () => {
    const view: FinanceOverview = await financeOverview(t.db, owner, { propertyId: null })
    const pnl = view.profitAndLoss
    if (!pnl) throw new Error('no profit and loss')
    const { output } = await run(owner, {
      hotel: 'All hotels',
      period: 'dates',
      from: view.period.from,
      to: view.period.to,
    })
    const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
    expect((output as Output).total).toMatchObject({
      sales: naira(pnl.current.moneyIn),
      costs: naira(pnl.current.moneyOut),
      profit: naira(pnl.current.profit),
    })
  })

  it('says when nothing is posted, so a zero is not called the profit', async () => {
    const { output } = await run(owner, { ...november, from: '2026-09-01', to: '2026-09-30' })
    expect((output as Output).notComplete).toContain(
      'Nothing is posted to the books for these dates.',
    )
  })

  it('is closed with finance off and to the front desk', async () => {
    const off = await run(
      { ...owner, features: owner.features.filter((f) => f !== 'finance') },
      november,
    )
    expect(off.output).toEqual({ error: "You don't have finance in Vento." })
    const desk = await run(await signIn(k.frontDesk.userId, 'Chiamaka Eze'), november)
    expect(desk.isError).toBe(true)
    expect(JSON.stringify(desk.output)).not.toContain('₦')
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA', async () => {
    const gm = await signIn(k.gm.userId, 'Tunde Bello')
    const { output } = await run(gm, november)
    const o = output as Output
    expect(o.byHotel.map((h) => h.hotel)).toEqual(['Kora Victoria Island'])
    expect(o.total.profit).toBe('₦500,000.00')
    const ikeja = await run(gm, { ...november, hotel: 'Kora Ikeja GRA' })
    expect(ikeja.isError).toBe(true)
  })
})
