// What the requisition and transfer pages keep in the address, read by hand in the routes
// (bundle-budget.json): nothing from @vento/shared loads with the first page.
import type { RequisitionStatus } from '@vento/shared'

export const REQUISITION_FILTERS = [
  { value: '', label: 'All requisitions' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'To approve' },
  { value: 'approved', label: 'To issue' },
  { value: 'issued', label: 'Issued' },
  { value: 'cancelled', label: 'Cancelled' },
] as const

export const TRANSFER_FILTERS = [
  { value: '', label: 'All transfers' },
  { value: 'to_receive', label: 'To receive here' },
  { value: 'sent', label: 'On the way' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' },
] as const

type TransferFilter = 'to_receive' | 'sent' | 'received' | 'cancelled'

export type RequisitionsSearch = {
  status?: RequisitionStatus | undefined
  page?: number | undefined
}
export type TransfersSearch = { filter?: TransferFilter | undefined; page?: number | undefined }
export type RequisitionSearch = { dialog?: 'approve' | 'decline' | 'cancel' | undefined }

const pageOf = (value: unknown) => {
  const page = Number(value)
  return Number.isInteger(page) && page > 1 ? { page } : {}
}

export function readRequisitionsSearch(search: Record<string, unknown>): RequisitionsSearch {
  const status = (['draft', 'submitted', 'approved', 'issued', 'cancelled'] as const).find(
    (s) => s === search.status,
  )
  return { ...(status ? { status } : {}), ...pageOf(search.page) }
}

export function readTransfersSearch(search: Record<string, unknown>): TransfersSearch {
  const filter = (['to_receive', 'sent', 'received', 'cancelled'] as const).find(
    (f) => f === search.filter,
  )
  return { ...(filter ? { filter } : {}), ...pageOf(search.page) }
}

export function readRequisitionSearch(search: Record<string, unknown>): RequisitionSearch {
  const dialog = (['approve', 'decline', 'cancel'] as const).find((d) => d === search.dialog)
  return dialog ? { dialog } : {}
}
