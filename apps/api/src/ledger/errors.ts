// Ledger errors in the spec's words ("Empty, error and edge cases"), each with a `data.code` from
// LEDGER_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import { formatMoney, lockedWords, monthLabel, unbalancedWords } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const LEDGER_ONLY = 'Only finance and the owner can open the ledger. Ask finance.'
export const SETUP_ONLY = 'Only finance can change the chart of accounts and its mapping.'
export const POST_ONLY = 'Only finance can draft and reverse journals.'
export const LOCK_ONLY = 'Only finance can lock a month.'

export const noLedgerPermission = (message = LEDGER_ONLY) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make('FORBIDDEN', 'PERSONAL_SIGN_IN', 'The ledger needs your own sign-in, not a shared device.')
export const companyNotFound = () =>
  make('NOT_FOUND', 'COMPANY_NOT_FOUND', "We couldn't find that company")
export const companyAccessRequired = (company: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `The ledger covers every ${company} hotel. Only someone who works at all of them can open it.`,
  )

export const accountNotFound = () =>
  make('NOT_FOUND', 'ACCOUNT_NOT_FOUND', "We couldn't find that account")
export const accountNumberTaken = (number: string) =>
  make('CONFLICT', 'ACCOUNT_NUMBER_TAKEN', `Account ${number} already exists.`, { field: 'number' })
export const accountNameTaken = (name: string) =>
  make('CONFLICT', 'ACCOUNT_NAME_TAKEN', `An account called ${name} already exists.`, {
    field: 'name',
  })
// Accounts payable, input VAT and WHT payable move only with bills and payments, so the ledger's
// payables always agree with What we owe (Stage 5 brick 6).
export const accountControlled = (label: string) =>
  make(
    'CONFLICT',
    'ACCOUNT_CONTROLLED',
    `${label} moves only with supplier bills and payments. Enter a bill, or record or reverse a payment, instead.`,
  )
export const accountArchived = (label: string) =>
  make('CONFLICT', 'ACCOUNT_ARCHIVED', `${label} is archived.`)
export const accountSystem = (label: string, what: 'archived' | 'retyped') =>
  make(
    'CONFLICT',
    'ACCOUNT_SYSTEM',
    what === 'archived'
      ? `${label} is used by the ledger itself and can't be archived.`
      : `${label} is used by the ledger itself; its type can't change.`,
  )
export const accountHasLines = (label: string) =>
  make('CONFLICT', 'ACCOUNT_HAS_LINES', `${label} has journal lines, so its type can't change.`)
export const accountMapped = (label: string, n: number) =>
  make(
    'CONFLICT',
    'ACCOUNT_MAPPED',
    `${n} ${n === 1 ? 'item posts' : 'items post'} to ${label}. Map ${n === 1 ? 'it' : 'them'} elsewhere first.`,
  )
export const accountChanged = (byName: string, at: Date) =>
  make('CONFLICT', 'ACCOUNT_CHANGED', `${byName} changed this account. Look again before saving.`, {
    byName,
    at: at.toISOString(),
  })

export const mappingType = (label: string, type: string) =>
  make(
    'BAD_REQUEST',
    'MAPPING_TYPE',
    `${label} must post to ${type === 'asset' ? 'an' : 'a'} ${type} account.`,
  )
export const mappingItemNotFound = () =>
  make('NOT_FOUND', 'MAPPING_ITEM_NOT_FOUND', "We couldn't find that item for this company")

export const journalNotFound = () =>
  make('NOT_FOUND', 'JOURNAL_NOT_FOUND', "We couldn't find that journal")
export const journalNotDraft = (status: string) =>
  make('CONFLICT', 'JOURNAL_NOT_DRAFT', `This journal is ${status.replace('_', ' ')}, not a draft.`)
export const journalChanged = () =>
  make('CONFLICT', 'JOURNAL_CHANGED', 'This journal changed since you opened it. Look again.')
export const journalUnbalanced = (difference: string) =>
  make('BAD_REQUEST', 'JOURNAL_UNBALANCED', unbalancedWords(difference), { difference })
export const journalDateLate = (latest: string, label: string) =>
  make(
    'BAD_REQUEST',
    'JOURNAL_DATE_LATE',
    `A journal can't be dated after ${label}, the latest business date of the company's hotels.`,
    { latest, field: 'date' },
  )
export const journalAlreadyReversed = (number: string | null) =>
  make(
    'CONFLICT',
    'JOURNAL_ALREADY_REVERSED',
    `This journal is already reversed${number ? ` by ${number}` : ''}.`,
    { number },
  )
export const journalNotPosted = () =>
  make('CONFLICT', 'JOURNAL_NOT_POSTED', 'Only a posted journal can be reversed.')
export const hotelNotOfCompany = (company: string) =>
  make('BAD_REQUEST', 'HOTEL_NOT_OF_COMPANY', `Pick a ${company} hotel.`)

export const monthLocked = (month: string) =>
  make('CONFLICT', 'MONTH_LOCKED', lockedWords(month), { month })
export const monthOrder = (month: string, verb: 'lock' | 'reopen') =>
  make(
    'CONFLICT',
    'MONTH_ORDER',
    verb === 'lock'
      ? `${monthLabel(month)} is still open. Lock it first.`
      : `${monthLabel(month)} is locked. Reopen it first.`,
    { month },
  )
export const monthPending = (month: string, count: number) =>
  make(
    'CONFLICT',
    'MONTH_PENDING',
    `${count} ${count === 1 ? 'journal waits' : 'journals wait'} for approval in ${monthLabel(month)}. Approve or send ${count === 1 ? 'it' : 'them'} back first.`,
    { count },
  )
export const monthFuture = (month: string) =>
  make('BAD_REQUEST', 'MONTH_FUTURE', `${monthLabel(month)} hasn't started yet.`)
export const monthAlready = (month: string, status: 'open' | 'locked') =>
  make(
    'CONFLICT',
    status === 'locked' ? 'MONTH_LOCKED' : 'MONTH_ORDER',
    `${monthLabel(month)} is already ${status}.`,
    {
      month,
    },
  )
export const ownerOnly = () =>
  make('FORBIDDEN', 'OWNER_ONLY', 'Only the owner can reopen a locked month.')
export const numberingMissing = (company: string) =>
  make(
    'CONFLICT',
    'NUMBERING_MISSING',
    `${company} has no invoice prefix yet, which its journal numbers use. Set it on Settings › Companies.`,
  )
export const selfApproval = () =>
  make(
    'FORBIDDEN',
    'SELF_APPROVAL',
    "You can't approve your own journal. Ask finance or the owner.",
  )
export const approverRequired = () => make('BAD_REQUEST', 'APPROVER_REQUIRED', 'Pick who approves.')
export const approverNotEligible = (name: string, company: string) =>
  make(
    'FORBIDDEN',
    'APPROVER_NOT_ELIGIBLE',
    `${name} can't approve journals for ${company}. Ask finance or the owner.`,
  )

export const keyReused = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This request was already used for another journal.')
