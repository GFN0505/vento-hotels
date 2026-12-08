// A channel's booking keeps the prices the channel sold it at (Stage 4 brick 5): the all-in price
// per night, as Vento pushed it (decision 0032). On a plan whose prices include taxes that is the
// night's sold price as it stands; on one that adds them, the price before taxes is taken back out
// in the proportion the plan's own price has to its all-in price, so night audit's tax lines add
// up to what the guest was told. The plan price stays the higher of the two (stay_nights' check),
// the meal allocation never above the price. Nothing here is a discount: the OTA sets its prices.
import {
  dec,
  type NightTaxes,
  nightTaxes,
  stayTotals,
  type TaxRuleInForce,
  toAmount,
} from '@vento/shared'

export type ChannelNight = {
  date: string
  planPrice: string
  soldPrice: string
  extraAdult: string
  mealAllocation: string
}

const max = (a: string, b: string) => (dec(a).greaterThan(b) ? a : b)
const min = (a: string, b: string) => (dec(a).lessThan(b) ? a : b)

// The nights at the channel's prices, with their tax lines and totals.
export function atChannelPrices<N extends ChannelNight>(
  nights: readonly N[],
  taxes: readonly NightTaxes[],
  gross: ReadonlyMap<string, string>,
  rules: ReadonlyMap<string, TaxRuleInForce[]>,
  pricesIncludeTaxes: boolean,
): { nights: N[]; taxes: NightTaxes[]; totals: ReturnType<typeof stayTotals> } {
  const out = nights.map((night, index) => {
    const sold = gross.get(night.date)
    if (!sold) throw new Error(`no channel price for ${night.date}`)
    const planGross = taxes[index]?.gross ?? night.soldPrice
    const net =
      pricesIncludeTaxes || dec(planGross).lessThanOrEqualTo(0)
        ? toAmount(dec(sold))
        : // The plan's whole charge before taxes (extra adults too) to its all-in price.
          toAmount(
            dec(sold).times(dec(night.soldPrice).plus(night.extraAdult)).dividedBy(planGross),
          )
    return {
      ...night,
      soldPrice: net,
      planPrice: max(night.planPrice, net),
      mealAllocation: min(night.mealAllocation, net),
      // The channel's price is for the party as booked: nothing more per adult.
      extraAdult: '0.00',
    }
  })
  const lines = out.map((night) =>
    nightTaxes(night, rules.get(night.date) ?? [], pricesIncludeTaxes),
  )
  return { nights: out, taxes: lines, totals: stayTotals(lines) }
}
