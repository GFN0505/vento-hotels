// The reports catalogue (spec: docs/specs/stage-1-reports.md, design #35): every Stage 1 report,
// what it's for, how it is dated and who may open it. The API checks the readers; the web hides
// what a person can't open. One layout for all of them (the report viewer).
import type { Feature } from './features.ts'
import {
  BILL_READERS,
  CITY_LEDGER_READERS,
  FOLIO_READERS,
  LEAVE_READERS,
  type Permission,
  RESERVATION_READERS,
  STOCK_VALUE_READERS,
} from './permissions.ts'

export const REPORT_KEYS = [
  'flash',
  'arrivals',
  'departures',
  'in_house',
  'register',
  'revenue',
  'tax',
  'no_shows',
  'discounts',
  'shifts',
  'deposits',
  'ageing',
  // Stage 5 brick 1: per company and month, behind finance.
  'trial_balance',
  // Stage 5 brick 2: the P&L (a hotel, or every hotel of its company) and one account's lines.
  'profit_and_loss',
  'account_detail',
  // Stage 5 brick 6: AP ageing, "What we owe", per hotel as of a date.
  'payables',
  // Stage 5 brick 7: one bank account's reconciliation for a month, signed or as it stands.
  'bank_reconciliation',
  // Stage 5 brick 8: one company's tax return for a month, as filed or live.
  'tax_return',
  // Stage 5 brick 9: each store's stock and value now, and the counts of a period.
  'stock_variance',
  // Stage 5 brick 16: each employee's leave this year at the hotel, behind Rosters & attendance.
  'leave_balance',
] as const
export type ReportKey = (typeof REPORT_KEYS)[number]

// How a report is dated: one closed business date (read from its day close), one date, one night
// (the business date or earlier), a period of business dates (up to MAX_REPORT_DAYS), a period of
// closed dates, now, or a month (the ledger's; `date` is any day in it).
export type ReportDating =
  | 'closed_day'
  | 'day'
  | 'night'
  | 'period'
  | 'closed_period'
  | 'now'
  | 'month'

export type ReportGroup = 'front_office' | 'money' | 'control'
export const REPORT_GROUP_LABELS: Record<ReportGroup, string> = {
  front_office: 'Front office',
  money: 'Money',
  control: 'Control',
}

type ReportDefinition = {
  label: string
  about: string
  group: ReportGroup
  dating: ReportDating
  readers: readonly Permission[]
  // The module it belongs to; front desk unless said.
  feature?: Feature
}

