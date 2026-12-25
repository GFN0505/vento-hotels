// Sending an order (spec: "Send"): an approved order is emailed as its A4 PDF to the supplier's
// email, or printed and marked as sent; either moves it to `sent` and can be repeated (resend,
// reprint) without changing it. The PDF opens behind a 5-minute signed link, like an invoice's.
import { dec, type PurchaseOrderStatus, quantityText, toAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { suppliers } from '../db/schema/payables.ts'
import { purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stores } from '../db/schema/stores.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { purchaseOrderLinkFor, readPurchaseOrderToken } from '../documents/ledger-link.ts'
import { type PurchaseOrderData, renderPurchaseOrder } from '../documents/purchase-order.ts'
import { companyBrand, type HotelBrand, hotelBrand } from '../email/brand.ts'
import { purchaseOrderEmail } from '../email/hotel-ops.ts'
import { logger } from '../observability/log.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { Access } from '../tenancy/access.ts'
import { fromHotel } from '../tenancy/email-sender.ts'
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
// Only an approved order is a purchase order a supplier may see: a numbered draft (declined,
// withdrawn, expired) or a cancelled one never prints.
const PRINTABLE = ['approved', 'sent', 'partially_received', 'received', 'closed'] as const
const printable = (status: string) => (PRINTABLE as readonly string[]).includes(status)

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
  if (!row?.order.number || !printable(row.order.status)) return null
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
      // Whole, unlike the app's supplier list (privacy gaps): the order goes to the supplier itself.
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
    approvedBy: row.order.approvedAt ? row.order.approverName : null,
  }
}

// The order's hotel's own sender (decision 0049), booking site or not. Read in this group only,
// from the order, never from input.
async function senderOf(db: Reader, organizationId: string, orderId: string) {
  const [row] = await db
    .select({
      name: properties.name,
      emailSender: properties.emailSender,
      emailFromAddress: properties.emailFromAddress,
    })
    .from(purchaseOrders)
    .innerJoin(
      properties,
      and(
        eq(properties.organizationId, purchaseOrders.organizationId),
        eq(properties.id, purchaseOrders.propertyId),
      ),
    )
    .where(and(eq(purchaseOrders.id, orderId), eq(purchaseOrders.organizationId, organizationId)))
  return row ?? null
}

// The supplier's email in the hotel's look (read before the send's transaction, so a failed read
// only costs the look); the words as before, the date written out.
function orderEmail(brand: HotelBrand | null, data: PurchaseOrderData) {
  const look = brand ?? companyBrand(data.hotel.name, { address: data.hotel.address })
  return purchaseOrderEmail({
    brand: look,
    number: data.number,
    supplierName: data.supplier.name,
    contactName: data.supplier.contactName,
    storeName: data.storeName,
    hotelName: data.hotel.name,
    orderDate: data.orderDate,
    expectedDate: data.expectedDate,
    total: data.total,
    lineCount: data.lines.length,
  })
}

async function emailOrder(
  tx: Reader,
  email: EmailProvider,
  brand: HotelBrand | null,
  access: Access,
  order: { id: string; status: PurchaseOrderStatus; supplierId: string },
): Promise<string> {
  const data = await orderPdfData(tx, access.organizationId, order.id)
  if (!data) throw orderNotSendable(order.status)
  const [supplier] = await tx
    .select()
    .from(suppliers)
    .where(
      and(eq(suppliers.id, order.supplierId), eq(suppliers.organizationId, access.organizationId)),
    )
  if (supplier?.archivedAt) throw supplierArchived(supplier.name)
  if (!supplier?.email) throw supplierNoEmail(data.supplier.name)
  const sender = await senderOf(tx, access.organizationId, order.id)
  try {
    await email.send({
      to: supplier.email,
      ...orderEmail(brand, data),
      fromName: data.hotel.name,
      ...(sender ? fromHotel(sender) : {}),
      attachments: [{ filename: `${data.number}.pdf`, content: await renderPurchaseOrder(data) }],
    })
  } catch (error) {
    logger.warn(
      { organizationId: access.organizationId, orderId: order.id, err: error },
      'Purchase order email not sent',
    )
    throw emailFailed()
  }
  return supplier.email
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
  const brand =
    input.method === 'email'
      ? await hotelBrand(deps.db, access.organizationId, current.propertyId).catch(() => null)
      : null
  await deps.db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, {
      hold: true,
      archivedToo: true,
    })
    // The order stays locked while the email goes, so a cancel can't slip in between the check
    // and the send; a failed email rolls the whole send back.
    const order = await lockOrder(tx, access.organizationId, input.orderId)
    if (!sendable(order.status)) throw orderNotSendable(order.status)
    if (input.method === 'email') to = await emailOrder(tx, deps.email, brand, access, order)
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

// The order's A4 PDF behind a 5-minute signed link (approved onwards; the file route re-checks).
export async function printLink(
  db: Reader,
  access: Access,
  secret: string | undefined,
  orderId: string,
): Promise<{ url: string }> {
  requireRead(access)
  const order = await findOrder(db, access, orderId)
  if (!order.number || !printable(order.status)) throw orderNotSendable(order.status)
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
