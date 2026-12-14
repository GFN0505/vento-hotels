// Words for Finance › Ledger: money, dates, statuses and the New journal footer.
import {
  type AccountType,
  formatMoney,
  formatRateDate,
  JOURNAL_STATUS_LABELS,
  type JournalStatus,
  journalTotals,
} from '@vento/shared'

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
export const shortDate = (date: string) => formatRateDate(date, false)
export const longDate = (date: string) => formatRateDate(date, true)

export const STATUS_TONES: Record<JournalStatus, 'emerald' | 'amber' | 'slate' | 'blue'> = {
  posted: 'emerald',
  pending_approval: 'amber',
  draft: 'slate',
  discarded: 'slate',
}
export const statusLabel = (status: JournalStatus) => JOURNAL_STATUS_LABELS[status]

// Beside each group heading on the chart of accounts: what the accounting word means.
export const ACCOUNT_GROUP_HINTS: Record<AccountType, string> = {
  asset: 'what the company owns or is owed',
  liability: 'what it owes others',
  equity: "the owners' stake and past profits",
  income: 'money earned',
  expense: 'what it costs to run the hotels',
}

// The New journal footer: "Balanced", or "Debits and credits differ by ₦1,000.00."
export function footerWords(lines: readonly { debit: string; credit: string }[]) {
  const totals = journalTotals(lines)
  if (totals.balanced) return { ...totals, words: 'Balanced' }
  if (totals.debit === '0.00' && totals.credit === '0.00') {
    return { ...totals, words: 'Enter the amounts' }
  }
  return { ...totals, words: `Debits and credits differ by ${naira(totals.difference)}.` }
}

// "Kora Hospitality Ltd · VI and Ikeja · November 2026 open"
export function companyLine(company: {
  name: string
  hotels: readonly { name: string }[]
  latestDate: string
  lockedThrough: string | null
}) {
  const hotels = company.hotels.map((h) => h.name.replace(/^Kora /, ''))
  const names = hotels.length <= 2 ? hotels.join(' and ') : `${hotels.length} hotels`
  const month = company.latestDate.slice(0, 7)
  const open = company.lockedThrough && company.lockedThrough >= month ? 'locked' : 'open'
  return [company.name, names, `${monthName(month)} ${open}`].filter(Boolean).join(' · ')
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTHS[m - 1] ?? month} ${y}`
}