export const REPORTS: Record<ReportKey, ReportDefinition> = {
  arrivals: {
    label: 'Arrivals',
    about: 'Who arrives on a date, with room, nights and deposit',
    group: 'front_office',
    dating: 'day',
    readers: RESERVATION_READERS,
  },
  departures: {
    label: 'Departures',
    about: 'Who leaves on a date, with what they owe',
    group: 'front_office',
    dating: 'day',
    readers: RESERVATION_READERS,
  },
  in_house: {
    label: 'In house',
    about: 'Every room occupied on a night, with its balance',
    group: 'front_office',
    dating: 'night',
    readers: RESERVATION_READERS,
  },
  register: {
    label: 'Guest register',
    about: 'Registered guests on a night, for the authorities',
    group: 'front_office',
    dating: 'night',
    readers: ['guest_register.export'],
  },
  flash: {
    label: "Manager's flash",
    about: 'A closed day: rooms, revenue and cash, with the month to date',
    group: 'money',
    dating: 'closed_day',
    readers: ['leakage.view'],
  },
  revenue: {
    label: 'Revenue by department and payment method',
    about: 'Revenue before taxes and money received, from closed days',
    group: 'money',
    dating: 'closed_period',
    readers: ['leakage.view'],
  },
  tax: {
    label: 'Tax summary',
    about: 'VAT, consumption tax and service charge, from closed days',
    group: 'money',
    dating: 'closed_period',
    readers: ['leakage.view'],
  },
  deposits: {
    label: 'Deposits held',
    about: 'Money received for stays not yet started, as of now',
    group: 'money',
    dating: 'now',
    readers: FOLIO_READERS,
  },
  ageing: {
    label: 'City ledger ageing',
    about: 'What each company owes at this hotel, by age',
    group: 'money',
    dating: 'now',
    readers: CITY_LEDGER_READERS,
  },
  trial_balance: {
    label: 'Trial balance',
    about: "Every account's total for a month, to check the books balance",
    group: 'money',
    dating: 'month',
    readers: ['ledger.view'],
    feature: 'finance',
  },
  profit_and_loss: {
    label: 'P&L',
    about: 'Did the hotel make money? Income minus costs, by department',
    group: 'money',
    dating: 'month',
    readers: ['pnl.view'],
    feature: 'finance',
  },
  account_detail: {
    label: 'Account detail',
    about: 'Every entry under one account for a month, with its running balance',
    group: 'money',
    dating: 'month',
    readers: ['ledger.view'],
    feature: 'finance',
  },
  payables: {
    label: 'What we owe',
    about: 'Supplier bills still to pay at the hotel, by how overdue they are',
    group: 'money',
    dating: 'day',
    readers: BILL_READERS,
    feature: 'finance',
  },
  bank_reconciliation: {
    label: 'Bank reconciliation',
    about:
      "A bank account's statement and ledger side by side for a month, and every item between them",
    group: 'money',
    dating: 'month',
    readers: ['bank.reconcile'],
    feature: 'finance',
  },
  tax_return: {
    label: 'Tax return',
    about:
      "A company's VAT, consumption tax or WHT return for a month, with its lines and payments",
    group: 'money',
    dating: 'month',
    readers: ['tax.remit', 'ledger.view'],
    feature: 'finance',
  },
  stock_variance: {
    label: 'Stock & variance',
    about: "Each store's items with quantity, average cost and value, and the period's counts",
    group: 'control',
    dating: 'period',
    readers: STOCK_VALUE_READERS,
    feature: 'inventory',
  },
  leave_balance: {
    label: 'Leave balances',
    about: "Each employee's leave this year: entitled, taken, waiting and left, by type",
    group: 'control',
    dating: 'day',
    readers: LEAVE_READERS,
    feature: 'rosters_attendance',
  },
  shifts: {
    label: 'Cashier shifts',
    about: 'Takings by method, float and difference per shift',
    group: 'money',
    dating: 'period',
    readers: ['leakage.view', 'cashier_shift.operate'],
  },
  no_shows: {
    label: 'No-shows and cancellations',
    about: 'Stays that never came, with penalties charged or waived',
    group: 'control',
    dating: 'period',
    readers: ['leakage.view', 'rates.edit'],
  },
  discounts: {
    label: 'Discounts',
    about: 'Stays sold below the plan price, by whom and why',
    group: 'control',
    dating: 'period',
    readers: ['leakage.view'],
  },
}

// A period report covers at most this many business dates (a quarter); the last 30 by default.
export const MAX_REPORT_DAYS = 92
export const DEFAULT_REPORT_DAYS = 30
// A report is a document to print, not a paged list: complete up to this many rows.
export const MAX_REPORT_ROWS = 2000

export function canOpenReport(key: ReportKey, can: (permission: Permission) => boolean): boolean {
  return REPORTS[key].readers.some(can)
}

export const reportFeature = (key: ReportKey): Feature => REPORTS[key].feature ?? 'front_desk'

// The first day of a date's month: the default start of a period, and the flash's month to date.
export const monthStart = (date: string) => `${date.slice(0, 8)}01`

// A label mid-sentence: "the trial balance report", but "the P&L report" (D58). Lower case only
// when the label's other letters are already lower case, so abbreviations keep their capitals.
export const inSentence = (label: string) =>
  /[A-Z]/.test(label.slice(1)) ? label : label.charAt(0).toLowerCase() + label.slice(1)
