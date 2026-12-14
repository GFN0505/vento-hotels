// What the Corporate accounts pages keep in the address (the URL holds the state): the list's
// segment, search and page; the account page's company, invoice and receipt pages and open sheet.
import type { AccountSegment } from '@vento/shared'

export type AccountsSearch = {
  segment?: Exclude<AccountSegment, 'all'> | undefined
  q?: string | undefined
  page?: number | undefined
  sheet?: 'new' | undefined
}

export const ACCOUNT_SHEETS = [
  'edit',
  'credit',
  'statement',
  'receive',
  'rate',
  'book',
  // Stage 5 brick 4: Send now.
  'send',
] as const
export type AccountSheet = (typeof ACCOUNT_SHEETS)[number]

export type AccountSearch = {
  // The company (legal entity) the figures, invoices and receipts follow.
  company?: string | undefined
  ipage?: number | undefined
  rpage?: number | undefined
  // Stage 5 brick 4: the Statements and reminders log's page.
  mpage?: number | undefined
  sheet?: AccountSheet | undefined
}

export type OnSearch<T> = (patch: Partial<T>, options?: { push?: boolean }) => void

export const NEEDS_CONNECTION = 'Changes, receipts and statements need a connection.'
