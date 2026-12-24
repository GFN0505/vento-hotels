// Payables errors in the spec's words ("Empty, error and edge cases", "UI copy"), each with a
// `data.code` from PAYABLES_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import { formatMoney, MAPPING_KIND_LABELS, type MappingKind } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'PRECONDITION_FAILED'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const SUPPLIERS_ONLY =
  'Only finance, the GM and the storekeeper keep suppliers. Ask finance.'
export const BILLS_ONLY =
  'Only finance, the GM and the storekeeper see supplier bills. Ask finance.'
export const ENTER_ONLY = 'Only finance, the GM and the storekeeper enter bills. Ask finance.'
export const PAY_ONLY = 'Only finance records bill payments. Ask finance.'
export const PETTY_ONLY = 'Only the GM and finance use petty cash. Ask finance.'
export const SET_UP_ONLY = 'Only finance sets up and tops up petty cash. Ask finance.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to use bills and petty cash.',
  )

// Show on a supplier's account number (privacy gaps).
export const SHOW_BANK_ONLY =
  "Only finance and whoever pays bills can see a supplier's full account number. Ask finance."
// An edit that keeps the bank but leaves the account number blank, on a supplier with none.
export const accountNumberNeeded = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Enter the 10-digit account number.',
    data: { field: 'accountNumber' },
  })
export const supplierNotFound = () =>
  make('NOT_FOUND', 'SUPPLIER_NOT_FOUND', "We couldn't find that supplier")
export const supplierNameTaken = (name: string, supplierId: string) =>
  make('CONFLICT', 'SUPPLIER_NAME_TAKEN', `${name} is already a supplier.`, {
    supplierId,
    field: 'name',
  })
export const supplierArchived = (name: string) =>
  make('CONFLICT', 'SUPPLIER_ARCHIVED', `${name} is archived. Restore it first.`)
export const supplierChanged = () =>
  make('CONFLICT', 'SUPPLIER_CHANGED', 'Someone changed this supplier just now. Look again.')

export const billNotFound = () => make('NOT_FOUND', 'BILL_NOT_FOUND', "We couldn't find that bill")
export const billNumberTaken = (supplier: string, invoice: string, billId: string) =>
  make('CONFLICT', 'BILL_NUMBER_TAKEN', `${supplier} already has bill ${invoice}.`, {
    billId,
    field: 'supplierInvoiceNumber',
  })
export const billNotDraft = () =>
  make(
    'CONFLICT',
    'BILL_NOT_DRAFT',
    'Only a draft bill can be changed. Void it and enter it again.',
  )
export const billNotOpen = () =>
  make('CONFLICT', 'BILL_NOT_OPEN', 'Only an approved bill with money still owed can be paid.')
export const billChanged = () =>
  make('CONFLICT', 'BILL_CHANGED', 'Someone changed this bill just now. Look again.')
export const billHasPayments = () =>
  make('CONFLICT', 'BILL_HAS_PAYMENTS', 'Reverse the payment first.')
export const cantVoid = (status: string) =>
  make('CONFLICT', 'BILL_NOT_OPEN', `A ${status.toLowerCase()} bill can't be voided.`)

export const approvalRequired = (limit: string, value: string) =>
  make(
    'FORBIDDEN',
    'APPROVAL_REQUIRED',
    `Over your ${naira(limit)} limit. A GM, finance or the owner approves it.`,
    { limit, value },
  )

// D42: nobody approves a bill they entered; the owner is the one exception (decision 0041).
export const ownBillNeedsAnother = () =>
  make(
    'FORBIDDEN',
    'OWN_BILL_NEEDS_ANOTHER',
    'You raised this bill, so someone else approves it. Submit it for approval.',
  )

export const paymentTooLarge = (open: string) =>
  make('BAD_REQUEST', 'PAYMENT_TOO_LARGE', `Only ${naira(open)} is still owed on this bill.`, {
    field: 'amount',
  })
export const paymentBeforeBill = (billDate: string) =>
  make(
    'BAD_REQUEST',
    'PAYMENT_BEFORE_BILL',
    `The payment can't be before the bill date (${billDate}).`,
    {
      field: 'paidOn',
    },
  )
