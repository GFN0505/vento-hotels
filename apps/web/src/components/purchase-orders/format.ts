// Words for purchase orders (spec: stage-5-purchase-orders.md, "UI copy"). Pure, so they are tested
// without a browser.
import {
  dec,
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderDetail,
  type PurchaseOrderStatus,
  quantityText,
} from '@vento/shared'

export { naira, quantityOf, shortDate } from '../stores/format'

type Tone = 'emerald' | 'amber' | 'blue' | 'slate' | 'rose'

export const ORDER_TONES: Record<PurchaseOrderStatus, Tone> = {
  draft: 'slate',
  pending_approval: 'amber',
  approved: 'blue',
  sent: 'blue',
  partially_received: 'amber',
  received: 'emerald',
  closed: 'slate',
  cancelled: 'slate',
}

export const orderBadge = (status: PurchaseOrderStatus) => ({
  label: PURCHASE_ORDER_STATUS_LABELS[status],
  tone: ORDER_TONES[status],
})

// "Waiting for approval · Tunde": the status line under an order's title.
export function orderStanding(order: PurchaseOrderDetail): string {
  if (order.status === 'pending_approval' && order.approval) {
    return `Waiting for approval · ${order.approval.approverName.split(' ')[0]}`
  }
  if (order.status === 'cancelled') return `Cancelled · ${order.cancelReason ?? ''}`
  if (order.status === 'closed') {
    return order.closeReason ? `Closed · ${order.closeReason}` : 'Closed · every receipt billed'
  }
  return PURCHASE_ORDER_STATUS_LABELS[order.status]
}

// A typed price per purchase unit: naira with up to 2 decimals; undefined when not a price.
export function priceOf(text: string): string | undefined {
  const value = text.replace(/[,₦\s]/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return undefined
  return dec(value).toFixed(2)
}

// "3 cartons", "1 carton", "20 kg": a quantity in its unit, plural when it isn't one (short units
// such as kg and L, and units already ending in s, stay as they are).
export function unitsWords(quantity: string, unit: string): string {
  const shown = quantityText(quantity)
  const plain = dec(quantity).equals(1) || unit.length <= 2 || /[s\s)]$/.test(unit)
  return `${shown} ${plain ? unit : `${unit}s`}`
}

// Over what is still to come on a line: the receive screen asks for a reason.
export const overToCome = (now: string | undefined, toCome: string) =>
  now !== undefined && dec(now).greaterThan(toCome)

// The receive screen keeps what was typed on the phone until it is received (spec: "Offline").
export const receiveDraftKey = (orderId: string) => `vento:receive:${orderId}`
