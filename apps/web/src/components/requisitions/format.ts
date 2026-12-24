// Words for requisitions and transfers (spec: stage-5-requisitions.md, "UI copy"). Pure, so they
// are tested without a browser.
import type { RequisitionStatus, TransferStatus } from '@vento/shared'

import { unitsWords } from '../purchase-orders/format'

export { naira, quantityOf, shortDate } from '../stores/format'
export { unitsWords }

type Tone = 'emerald' | 'amber' | 'blue' | 'slate' | 'rose'

const REQUISITION_BADGES: Record<RequisitionStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'slate' },
  submitted: { label: 'To approve', tone: 'amber' },
  approved: { label: 'To issue', tone: 'blue' },
  issued: { label: 'Issued', tone: 'emerald' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
}
export const requisitionBadge = (status: RequisitionStatus) => REQUISITION_BADGES[status]

const TRANSFER_BADGES: Record<TransferStatus, { label: string; tone: Tone }> = {
  sent: { label: 'On the way', tone: 'blue' },
  received: { label: 'Received', tone: 'emerald' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
}
// A received transfer with a shortfall reads "Received · 2 short" in amber.
export function transferBadge(
  status: TransferStatus,
  short: string,
): { label: string; tone: Tone } {
  if (status === 'received' && Number(short) > 0) {
    return { label: `Received · ${Number(short)} short`, tone: 'amber' }
  }
  return TRANSFER_BADGES[status]
}

// "1 bag", "48 cans", "4 kg": a quantity in its issue unit, without trailing zeros.
export const plain = (quantity: string) => String(Number(quantity))

// Typed quantities stay on the phone until they are issued or received (spec: "Offline").
export const issueDraftKey = (requisitionId: string) => `vento:issue:${requisitionId}`
export const receiveTransferKey = (transferId: string) => `vento:transfer:${transferId}`

// D35/D39: what the line says about the store, under its quantity. The number on hand only for
// those who see quantities (counts are blind for the rest, so they only hear it's too much).
export function stockWords(
  stock: { onHand: string | null; short: boolean } | undefined,
  unit: string,
  storeName: string,
): { text: string; short: boolean } | undefined {
  if (!stock) return undefined
  const held = stock.onHand === null ? null : unitsWords(stock.onHand, unit)
  if (stock.short) {
    return {
      text: held
        ? `More than the ${storeName} has: ${held} on hand.`
        : `More than the ${storeName} has.`,
      short: true,
    }
  }
  return held ? { text: `${held} on hand`, short: false } : undefined
}

// D37: why the reader can't take the next step on their own requisition.
export function raisedByYouLine(r: {
  raisedByMe: boolean
  status: RequisitionStatus
  can: { approve: boolean; issue: boolean }
}): string | null {
  if (!r.raisedByMe) return null
  if (r.status === 'submitted' && !r.can.approve) {
    return 'Raised by you, so someone else approves it: the GM, or the F&B manager for kitchen and bar.'
  }
  if (r.status === 'approved' && !r.can.issue) return 'Raised by you, so someone else issues it.'
  return null
}