export const whtTooHigh = (wht: string) =>
  make('BAD_REQUEST', 'WHT_TOO_HIGH', `WHT can't be more than ${naira(wht)} on this payment.`, {
    field: 'wht',
  })
export const whtReasonRequired = () =>
  make('BAD_REQUEST', 'WHT_REASON_REQUIRED', 'Say why the WHT is lower than the rule.', {
    field: 'whtReason',
  })
export const paymentNotFound = () =>
  make('NOT_FOUND', 'PAYMENT_NOT_FOUND', "We couldn't find that payment")
export const paymentReversed = () =>
  make('CONFLICT', 'PAYMENT_REVERSED', 'This payment was reversed already.')

// Stage 5 brick 7: the bank line it is matched to says the money left; unmatch that first.
export const paymentOnStatement = () =>
  make(
    'CONFLICT',
    'PAYMENT_ON_STATEMENT',
    'This payment is matched to a bank line. Unmatch it in Matching › Money out first.',
  )

export const accountNotMapped = (kind: MappingKind) =>
  make(
    'PRECONDITION_FAILED',
    'ACCOUNT_NOT_MAPPED',
    `Map ${MAPPING_KIND_LABELS[kind]} in the chart of accounts first.`,
    { kind },
  )
export const bankNotMapped = (label: string) =>
  make(
    'PRECONDITION_FAILED',
    'ACCOUNT_NOT_MAPPED',
    `Map ${label} in the chart of accounts first.`,
    { kind: 'bank_account' },
  )
export const accountNotUsable = () =>
  make(
    'BAD_REQUEST',
    'ACCOUNT_NOT_MAPPED',
    'Choose an active expense or asset account of this company.',
    {
      field: 'accountId',
    },
  )
export const bankAccountNotFound = () =>
  make('NOT_FOUND', 'ACCOUNT_NOT_MAPPED', "We couldn't find that bank account for this company", {
    field: 'bankAccountId',
  })

export const pettyCashNotSetUp = () =>
  make('PRECONDITION_FAILED', 'PETTY_CASH_NOT_SET_UP', 'Set up petty cash for this hotel.')
export const pettyCashSetUp = () =>
  make('CONFLICT', 'PETTY_CASH_SET_UP', 'Petty cash is already set up for this hotel.')
export const pettyCashShort = (balance: string) =>
  make('BAD_REQUEST', 'PETTY_CASH_SHORT', `Petty cash holds only ${naira(balance)}.`, {
    field: 'amount',
  })
export const notPositive = (field: string) =>
  make('BAD_REQUEST', 'BAD_REQUEST', 'Enter an amount above ₦0.00', { field })
export const vatTooHigh = () =>
  make('BAD_REQUEST', 'BAD_REQUEST', "The VAT can't be more than the amount.", {
    field: 'inputVat',
  })
export const keyReused = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This request was already used for something else.')
export const receiptNotFound = () =>
  make('NOT_FOUND', 'BAD_REQUEST', "We couldn't find that receipt")

// Stage 5 brick 6 review: a bill whose month was locked while it waited, at the approver's yes.
export const billMonthLocked = (month: string) =>
  make('CONFLICT', 'MONTH_LOCKED', 'Month is locked. Decline and re-date the bill.', { month })

// Stage 5 brick 10: bills against a goods received note.
export const goodsReceiptNotFound = () =>
  make('NOT_FOUND', 'RECEIPT_NOT_FOUND', "We couldn't find that goods received note")
export const receiptBilled = (number: string) =>
  make('CONFLICT', 'RECEIPT_BILLED', `${number} already has a bill. One bill per receipt.`)
export const billFromReceipt = () =>
  make(
    'CONFLICT',
    'BILL_FROM_RECEIPT',
    'This bill is against a goods received note: change it from its receipt lines.',
  )
export const overOrderNeedsAnother = (over: string) =>
  make(
    'FORBIDDEN',
    'OVER_ORDER_NEEDS_ANOTHER',
    `This bill is ${naira(over)} above what was received at the ordered price. Submit it: another bill approver approves it.`,
  )
