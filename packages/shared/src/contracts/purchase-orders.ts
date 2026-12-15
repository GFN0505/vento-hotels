// Purchase orders and receiving (spec: docs/specs/stage-5-purchase-orders.md). Behind the inventory
// switch and online only. Orders and receipts belong to a hotel and need access to it; suppliers
// are the group's. Raising, approving, sending and closing need a personal sign-in; receiving is
// allowed in a PIN session on a shared device, with the receiver's PIN. No input carries an
// organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  createPurchaseOrderSchema,
  listPurchaseOrdersSchema,
  orderIdSchema,
  orderOptionsSchema,
  orderReasonSchema,
  purchaseOrderDetailSchema,
  purchaseOrderListSchema,
  receiveGoodsSchema,
  sendPurchaseOrderSchema,
  submitPurchaseOrderSchema,
  updatePurchaseOrderSchema,
} from '../purchase-orders.ts'

// `data.code` on errors from these procedures.
export const PURCHASE_ORDER_ERROR_CODES = [
  'FEATURE_OFF',
  'PERSONAL_SIGN_IN',
  'ORDER_NOT_FOUND',
  'ORDER_CHANGED',
  'ORDER_NOT_DRAFT',
  'ORDER_NOT_RECEIVABLE',
  'ORDER_NOT_CANCELLABLE',
  'ORDER_NOT_CLOSABLE',
  'ORDER_NOT_SENDABLE',
  'SUPPLIER_NOT_FOUND',
  'SUPPLIER_ARCHIVED',
  'SUPPLIER_NO_EMAIL',
  'STORE_NOT_FOUND',
  'STORE_ARCHIVED',
  'ITEM_NOT_IN_STORE',
  'NO_ORDER_APPROVER',
  'RECEIVE_EMPTY',
  'RECEIVE_TOO_SMALL',
  'OVER_REASON_REQUIRED',
  'PHOTO_REQUIRED',
  'EMAIL_FAILED',
  'WRONG_PIN',
  'PIN_LOCKED',
  'PIN_NEEDS_RESET',
  'NEEDS_PIN',
  'MONTH_LOCKED',
  'ACCOUNT_NOT_MAPPED',
  'IDEMPOTENCY_CONFLICT',
] as const
export type PurchaseOrderErrorCode = (typeof PURCHASE_ORDER_ERROR_CODES)[number]

const link = z.object({ url: z.string(), contentType: z.string(), expiresInSeconds: z.number() })

export const purchaseOrdersContract = {
  purchaseOrders: {
    list: oc.input(listPurchaseOrdersSchema).output(purchaseOrderListSchema),
    get: oc.input(orderIdSchema).output(purchaseOrderDetailSchema),
    options: oc.input(z.object({ propertyId: idSchema })).output(orderOptionsSchema),
    create: oc.input(createPurchaseOrderSchema).output(purchaseOrderDetailSchema),
    update: oc.input(updatePurchaseOrderSchema).output(purchaseOrderDetailSchema),
    submit: oc.input(submitPurchaseOrderSchema).output(purchaseOrderDetailSchema),
    send: oc.input(sendPurchaseOrderSchema).output(purchaseOrderDetailSchema),
    // The A4 PDF behind a 5-minute signed link.
    printLink: oc.input(orderIdSchema).output(z.object({ url: z.string() })),
    cancel: oc.input(orderReasonSchema).output(purchaseOrderDetailSchema),
    close: oc.input(orderReasonSchema).output(purchaseOrderDetailSchema),
    receive: oc.input(receiveGoodsSchema).output(purchaseOrderDetailSchema),
    // A receipt's delivery note photo behind a short-lived link (private bucket).
    receiptPhoto: oc.input(z.object({ receiptId: idSchema })).output(link),
  },
}
