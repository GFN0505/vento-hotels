// The demo's purchase order (spec: stage-5-purchase-orders.md, "Demo seed"), made up, through the
// services the screens use: Musa Danladi (storekeeper) adds croaker to Victoria Island's Kitchen
// store and orders tilapia and croaker from Bariga Fresh Fish Ltd (PO-VI-0001, ₦260,000.00, above
// his limit); Tunde approves it from the inbox with his PIN and marks it sent; Musa receives the
// croaker at the gate with a delivery note photo (GRN-VI-0001, ₦110,000.00: Dr 1310 Food stock,
// Cr 2030 Goods received not invoiced). The tilapia is still to come, for the receiving walkthrough.
import { newId } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { approveRequest, requestApproval } from '../approvals/service.ts'
import type { Database } from '../db/client.ts'
import { suppliers } from '../db/schema/payables.ts'
import { purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stores } from '../db/schema/stores.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { createOrder, submitOrder } from '../purchase-orders/orders.ts'
import { receiveGoods } from '../purchase-orders/receive.ts'
import { sendOrder } from '../purchase-orders/send.ts'
import { storeDetail } from '../stores/read.ts'
import { addItem, createItem } from '../stores/setup.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type PurchaseOrdersSeedContext = {
  vi: string
  musa: Access
  musaPin: string
  tunde: Access
  tundePin: string
}

export type PendingPhoto = { key: string; bytes: Uint8Array; type: string }

// A minimal JPEG (a 1×1 frame): the demo's delivery note photo.
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
]
const DELIVERY_NOTE = Buffer.from([
  0xff,
  0xd8,
  ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
  ...segment(0xda, [5]),
  0x11,
  0x22,
  0xff,
  0xd9,
]).toString('base64')

// Holds the photo the receipt stores, to write to the private bucket after the seed's transaction.
function holding(photos: PendingPhoto[]): StorageProvider {
  const nothing = () => Promise.reject(new Error('Not during the seed'))
  return {
    put: async (key: string, bytes: Uint8Array, type: string) => {
      photos.push({ key, bytes, type })
    },
    delete: async (key: string) => {
      photos.splice(
        photos.findIndex((p) => p.key === key),
        1,
      )
    },
    signedUpload: nothing,
    signedDownload: nothing,
    read: nothing,
  } as unknown as StorageProvider
}

export async function seedPurchaseOrders(
  tx: Tx,
  context: PurchaseOrdersSeedContext,
): Promise<{ lines: string[]; photos: PendingPhoto[] }> {
  const { musa, tunde } = context
  const [kitchen] = await tx
    .select({ id: stores.id })
    .from(stores)
    .where(
      and(
        eq(stores.propertyId, context.vi),
        eq(stores.name, 'Kitchen store'),
        isNull(stores.archivedAt),
      ),
    )
  if (!kitchen) throw new Error('The purchase order demo needs the Kitchen store')
  const [bariga] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      and(
        eq(suppliers.organizationId, musa.organizationId),
        eq(suppliers.name, 'Bariga Fresh Fish Ltd'),
      ),
    )
  if (!bariga) throw new Error('The purchase order demo needs Bariga Fresh Fish Ltd')
  // Croaker joins the Kitchen store, nothing on hand yet.
  const croaker = await createItem(db(tx), musa, {
    name: 'Croaker (whole)',
    category: 'food',
    purchaseUnit: 'carton',
    issueUnit: 'kg',
    perPurchase: '10.000',
  })
  await addItem(db(tx), musa, {
    storeId: kitchen.id,
    itemId: croaker.id,
    par: '30.000',
    reorder: '10.000',
  })
  const detail = await storeDetail(db(tx), musa, kitchen.id)
  const storeItem = (name: string) => {
    const found = detail.lines.find((l) => l.name === name)
    if (!found) throw new Error(`The demo kitchen needs ${name}`)
    return found.storeItemId
  }
  const raised = await createOrder(db(tx), musa, {
    propertyId: context.vi,
    storeId: kitchen.id,
    supplierId: bariga.id,
    note: 'Deliver to the back gate before 10am.',
    lines: [
      { storeItemId: storeItem('Tilapia (whole)'), quantity: '3', price: '50000' },
      { storeItemId: storeItem('Croaker (whole)'), quantity: '2', price: '55000' },
    ],
    idempotencyKey: newId(),
  })
  const waiting = await submitOrder(
    db(tx),
    musa,
    { orderId: raised.id, version: raised.version, idempotencyKey: newId() },
    (inner, orderId, approverMemberId, idempotencyKey) =>
      requestApproval(
        inner as unknown as Database,
        musa,
        { kind: 'purchase_order', order: { orderId }, approverMemberId, idempotencyKey },
        null,
      ),
  )
  const [asked] = await tx
    .select({ id: purchaseOrders.approvalId })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, waiting.id))
  if (!asked?.id) throw new Error('The demo order should wait for Tunde')
  await approveRequest(db(tx), tunde, { id: asked.id, pin: context.tundePin })
  await sendOrder({ db: db(tx), email: { send: async () => undefined } }, tunde, {
    orderId: raised.id,
    method: 'print',
  })
  const photos: PendingPhoto[] = []
  const order = await receiveGoods({ db: db(tx), privateStorage: holding(photos) }, musa, {
    orderId: raised.id,
    lines: waiting.lines
      .filter((l) => l.name === 'Croaker (whole)')
      .map((l) => ({ orderLineId: l.id, quantity: '2' })),
    photo: { contentType: 'image/jpeg', data: DELIVERY_NOTE },
    deliveryNote: 'BFF-DN-4471',
    pin: context.musaPin,
    idempotencyKey: newId(),
  })
  if (order.status !== 'partially_received')
    throw new Error('The demo order should be part received')
  return {
    lines: [
      `Purchase orders (Musa): ${order.number} to Bariga Fresh Fish, approved by Tunde and sent; croaker received on ${order.receipts[0]?.number} (₦110,000.00), 3 cartons of tilapia still to come. Receive them at the gate on a phone (PIN ${context.musaPin})`,
      `Bills (Kunle): New bill › Against a receipt lists ${order.receipts[0]?.number}`,
    ],
    photos,
  }
}

export async function writeReceiptPhotos(
  storage: StorageProvider | undefined,
  photos: PendingPhoto[],
) {
  if (!storage) return
  for (const photo of photos) await storage.put(photo.key, photo.bytes, photo.type)
}
