// A channel's prices on Vento's nights: all-in as sold, the net backed out on a plan priced before
// taxes, so the tax lines add back up to what the guest was told (to the kobo, with rounding).
import { newId, nightTaxes, type TaxRuleInForce } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { atChannelPrices } from './channel-prices.ts'

const rule = (kind: TaxRuleInForce['kind'], ratePercent: string): TaxRuleInForce => ({
  taxId: newId(),
  rateId: newId(),
  kind,
  name: kind,
  ratePercent,
  categories: ['accommodation', 'food'],
  base: 'net',
})
// Illustrative rates (README): service charge 10%, VAT 7.5%, consumption tax 5%, each on the net.
const RULES = [rule('service_charge', '10'), rule('vat', '7.5'), rule('state_tax', '5')]
const DATE = '2026-12-12'
const night = (soldPrice: string, mealAllocation = '0.00') => ({
  date: DATE,
  planPrice: soldPrice,
  soldPrice,
  extraAdult: '15000.00',
  mealAllocation,
})
const rules = new Map([[DATE, RULES]])

describe('channel prices', () => {
  it('keeps the channel’s all-in price on a plan that includes taxes', () => {
    const nights = [night('150000.00')]
    const taxes = nights.map((n) => nightTaxes(n, RULES, true))
    const out = atChannelPrices(nights, taxes, new Map([[DATE, '180000.00']]), rules, true)
    expect(out.nights[0]).toMatchObject({ soldPrice: '180000.00', extraAdult: '0.00' })
    expect(out.taxes[0]?.gross).toBe('180000.00')
  })

  it('backs the net out on a plan priced before taxes, so the lines add back to the channel’s price', () => {
    const nights = [night('150000.00', '20000.00')]
    const taxes = nights.map((n) => nightTaxes(n, RULES, false))
    const out = atChannelPrices(nights, taxes, new Map([[DATE, '180000.00']]), rules, false)
    const sold = out.nights[0]
    expect(Number(sold?.soldPrice)).toBeLessThan(180000)
    // The plan price never below the price sold; the meal allocation never above it.
    expect(sold?.planPrice).toBe('150000.00')
    expect(sold?.mealAllocation).toBe('20000.00')
    expect(Math.abs(Number(out.taxes[0]?.gross) - 180000)).toBeLessThanOrEqual(0.05)
  })

  it('refuses a night the channel gave no price for', () => {
    const nights = [night('150000.00')]
    const taxes = nights.map((n) => nightTaxes(n, RULES, true))
    expect(() => atChannelPrices(nights, taxes, new Map(), rules, true)).toThrow(/no channel price/)
  })
})
