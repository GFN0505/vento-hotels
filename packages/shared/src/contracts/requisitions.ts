// Requisitions and transfers (spec: docs/specs/stage-5-requisitions.md). Behind the inventory switch
// and online only. A requisition belongs to its hotel and needs access to it; a transfer is seen by
// members of either hotel, sent and cancelled at the sending hotel and received at the receiving one.
// Approving needs a personal sign-in; raising, issuing, sending and receiving are allowed in a PIN
// session on a shared device, with the person's PIN. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  approveRequisitionSchema,
  createRequisitionSchema,
  issueStockSchema,
  listRequisitionsSchema,
  listTransfersSchema,
  receiveTransferSchema,
  requisitionDetailSchema,
  requisitionIdSchema,
  requisitionListSchema,
  requisitionOptionsSchema,
  requisitionReasonSchema,
  sendTransferSchema,
  stockCheckResultSchema,
  stockCheckSchema,
  submitRequisitionSchema,
  transferDetailSchema,
  transferIdSchema,
  transferListSchema,
  transferOptionsSchema,
  transferReasonSchema,
  updateRequisitionSchema,
} from '../requisitions.ts'

// `data.code` on errors from these procedures.
export const REQUISITION_ERROR_CODES = [
  'FEATURE_OFF',
  'PERSONAL_SIGN_IN',
  'REQUISITION_NOT_FOUND',
  'REQUISITION_CHANGED',
  'REQUISITION_NOT_DRAFT',
  'REQUISITION_NOT_SUBMITTED',
  'REQUISITION_NOT_ISSUABLE',
  'REQUISITION_NOT_CANCELLABLE',
  'APPROVER_IS_REQUESTER',
  'NOT_YOUR_DEPARTMENT',
  'ISSUER_IS_REQUESTER',
  'ISSUE_EMPTY',
  'ISSUE_TOO_MUCH',
  'NOT_ENOUGH_STOCK',
  'STORE_NOT_FOUND',
  'STORE_ARCHIVED',
  'ITEM_NOT_IN_STORE',
  'TRANSFER_NOT_FOUND',
  'TRANSFER_SAME_STORE',
  'TRANSFER_OTHER_COMPANY',
  'TRANSFER_NOT_RECEIVABLE',
  'TRANSFER_NOT_CANCELLABLE',
  'RECEIVE_EVERY_LINE',
  'RECEIVE_OVER_SENT',
  'REASON_REQUIRED',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'NEEDS_PIN',
  'MONTH_LOCKED',
  'IDEMPOTENCY_CONFLICT',
] as const
export type RequisitionErrorCode = (typeof REQUISITION_ERROR_CODES)[number]

const hotel = z.object({ propertyId: idSchema })

export const requisitionsContract = {
  requisitions: {
    list: oc.input(listRequisitionsSchema).output(requisitionListSchema),
    get: oc.input(requisitionIdSchema).output(requisitionDetailSchema),
    options: oc.input(hotel).output(requisitionOptionsSchema),
    create: oc.input(createRequisitionSchema).output(requisitionDetailSchema),
    update: oc.input(updateRequisitionSchema).output(requisitionDetailSchema),
    submit: oc.input(submitRequisitionSchema).output(requisitionDetailSchema),
    approve: oc.input(approveRequisitionSchema).output(requisitionDetailSchema),
    decline: oc.input(requisitionReasonSchema).output(requisitionDetailSchema),
    cancel: oc.input(requisitionReasonSchema).output(requisitionDetailSchema),
    issue: oc.input(issueStockSchema).output(requisitionDetailSchema),
    // D35/D39: what the store holds for these lines, before the PIN (changes nothing).
    checkStock: oc.input(stockCheckSchema).output(stockCheckResultSchema),
  },
  transfers: {
    list: oc.input(listTransfersSchema).output(transferListSchema),
    get: oc.input(transferIdSchema).output(transferDetailSchema),
    options: oc.input(hotel).output(transferOptionsSchema),
    send: oc.input(sendTransferSchema).output(transferDetailSchema),
    receive: oc.input(receiveTransferSchema).output(transferDetailSchema),
    cancel: oc.input(transferReasonSchema).output(transferDetailSchema),
  },
}
