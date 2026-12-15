// What the purchase order pages keep in the address, read by hand in the routes (bundle-budget.json):
// nothing from @vento/shared loads with the first page.
import type { PurchaseOrderStatus } from '@vento/shared'

const STATUSES: readonly PurchaseOrderStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'partially_received',
  'received',
  'closed',
  'cancelled',
]

export const ORDER_FILTERS = [
  { value: '', label: 'All orders' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_approval', label: 'Waiting for approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'sent', label: 'Sent' },
  { value: 'partially_received', label: 'Part received' },
  { value: 'received', label: 'Received' },
  { value: 'closed', label: 'Closed' },
  { value: 'cancelled', label: 'Cancelled' },
] as const

export type OrdersSearch = {
  status?: PurchaseOrderStatus | undefined
  page?: number | undefined
}

export type NewOrderSearch = { storeId?: string | undefined; itemId?: string | undefined }

export type OrderSearch = { dialog?: 'send' | 'cancel' | 'close' | undefined }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const idOf = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : undefined)

export function readOrdersSearch(search: Record<string, unknown>): OrdersSearch {
  const page = Number(search.page)
  const status = STATUSES.find((s) => s === search.status)
  return {
    ...(status ? { status } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  }
}

export function readNewOrderSearch(search: Record<string, unknown>): NewOrderSearch {
  const storeId = idOf(search.storeId)
  const itemId = idOf(search.itemId)
  return { ...(storeId ? { storeId } : {}), ...(itemId ? { itemId } : {}) }
}

export function readOrderSearch(search: Record<string, unknown>): OrderSearch {
  const dialog = (['send', 'cancel', 'close'] as const).find((d) => d === search.dialog)
  return dialog ? { dialog } : {}
}
