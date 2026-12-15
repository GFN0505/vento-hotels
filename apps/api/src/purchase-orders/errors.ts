// Purchase order errors in the spec's words ("Empty, error and edge cases"), each with a `data.code`
// from PURCHASE_ORDER_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'
import { formatMoney, PURCHASE_ORDER_STATUS_LABELS, type PurchaseOrderStatus } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'PRECONDITION_FAILED'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const state = (status: PurchaseOrderStatus) => PURCHASE_ORDER_STATUS_LABELS[status].toLowerCase()

export const READ_ONLY =
  'Only the storekeeper, the F&B manager, the GM and finance see purchase orders.'
export const RAISE_ONLY =
  'Only the storekeeper, the F&B manager, the GM and finance raise purchase orders.'
export const RECEIVE_ONLY = 'Only the storekeeper, the F&B manager and the GM receive deliveries.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to raise, send or close purchase orders.',
  )

export const orderNotFound = () =>
  make('NOT_FOUND', 'ORDER_NOT_FOUND', "We couldn't find that purchase order")
export const orderChanged = () =>
  make('CONFLICT', 'ORDER_CHANGED', 'Someone changed this order just now. Look again.')
export const orderNotDraft = (status: PurchaseOrderStatus) =>
  make('CONFLICT', 'ORDER_NOT_DRAFT', `This order is ${state(status)}: only a draft can change.`)
export const orderNotReceivable = (status: PurchaseOrderStatus) =>
  make(
    'CONFLICT',
    'ORDER_NOT_RECEIVABLE',
    status === 'draft' || status === 'pending_approval'
      ? 'This order is not approved yet. Receive it once it is.'
      : `This order is ${state(status)}: nothing more is received on it.`,
  )
export const orderNotCancellable = () =>
  make(
    'CONFLICT',
    'ORDER_NOT_CANCELLABLE',
    'Something was received on this order. Close it instead, with a reason.',
  )
export const orderNotClosable = (status: PurchaseOrderStatus) =>
  make(
    'CONFLICT',
    'ORDER_NOT_CLOSABLE',
    status === 'approved' || status === 'sent'
      ? 'Nothing was received on this order. Cancel it instead.'
      : `This order is ${state(status)}: only a part received order is closed by hand.`,
  )
export const orderNotSendable = (status: PurchaseOrderStatus) =>
  make(
    'CONFLICT',
    'ORDER_NOT_SENDABLE',
    status === 'draft' || status === 'pending_approval'
      ? 'Send the order once it is approved.'
      : `This order is ${state(status)}: there is nothing to send.`,
  )

export const supplierNotFound = () =>
  make('NOT_FOUND', 'SUPPLIER_NOT_FOUND', "We couldn't find that supplier")
export const supplierArchived = (name: string) =>
  make('CONFLICT', 'SUPPLIER_ARCHIVED', `${name} is archived. Restore it or pick another supplier.`)
export const supplierNoEmail = (name: string) =>
  make(
    'PRECONDITION_FAILED',
    'SUPPLIER_NO_EMAIL',
    `${name} has no email. Add one to the supplier, or print the order and mark it as sent.`,
  )
export const emailFailed = () =>
  make(
    'PRECONDITION_FAILED',
    'EMAIL_FAILED',
    "We couldn't send the email just now. Try again, or print the order and mark it as sent.",
  )

export const storeNotFound = () =>
  make('NOT_FOUND', 'STORE_NOT_FOUND', "We couldn't find that store")
export const storeArchived = (name: string) =>
  make('CONFLICT', 'STORE_ARCHIVED', `${name} is archived.`)
export const itemNotInStore = (name?: string) =>
  make(
    'CONFLICT',
    'ITEM_NOT_IN_STORE',
    name ? `${name} is no longer in this store.` : 'That item is not in this store.',
  )

export const noOrderApprover = (hotel: string, total: string) =>
  make(
    'PRECONDITION_FAILED',
    'NO_ORDER_APPROVER',
    `Nobody at ${hotel} can approve a ${naira(total)} order yet. Ask the owner to set limits.`,
  )

export const receiveEmpty = () =>
  make('BAD_REQUEST', 'RECEIVE_EMPTY', 'Enter what arrived on at least one line.')
// A quantity so small its issue units round to nothing (0.0001 cartons of 6): no stock moves.
export const receiveTooSmall = (item: string) =>
  make(
    'BAD_REQUEST',
    'RECEIVE_TOO_SMALL',
    `The ${item.toLowerCase()} received is too small to count. Check the quantity.`,
  )
export const overReasonRequired = (item: string) =>
  make(
    'BAD_REQUEST',
    'OVER_REASON_REQUIRED',
    `More ${item.toLowerCase()} arrived than is still to come. Give a reason.`,
    { field: 'overReason' },
  )
export const photoRequired = () =>
  make('BAD_REQUEST', 'PHOTO_REQUIRED', 'Take a photo of the delivery note.', { field: 'photo' })
export const receiptNotFound = () =>
  make('NOT_FOUND', 'RECEIPT_NOT_FOUND', "We couldn't find that receipt")

export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This request was already used for something else.')
