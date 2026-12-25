// The member's discount limit as the discount panel shows it (tester's P2-5).
import { formatPercent } from '@vento/shared'

export type DiscountLimits = { canDiscount: boolean; discountLimit: string | null }

// P2-5: an uncapped member (the owner) has no limit to show, and none to go over.
export function limitWords(limits: DiscountLimits): string {
  if (!limits.canDiscount) return "You can't give discounts. A manager can approve one."
  if (limits.discountLimit === null) return 'No limit on your discounts.'
  return `Your limit: ${formatPercent(limits.discountLimit)}%`
}

// The limits from the availability answer. A null limit is "no limit", never 0% (P2-5).
export function limitsOf(
  data: { canDiscount: boolean; discountLimit: string | null } | undefined,
): DiscountLimits {
  if (!data) return { canDiscount: false, discountLimit: '0' }
  return { canDiscount: data.canDiscount, discountLimit: data.discountLimit }
}
