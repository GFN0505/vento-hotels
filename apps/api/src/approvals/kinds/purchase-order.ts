// Stage 5 brick 10's approval kind `purchase_order` (spec: "Statuses", plan ⚑ 10): an order above
// its raiser's `purchase_order.approve` limit (or raised by someone without one, like the
// storekeeper) is asked of one approver at the order's hotel whose limit covers the total (the GM,
// then finance, the group admin, the owner), never the raiser. Asked by Submit in the same
// transaction, answered in the approver's inbox with their PIN; the limit and the order are checked
// again at the yes. It waits JOURNAL_APPROVAL_DAYS like a bill, then the order is a draft again.
import {
  dec,
  type FolioApprovalSubject,
  formatMoney,
  type Permission,
  quantityText,
  roleLabel,
  toAmount,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { suppliers } from '../../db/schema/payables.ts'
import { stores } from '../../db/schema/stores.ts'
import { properties } from '../../db/schema/tenancy.ts'
import {
  approveLimitOf,
  findOrder,
  type OrderLineRow,
  orderLines,
  requireRaise,
} from '../../purchase-orders/context.ts'
import { orderChanged, orderNotFound } from '../../purchase-orders/errors.ts'
import { orderBinding } from '../../purchase-orders/orders.ts'
import type { Access } from '../../tenancy/access.ts'
import { journalExpiry } from './manual-journal.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

// Spelled out rather than read from purchase-orders/orders.ts: approvals and orders import each
// other, and this object is built while that module may still be loading.
export const PURCHASE_ORDER = {
  kind: 'purchase_order',
  permission: 'purchase_order.approve' satisfies Permission as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedPurchaseOrder = {
  kind: 'purchase_order'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'credit'
  excluded: string | null
  expiresAt: Date
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "Tilapia (whole) 3 carton @ ₦50,000.00 · Croaker (whole) 2 carton @ ₦55,000.00"
export function orderLinesInWords(lines: OrderLineRow[]): string {
  const shown = lines
    .slice(0, 5)
    .map(
      (l) =>
        `${l.itemName} ${quantityText(dec(l.quantity).toFixed(3))} ${l.purchaseUnit} @ ${naira(toAmount(l.price))}`,
    )
  const more = lines.length - shown.length
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join(' · ')
}

export async function evaluatePurchaseOrder(
  db: Reader,
  access: Access,
  target: { orderId: string },
  context: Context,
): Promise<EvaluatedPurchaseOrder> {
  requireRaise(access)
  const order = await findOrder(db, access, target.orderId)
  // Asked once per submit, by the raiser, before the request is recorded on the order.
  if (order.status !== 'pending_approval' || order.approvalId) throw orderChanged()
  if (order.raisedByMemberId !== access.memberId) throw orderNotFound()
  const [about] = await db
    .select({
      supplierName: suppliers.name,
      storeName: stores.name,
      hotelId: properties.id,
      hotelName: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
    })
    .from(stores)
    .innerJoin(properties, eq(properties.id, stores.propertyId))
    .innerJoin(suppliers, eq(suppliers.id, order.supplierId))
    .where(eq(stores.id, order.storeId))
  if (!about) throw orderNotFound()
  const lines = await orderLines(db, order.id)
  const total = toAmount(order.total)
  const limit = approveLimitOf(access)
  return {
    kind: 'purchase_order',
    permission: PURCHASE_ORDER.permission,
    hotel: {
      id: about.hotelId,
      name: about.hotelName,
      businessDate: about.businessDate,
      timeZone: about.timeZone,
    },
    value: total,
    bindingHash: orderBinding(order, lines),
    subject: {
      folioAction: 'purchase_order',
      hotelName: about.hotelName,
      guestName: about.supplierName,
      reservationNumber: order.number ?? 'Purchase order',
      roomNumber: null,
      folioLabel: about.storeName,
      amount: total,
      what: lines[0]?.itemName ?? 'Purchase order',
      detail: orderLinesInWords(lines),
      correction: false,
      reason: order.note,
      requesterName: access.userName,
      requesterRole: roleLabel(access.role).toLowerCase(),
      requesterLimit: limit,
      deviceName: context.deviceName,
    },
    actionKey: order.id,
    requesterLimit: limit,
    order: 'credit',
    excluded: order.raisedByMemberId,
    expiresAt: journalExpiry(context.now),
  }
}
