// City ledger errors in the spec's words ("Settle to city ledger", "Receive to city ledger", "Empty,
// error and edge cases"), each with a `data.code` from CORPORATE_ERROR_CODES / FOLIO_ERROR_CODES so
// the web app can react.
import { ORPCError } from '@orpc/server'
import { clockAt, dec, firstNameOf, formatMoney } from '@vento/shared'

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

// --- Allocation, WHT and credit notes (Stage 5 brick 3) --------------------------------------------

export const allocationOver = (left: string, label: string) =>
  make('BAD_REQUEST', 'ALLOCATION_OVER', `That's more than ${naira(left)} left on ${label}.`, {
    left,
    label,
  })
export const allocationUnknownInvoice = () =>
  make(
    'CONFLICT',
    'ALLOCATION_OVER',
    "One of those invoices isn't open on this account any more. Refresh and try again.",
  )
export const allocationReasonRequired = () =>
  make('BAD_REQUEST', 'ALLOCATION_REASON_REQUIRED', 'Say why the allocation changes.', {
    field: 'reason',
  })
export const whtNotFound = () => make('NOT_FOUND', 'WHT_NOT_FOUND', "We couldn't find that WHT")
export const whtCertificateSet = (number: string) =>
  make('CONFLICT', 'WHT_CERTIFICATE_SET', `This WHT already has certificate ${number}.`)
// WHT sits beside the receipt's own money on the invoice, at most the guard's share of it (a sanity
// guard, not a statutory rate).
export const whtWithoutAllocation = (label: string) =>
  make(
    'BAD_REQUEST',
    'WHT_NOT_ALLOWED',
    `Allocate this payment's money to ${label} to record WHT on it.`,
  )
export const whtOverGuard = (percent: string, label: string, most: string) =>
  make(
    'BAD_REQUEST',
    'WHT_NOT_ALLOWED',
    `WHT on ${label} can be at most ${percent}% of what it settles (${naira(most)}). Check the remittance advice.`,
    { most },
  )
export const whtReceiptOnly = () =>
  make('BAD_REQUEST', 'WHT_NOT_ALLOWED', 'WHT is recorded with a payment, not a credit note.')
export const creditNoteHasNoMoneyLeft = () =>
  make('CONFLICT', 'ALLOCATION_OVER', 'Nothing of this credit note is left to allocate.')
export const creditNoteKeepsShare = (invoice: string, amount: string) =>
  make(
    'BAD_REQUEST',
    'CREDIT_NOTE_KEEPS_SHARE',
    `This credit note keeps ${naira(amount)} on ${invoice}, the invoice it corrects. Only what is above that can move.`,
    { amount },
  )
export const invoiceJustPaid = () =>
  make(
    'CONFLICT',
    'INVOICE_JUST_PAID',
    'A company payment was just recorded on this invoice. Try again.',
  )
export const reverseBlockedByCreditNote = (invoice: string, notes: string) =>
  make(
    'CONFLICT',
    'CREDIT_NOTE_ON_INVOICE',
    `${invoice} has a credit note (${notes}). Withdraw or settle it with finance before reversing this check-out.`,
  )
export const receiptNothingToAllocate = () =>
  make(
    'CONFLICT',
    'ALLOCATION_OVER',
    'Nothing open on this account. The receipt stays unallocated.',
  )

export const CREDIT_NOTE_ONLY =
  'Only a GM, finance or the owner can draft a credit note. Ask your GM.'
export const creditNoteApproverRequired = () =>
  make('BAD_REQUEST', 'APPROVER_REQUIRED', 'Pick who approves it.', { field: 'approverMemberId' })
export const creditNoteNotFound = () =>
  make('NOT_FOUND', 'CREDIT_NOTE_NOT_FOUND', "We couldn't find that credit note")
export const creditNoteNotAllowed = (why: 'void' | 'opening') =>
  make(
    'CONFLICT',
    'CREDIT_NOTE_NOT_ALLOWED',
    why === 'void'
      ? 'This invoice was voided. Nothing to credit.'
      : "Opening balances can't take a credit note. Ask finance to post a journal.",
  )
export const creditNoteOverLimit = (limit: string, number: string) =>
  make(
    'BAD_REQUEST',
    'CREDIT_NOTE_OVER_LIMIT',
    dec(limit).isZero()
      ? `${number} has nothing left to credit.`
      : `That's more than ${naira(limit)} left to credit on ${number}.`,
    { limit, field: 'amount' },
  )
export const creditNoteNotPending = (status: string) =>
  make(
    'CONFLICT',
    'CREDIT_NOTE_NOT_PENDING',
    status === 'approved'
      ? 'This credit note was already approved.'
      : `This credit note was already ${status}.`,
    { status },
  )
export const creditNoteChanged = () =>
  make(
    'CONFLICT',
    'CREDIT_NOTE_NOT_PENDING',
    'This credit note changed since it was sent. Ask for a new approval.',
  )
