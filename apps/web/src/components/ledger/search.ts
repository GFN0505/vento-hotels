// What Finance › Ledger keeps in the address (the URL holds the state), read by hand in the route
// (bundle-budget.json): the company, the tab, the open journal, the journal sheet, the source
// filter, the page, and Mapping's unmapped-only filter.
// Types only: a value from @vento/shared would pull the whole package into the first page.
import type { JournalSource } from '@vento/shared'

export const LEDGER_TABS = ['journals', 'accounts', 'mapping', 'months'] as const
export type LedgerTab = (typeof LEDGER_TABS)[number]

export type LedgerSearch = {
  company?: string | undefined
  tab?: Exclude<LedgerTab, 'journals'> | undefined
  journal?: string | undefined
  sheet?: 'new' | 'edit' | undefined
  source?: JournalSource | undefined
  page?: number | undefined
  // Mapping: only the items with no account (the Suspense banner's Map).
  unmapped?: true | undefined
}

export type OnLedgerSearch = (patch: Partial<LedgerSearch>, options?: { push?: boolean }) => void

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const idOf = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : undefined)

export function readLedgerSearch(search: Record<string, unknown>): LedgerSearch {
  const page = Number(search.page)
  return {
    company: idOf(search.company),
    tab:
      search.tab === 'accounts' || search.tab === 'mapping' || search.tab === 'months'
        ? search.tab
        : undefined,
    journal: idOf(search.journal),
    sheet: search.sheet === 'new' || search.sheet === 'edit' ? search.sheet : undefined,
    source:
      search.source === 'manual' ||
      search.source === 'opening' ||
      search.source === 'reversal' ||
      search.source === 'night_audit' ||
      search.source === 'tax_remittance'
        ? search.source
        : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    unmapped: search.unmapped === true || search.unmapped === 'true' ? true : undefined,
  }
}
