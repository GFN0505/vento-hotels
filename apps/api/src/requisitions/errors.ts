// Requisition and transfer errors in the spec's words ("Empty, error and edge cases", "UI copy"),
// each with a `data.code` from REQUISITION_ERROR_CODES so the web app can react. NOT_ENOUGH_STOCK
// never says how much is there: the storekeeper doesn't see quantities on hand (brick 9).
import { ORPCError } from '@orpc/server'
import {
  REQUISITION_DEPARTMENT_LABELS,
  REQUISITION_STATUS_LABELS,
  type RequisitionDepartment,
  type RequisitionStatus,
} from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const state = (status: RequisitionStatus) => REQUISITION_STATUS_LABELS[status].toLowerCase()

export const READ_ONLY =
  'Only heads of department, the storekeeper, the GM and finance see requisitions.'
export const RAISE_ONLY = 'Only heads of department and the GM raise requisitions.'
export const APPROVE_ONLY =
  'Only the GM, or the F&B manager for kitchen and bar, approves requisitions.'
export const ISSUE_ONLY = 'Only the storekeeper, the F&B manager and the GM issue stock.'
export const TRANSFER_READ_ONLY =
  'Only the storekeeper, the F&B manager, the GM and finance see transfers.'
export const TRANSFER_ONLY = 'Only the storekeeper, the F&B manager and the GM send stock.'
export const TRANSFER_RECEIVE_ONLY =
  'Only the storekeeper, the F&B manager and the GM receive transfers.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
// D35/D39 review: a blind counter can't probe what a store holds.
export const blindCount = () =>
  make(
    'FORBIDDEN',
    'STOCK_BLIND',
    "Stock on hand isn't shown to you: counts are blind for your role.",
  )
export const personalSignIn = () =>
  make('FORBIDDEN', 'PERSONAL_SIGN_IN', 'Sign in with your own email and password to approve.')

export const requisitionNotFound = () =>
  make('NOT_FOUND', 'REQUISITION_NOT_FOUND', "We couldn't find that requisition")
export const requisitionChanged = () =>
  make('CONFLICT', 'REQUISITION_CHANGED', 'Someone changed this requisition just now. Look again.')
export const requisitionNotDraft = (status: RequisitionStatus) =>
  make(
    'CONFLICT',
    'REQUISITION_NOT_DRAFT',
    `This requisition is ${state(status)}: only a draft can change.`,
  )
export const requisitionNotSubmitted = (status: RequisitionStatus) =>
  make(
    'CONFLICT',
    'REQUISITION_NOT_SUBMITTED',
    `This requisition is ${state(status)}: there is nothing to approve.`,
  )
export const requisitionNotIssuable = (status: RequisitionStatus) =>
  make(
    'CONFLICT',
    'REQUISITION_NOT_ISSUABLE',
    status === 'draft' || status === 'submitted'
      ? 'This requisition is not approved yet. Issue it once it is.'
      : `This requisition is ${state(status)}: nothing more is issued on it.`,
  )
export const requisitionNotCancellable = () =>
  make(
    'CONFLICT',
    'REQUISITION_NOT_CANCELLABLE',
    'Something was issued on this requisition, so it can no longer be cancelled.',
  )

export const approverIsRequester = () =>
  make(
    'FORBIDDEN',
    'APPROVER_IS_REQUESTER',
    'You raised this requisition, so someone else approves it.',
  )
export const notYourDepartment = (department: RequisitionDepartment) =>
  make(
    'FORBIDDEN',
    'NOT_YOUR_DEPARTMENT',
    `The F&B manager approves kitchen and bar requisitions. The GM approves ${REQUISITION_DEPARTMENT_LABELS[department].toLowerCase()} ones.`,
  )
export const issuerIsRequester = () =>
  make(
    'FORBIDDEN',
    'ISSUER_IS_REQUESTER',
    'You raised this requisition, so someone else issues it.',
  )
export const issueEmpty = () =>
  make('BAD_REQUEST', 'ISSUE_EMPTY', "Enter what you're issuing on at least one line.")
export const issueTooMuch = (item: string) =>
  make(
    'BAD_REQUEST',
    'ISSUE_TOO_MUCH',
    `Issue up to what is still to issue on ${item}. Ask for a new requisition for more.`,
  )
export const notEnoughStock = (item: string, store: string, verb: 'Issue' | 'Send') =>
  make(
    'CONFLICT',
    'NOT_ENOUGH_STOCK',
    `Not enough ${item} in the ${store}. ${verb} less, or count the store first.`,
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

export const transferNotFound = () =>
  make('NOT_FOUND', 'TRANSFER_NOT_FOUND', "We couldn't find that transfer")
export const transferSameStore = () =>
  make('BAD_REQUEST', 'TRANSFER_SAME_STORE', 'Pick another store to send to.', {
    field: 'toStoreId',
  })
export const transferOtherCompany = () =>
  make('CONFLICT', 'TRANSFER_OTHER_COMPANY', "Transfers between companies aren't in Vento yet", {
    field: 'toStoreId',
  })
export const transferNotReceivable = () =>
  make('CONFLICT', 'TRANSFER_NOT_RECEIVABLE', 'This transfer is no longer on the way.')
export const transferNotCancellable = () =>
  make(
    'CONFLICT',
    'TRANSFER_NOT_CANCELLABLE',
    'This transfer is no longer on the way, so it can no longer be cancelled.',
  )
export const receiveElsewhere = (hotel: string) =>
  make('FORBIDDEN', 'FORBIDDEN', `Someone at ${hotel} receives this transfer.`)
export const cancelElsewhere = (hotel: string) =>
  make('FORBIDDEN', 'FORBIDDEN', `Someone at ${hotel}, which sent it, cancels this transfer.`)
export const receiveEveryLine = () =>
  make('BAD_REQUEST', 'RECEIVE_EVERY_LINE', 'Enter what arrived on every line.')
export const receiveOverSent = () =>
  make(
    'BAD_REQUEST',
    'RECEIVE_OVER_SENT',
    'Receive up to what was sent. Count the store if more came.',
  )
export const reasonRequired = () =>
  make('BAD_REQUEST', 'REASON_REQUIRED', 'Give a reason for the difference.', {
    field: 'reason',
  })

export const idempotencyConflict = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This request was already used for something else.')
