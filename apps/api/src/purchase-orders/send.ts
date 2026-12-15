// Sending an order (spec: "Send"): an approved order is emailed as its A4 PDF to the supplier's
// email, or printed and marked as sent; either moves it to `sent` and can be repeated (resend,
// reprint) without changing it. The PDF opens behind a 5-minute signed link, like an invoice's.
import { dec, quantityText, toAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { suppliers } from '../db/schema/payables.ts'
import { purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stores } from '../db/schema/stores.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { purchaseOrderLinkFor, readPurchaseOrderToken } from '../documents/ledger-link.ts'
import { type PurchaseOrderData, renderPurchaseOrder } from '../documents/purchase-order.ts'
import { logger } from '../observability/log.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { Access } from '../tenancy/access.ts'
import {
  findOrder,
  loadOrderHotel,
  lockOrder,
  orderLines,
  type Reader,
  requireRaise,
  requireRead,
} from './context.ts'
import {
  emailFailed,
  orderNotFound,
  orderNotSendable,
  supplierArchived,
  supplierNoEmail,
} from './errors.ts'
import { orderView } from './view.ts'

const SENDABLE = ['approved', 'sent', 'partially_received'] as const
const sendable = (status: string) => (SENDABLE as readonly string[]).includes(status)

export type SendDeps = {
  db: Pick<Database, 'select' | 'execute' | 'transaction'>
  email: EmailProvider
}

// What the PDF prints, read from the order as it is (its lines are fixed once approved).
export async function orderPdfData(
  db: Reader,
  organizationId: string,
  orderId: string,
): Promise<PurchaseOrderData | null> {
  const [row] = await db
    .select({
      order: purchaseOrders,
      hotelName: properties.name,
      addressLine1: properties.addressLine1,
      area: properties.area,
      state: properties.state,
      entityName: entities.name,
      storeName: stores.name,
      supplier: suppliers,
    })
    .from(purchaseOrders)
    .innerJoin(properties, eq(properties.id, purchaseOrders.propertyId))
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .innerJoin(stores, eq(stores.id, purchaseOrders.storeId))
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, organizationId)))
  if (!row?.order.number) return null
  const lines = await orderLines(db, orderId)
  const address = [row.addressLine1, row.area, row.state].filter(Boolean).join(', ')
  return {
    number: row.order.number,
    orderDate: row.order.orderDate,
    expectedDate: row.order.expectedDate,
    hotel: { name: row.hotelName, address: address || null, entityName: row.entityName },
    storeName: row.storeName,
    supplier: {
      name: row.supplier.name,
      contactName: row.supplier.contactName,
      phone: row.supplier.phone,
      email: row.supplier.email,
      address: row.supplier.address,
    },
    lines: lines.map((l) => ({
      name: l.itemName,
      quantity: quantityText(dec(l.quantity).toFixed(3)),
      unit: l.purchaseUnit,
      price: toAmount(l.price),
      value: toAmount(l.value),
    })),
    total: toAmount(row.order.total),
    note: row.order.note,
    raisedBy: row.order.raisedByName,
    approvedBy: row.order.approverName ?? row.order.raisedByName,
  }
}

function emailText(data: PurchaseOrderData): string {
  return [
    `Dear ${data.supplier.contactName ?? data.supplier.name},`,
    '',
    `Please find attached our purchase order ${data.number} for delivery to ${data.storeName}, ${data.hotel.name}${data.expectedDate ? ` by ${data.expectedDate}` : ''}.`,
    `Please quote ${data.number} on your delivery note and invoice.`,
    '',
    data.hotel.name,
  ].join('\n')
}

export async function sendOrder(
  deps: SendDeps,
  access: Access,
  input: { orderId: string; method: 'email' | 'print' },
) {
  requireRaise(access)
  const current = await findOrder(deps.db, access, input.orderId)
  if (!sendable(current.status)) throw orderNotSendable(current.status)
  let to: string | null = null
  if (input.method === 'email') {
    const data = await orderPdfData(deps.db, access.organizationId, current.id)
    if (!data) throw orderNotSendable(current.status)
    const [supplier] = await deps.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, current.supplierId))
    if (supplier?.archivedAt) throw supplierArchived(supplier.name)
    if (!supplier?.email) throw supplierNoEmail(data.supplier.name)
    to = supplier.email
    try {
      await deps.email.send({
        to,
        subject: `Purchase order ${data.number} from ${data.hotel.name}`,
        text: emailText(data),
        fromName: data.hotel.name,
        attachments: [{ filename: `${data.number}.pdf`, content: await renderPurchaseOrder(data) }],
      })
    } catch (error) {
      logger.warn(
        { organizationId: access.organizationId, orderId: current.id, err: error },
        'Purchase order email not sent',
      )
      throw emailFailed()
    }
  }
  await deps.db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, {
      hold: true,
      archivedToo: true,
    })
    const order = await lockOrder(tx, access.organizationId, input.orderId)
    if (!sendable(order.status)) throw orderNotSendable(order.status)
    const now = new Date()
    await tx
      .update(purchaseOrders)
      .set({
        status: order.status === 'approved' ? 'sent' : order.status,
        sentAt: now,
        sentMethod: input.method,
        sentByName: access.userName,
        version: order.version + 1,
        updatedAt: now,
      })
      .where(eq(purchaseOrders.id, order.id))
    await recordAudit(tx, access, {
      action: 'purchase_order.sent',
      entityType: 'purchase_order',
      entityId: order.id,
      propertyId: order.propertyId,
      businessDate: hotel.businessDate,
      after: {
        number: order.number,
        method: input.method,
        // Who it went to, not the address: suppliers' contacts stay out of the audit trail's words.
        emailed: to !== null,
        again: order.sentAt !== null,
      },
    })
  })
  return orderView(deps.db, access, input.orderId)
}

// The order's A4 PDF behind a 5-minute signed link (any numbered order that isn't cancelled).
export async function printLink(
  db: Reader,
  access: Access,
  secret: string | undefined,
  orderId: string,
): Promise<{ url: string }> {
  requireRead(access)
  const order = await findOrder(db, access, orderId)
  if (!order.number || order.status === 'cancelled' || order.status === 'pending_approval') {
    throw orderNotSendable(order.status)
  }
  if (!secret) throw orderNotFound()
  return { url: purchaseOrderLinkFor(secret, { organizationId: access.organizationId, orderId }) }
}

const expired = () =>
  new Response('This link has expired. Print the purchase order again from Vento.', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })

// GET /api/files/purchase-order?t=…
export async function purchaseOrderResponse(
  db: Reader,
  secret: string | undefined,
  token: string | undefined,
): Promise<Response> {
  const claims = secret && token ? readPurchaseOrderToken(secret, token) : null
  if (!claims) return expired()
  const data = await orderPdfData(db, claims.organizationId, claims.orderId)
  if (!data) return expired()
  const bytes = await renderPurchaseOrder(data)
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${data.number}.pdf"`,
      'cache-control': 'no-store',
    },
  })
}
