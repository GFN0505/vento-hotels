// Words for Stores (spec: stage-5-stores.md, "UI copy"). Pure, so they are tested without a browser.
import {
  dec,
  formatMoney,
  formatRateDate,
  formatStockQuantity,
  STOCK_COUNT_STATUS_LABELS,
  type StockCountStatus,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const shortDate = (date: string) => formatRateDate(date, false)

export const COUNT_TONES: Record<StockCountStatus, 'emerald' | 'amber' | 'slate'> = {
  posted: 'emerald',
  pending_approval: 'amber',
  cancelled: 'slate',
}

export const countBadge = (status: StockCountStatus) => ({
  label: STOCK_COUNT_STATUS_LABELS[status],
  tone: COUNT_TONES[status],
})

// "+3 kg", "−2 kg", "0 kg": a count line's difference.
export function signedQuantity(quantity: string, unit: string): string {
  const value = dec(quantity)
  return `${value.greaterThan(0) ? '+' : ''}${formatStockQuantity(quantity, unit)}`
}

// "−₦9,600.00", "+₦1,950.00", "₦0.00"
export function signedNaira(amount: string): string {
  const value = dec(amount)
  if (value.isZero()) return naira('0.00')
  return `${value.isNegative() ? '−' : '+'}${naira(value.abs().toFixed(2))}`
}

// A typed count or level: digits with up to 3 decimals, commas allowed; undefined when not a number.
export function quantityOf(text: string): string | undefined {
  const value = text.replace(/,/g, '').trim()
  if (!/^\d{1,11}(\.\d{1,3})?$/.test(value)) return undefined
  return dec(value).toFixed(3)
}

// A typed unit cost: naira with up to 4 decimals.
export function unitCostOf(text: string): string | undefined {
  const value = text.replace(/[,₦\s]/g, '')
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(value)) return undefined
  return dec(value).toFixed(4)
}

// The count result's headline: "₦9,600.00 short · posted", "₦62,400.00 short · waiting for Tunde Bello".
// Without quantity visibility the total is null: the counter reads the outcome only.
export function countHeadline(view: {
  status: StockCountStatus
  total: string | null
  approverName: string | null
}): string {
  if (view.total === null) {
    if (view.status === 'posted') return 'Count posted'
    if (view.status === 'cancelled') return 'Count cancelled'
    return `Waiting for ${view.approverName ?? 'approval'}`
  }
  const value = dec(view.total)
  const words = value.isZero()
    ? 'No difference'
    : `${naira(value.abs().toFixed(2))} ${value.isNegative() ? 'short' : 'over'}`
  if (view.status === 'posted') return `${words} · posted`
  if (view.status === 'cancelled') return `${words} · cancelled`
  return `${words} · waiting for ${view.approverName ?? 'approval'}`
}
