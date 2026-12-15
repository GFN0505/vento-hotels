// What the Bills, Suppliers and Petty cash pages keep in the address, read by hand in the routes
// (bundle-budget.json): types only, so nothing from @vento/shared loads with the first page.
export type BillsView = 'all' | 'waiting' | 'to_pay' | 'paid' | 'void'
const VIEWS: readonly BillsView[] = ['all', 'waiting', 'to_pay', 'paid', 'void']

export type BillsSearch = {
  view?: Exclude<BillsView, 'all'> | undefined
  overdue?: true | undefined
  q?: string | undefined
  page?: number | undefined
  // New bill, or New bill › Against a receipt (Stage 5 brick 10).
  sheet?: 'new' | 'receipt' | undefined
}

export type BillSearch = {
  sheet?: 'edit' | 'pay' | undefined
}

export type SuppliersSearch = {
  segment?: 'archived' | undefined
  q?: string | undefined
  page?: number | undefined
  // 'new', or the id of the supplier being edited.
  sheet?: string | undefined
}

export type PettyCashSearch = {
  page?: number | undefined
  dialog?: 'expense' | 'top_up' | 'count' | undefined
}

export type OnSearch<T> = (patch: Partial<T>, options?: { push?: boolean }) => void

const pageOf = (value: unknown) => {
  const page = Number(value)
  return Number.isInteger(page) && page > 1 ? page : undefined
}
const textOf = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.slice(0, 120) : undefined

export function readBillsSearch(search: Record<string, unknown>): BillsSearch {
  const view = VIEWS.find((v) => v !== 'all' && v === search.view) as BillsSearch['view']
  return {
    view,
    overdue: search.overdue === true || search.overdue === 'true' ? true : undefined,
    q: textOf(search.q),
    page: pageOf(search.page),
    sheet: search.sheet === 'new' || search.sheet === 'receipt' ? search.sheet : undefined,
  }
}

export function readBillSearch(search: Record<string, unknown>): BillSearch {
  return { sheet: search.sheet === 'edit' || search.sheet === 'pay' ? search.sheet : undefined }
}

export function readSuppliersSearch(search: Record<string, unknown>): SuppliersSearch {
  return {
    segment: search.segment === 'archived' ? 'archived' : undefined,
    q: textOf(search.q),
    page: pageOf(search.page),
    sheet:
      typeof search.sheet === 'string' && /^(new|[0-9a-f-]{36})$/.test(search.sheet)
        ? search.sheet
        : undefined,
  }
}

export function readPettyCashSearch(search: Record<string, unknown>): PettyCashSearch {
  const dialog = search.dialog
  return {
    page: pageOf(search.page),
    dialog: dialog === 'expense' || dialog === 'top_up' || dialog === 'count' ? dialog : undefined,
  }
}
