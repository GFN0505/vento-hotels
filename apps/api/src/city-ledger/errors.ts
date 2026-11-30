// City ledger errors in the spec's words ("Settle to city ledger", "Receive to city ledger", "Empty,
// error and edge cases"), each with a `data.code` from CORPORATE_ERROR_CODES / FOLIO_ERROR_CODES so
// the web app can react.
import { ORPCError } from '@orpc/server'
import { clockAt, firstNameOf, formatMoney } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const SETTLE_ONLY =
  'Only front desk, GMs, finance and the owner can settle to the city ledger. Ask your GM.'
export const RECEIVE_ONLY = 'Only a GM, finance or the owner can receive company payments.'

export const accountNotFound = () =>
  make('NOT_FOUND', 'ACCOUNT_NOT_FOUND', "We couldn't find that corporate account")
export const accountArchived = (name: string) =>
  make('CONFLICT', 'ACCOUNT_ARCHIVED', `${name} was archived.`)
export const notACompanyFolio = () =>
  make(
    'BAD_REQUEST',
    'NOT_A_COMPANY_FOLIO',
    "This folio isn't linked to a corporate account. Take payment.",
  )
export const noCredit = (name: string, now = false) =>
  make('CONFLICT', 'NO_CREDIT', `${name} has no credit${now ? ' now' : ''}. Take payment.`)
export const cityLedgerOff = (hotel: string) =>
  make('CONFLICT', 'CITY_LEDGER_OFF', `City ledger is off at ${hotel}.`)
export const nothingToSettle = (letter: string) =>
  make('CONFLICT', 'NOTHING_TO_SETTLE', `Folio ${letter} has nothing to settle.`)

export const creditReasonRequired = (name: string, limit: string, overBy: string) =>
  make(
    'BAD_REQUEST',
    'CREDIT_REASON_REQUIRED',
    `Over ${name}'s ${naira(limit)} limit by ${naira(overBy)}. Add a reason.`,
    { field: 'reason', limit, overBy },
  )

// The server's check decides: the sheet may have shown it within the limit a moment ago.
export const creditLimitExceeded = (
  name: string,
  figures: { limit: string; exposure: string; overBy: string; canAsk: boolean },
  changed: boolean,
) =>
  make(
    'FORBIDDEN',
    'CREDIT_LIMIT_EXCEEDED',
    changed
      ? `${name} went over its limit since you opened this. Add a reason and ask for approval.`
      : `Over ${name}'s ${naira(figures.limit)} limit by ${naira(figures.overBy)}. Add a reason and ask for approval.`,
    figures,
  )

export const balanceChangedSinceApproval = (name: string, approverName: string) =>
  make(
    'CONFLICT',
    'APPROVAL_NOT_MATCHING',
    `${name}'s balance changed since ${firstNameOf(approverName)} approved. Ask again.`,
  )

export const cantVoidCityLedger = (name: string) =>
  make(
    'CONFLICT',
    'CANT_VOID_CITY_LEDGER',
    `This went to ${name}'s city ledger. Reverse the check-out the same day, or ask finance.`,
  )

export const numberingMissing = (entity: string) =>
  make(
    'CONFLICT',
    'INVOICE_NUMBER_FIXED',
    `${entity} has no invoice numbering yet. Set it on Settings › Companies.`,
  )

// --- Receive -----------------------------------------------------------------------------------------

export const lineNotFound = () =>
  make('NOT_FOUND', 'LINE_NOT_FOUND', "We couldn't find that bank line")
export const lineNotUnmatched = (byName: string | null) =>
  make(
    'CONFLICT',
    'LINE_NOT_UNMATCHED',
    byName ? `This line was just matched by ${byName}.` : 'This line is no longer waiting.',
    { byName },
  )
export const lineNotNaira = () =>
  make('BAD_REQUEST', 'LINE_NOT_NAIRA', 'City ledger is in naira. Receive naira transfers only.')
export const notACompanyLine = () =>
  make(
    'BAD_REQUEST',
    'LINE_NOT_FOUND',
    "This line isn't on a company's bank account. Match it from Cash › Matching.",
  )
export const companyAccessRequired = (entity: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `Receipts cover every ${entity} hotel. Only someone who works at all of them can receive one. Ask finance.`,
  )
export const hotelNotOfCompany = (hotel: string, entity: string) =>
  make('BAD_REQUEST', 'PROPERTY_NOT_FOUND', `${hotel} isn't a ${entity} hotel.`)
export const receiptNotFound = () =>
  make('NOT_FOUND', 'RECEIPT_NOT_FOUND', "We couldn't find that receipt")
export const receiptReversed = (byName: string | null, at: Date | null, timeZone: string) =>
  make(
    'CONFLICT',
    'RECEIPT_REVERSED',
    byName && at
      ? `This receipt was reversed by ${byName} at ${clockAt(at, timeZone)}.`
      : 'This receipt was already reversed.',
    { byName, at: at?.toISOString() ?? null },
  )
export const receiptUndoExpired = () =>
  make('CONFLICT', 'UNDO_EXPIRED', 'Undo has run out. Reverse the receipt instead, with a reason.')
export const notYourReceipt = () =>
  make('FORBIDDEN', 'UNDO_EXPIRED', 'Only the person who received it can undo it.')
export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This was already saved.')

// Asking for a credit_limit approval that isn't needed.
export const withinCreditLimit = (name: string, over: boolean) =>
  make(
    'BAD_REQUEST',
    'APPROVAL_NOT_NEEDED',
    over
      ? `You can settle over ${name}'s limit yourself, with a reason.`
      : `This is within ${name}'s limit. Settle it directly.`,
  )
