// Decision 0041 for orders and bills (docs/specs/stage-5-owner-skips-approval.md): the owner's order
// is approved at once with no request; the owner's bill above what was received is approved by the
// owner, self-approved and listed once even when retried; a group admin's still needs another
// approver.
import {
  type BillDetail,
  newId,
  type PurchaseOrderDetail,
  type StockItem,
  type StoreDetail,
  type UnbilledReceipt,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import { switchFeature } from '../features/switches.ts'
import { DAY } from '../ledger/testing.ts'
import { type EventRow, describe as words } from '../owner-report/words.ts'
import { type Coded, type KoraPayables, koraPayables, supplier } from '../payables/testing.ts'
import { type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const MUSA_PIN = '4417'
// A minimal JPEG (a 1×1 frame), as the phone sends.
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 5, 1, 2, 3, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff,
  0xda, 0, 3, 5, 0x11, 0x22, 0xff, 0xd9,
]).toString('base64')

type Order = PurchaseOrderDetail & Coded
type Bill = BillDetail & Coded

describe.skipIf(!url)('the owner skips approval: orders and bills', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let admin: Person
  let kitchen: StoreDetail
  let fish: { id: string }
  let order: PurchaseOrderDetail

  const requestsFor = (actionKey: string) =>
    t.db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.organizationId, k.orgId), eq(approvals.actionKey, actionKey)))

  // One carton of tilapia received on the owner's order: a ₦50,000.00 goods received note.
  async function receiveOne(): Promise<UnbilledReceipt> {
    const line = order.lines[0]
    const got = await t.rpc<Order>(k.storekeeper.cookie, 'purchaseOrders/receive', {
      orderId: order.id,
      lines: [{ orderLineId: line?.id, quantity: '1' }],
      photo: { contentType: 'image/jpeg', data: JPEG },
      pin: MUSA_PIN,
      idempotencyKey: newId(),
    })
    if (got.status !== 200) throw new Error(`receive failed: ${got.data.message}`)
    order = got.data
    const listed = await t.rpc<{ items: UnbilledReceipt[] }>(k.owner.cookie, 'bills/receipts', {
      propertyId: k.vi.id,
    })
    // The one before is billed by then: one receipt waits.
    const [receipt] = listed.data.items
    if (!receipt) throw new Error('no receipt')
    return receipt
  }

  const billFor = (who: Person, receipt: UnbilledReceipt, invoice: string, amount: string) =>
    t.rpc<Bill>(who.cookie, 'bills/createFromReceipt', {
      goodsReceiptId: receipt.id,
      supplierInvoiceNumber: invoice,
      billDate: DAY,
      lines: receipt.lines.map((l) => ({ receiptLineId: l.id, amount })),
      idempotencyKey: newId(),
    })

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Owner tests' })
    const pin = await t.rpc(k.storekeeper.cookie, 'pins/set', { pin: MUSA_PIN, password: PASSWORD })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
    admin = await person(t, k.orgId, 'Ngozi Obi', 'group_admin')
    kitchen = (
      await t.rpc<StoreDetail>(k.storekeeper.cookie, 'stores/create', {
        propertyId: k.vi.id,
        name: 'Kitchen store',
        kind: 'kitchen',
      })
    ).data
    const tilapia = await t.rpc<StockItem & Coded>(k.storekeeper.cookie, 'stores/createItem', {
      name: 'Tilapia (whole)',
      category: 'food',
      purchaseUnit: 'carton',
      issueUnit: 'kg',
      perPurchase: '10',
    })
    kitchen = (
      await t.rpc<StoreDetail>(k.storekeeper.cookie, 'stores/addItem', {
        storeId: kitchen.id,
        itemId: tilapia.data.id,
        par: '40',
        reorder: '12',
      })
    ).data
    fish = await supplier(t, k.finance, { name: 'Bariga Fresh Fish Ltd' })
  })

  it("approves the owner's order at once, with no request", async () => {
    const made = await t.rpc<Order>(k.owner.cookie, 'purchaseOrders/create', {
      propertyId: k.vi.id,
      storeId: kitchen.id,
      supplierId: fish.id,
      expectedDate: DAY,
      lines: [{ storeItemId: kitchen.lines[0]?.storeItemId, quantity: '3', price: '50000' }],
      idempotencyKey: newId(),
    })
    expect(made.status).toBe(200)
    const sent = await t.rpc<Order>(k.owner.cookie, 'purchaseOrders/submit', {
      orderId: made.data.id,
      version: made.data.version,
      idempotencyKey: newId(),
    })
    expect(sent.data.status).toBe('approved')
    expect(await requestsFor(made.data.id)).toHaveLength(0)
    order = sent.data
  })

  it("approves the owner's bill above what was received, self-approved, once", async () => {
    const receipt = await receiveOne()
    const bill = await billFor(k.owner, receipt, 'BFF-3001', '62000')
    expect(bill.data.overOrder).toBe('12000.00')
    expect(bill.data.can).toMatchObject({ approve: true, submit: false })
    const body = { billId: bill.data.id, version: bill.data.version }
    const approved = await t.rpc<Bill>(k.owner.cookie, 'bills/approve', body)
    expect(approved.data).toMatchObject({ status: 'approved', approvedByName: 'Adaeze Okafor' })
    expect(await requestsFor(bill.data.id)).toHaveLength(0)
    const [event] = await auditFor(t, k.orgId, 'bill.approved', bill.data.id)
    expect(event?.after).toMatchObject({
      exception: 'bill_over_order',
      selfApproved: true,
      approval: 'self-approved by the owner',
    })
    // Pressed again: refused as already approved, nothing posted or listed twice. The bill's own
    // "above what was received" line says who approved it, so it gets no second line.
    expect((await t.rpc<Bill>(k.owner.cookie, 'bills/approve', body)).status).not.toBe(200)
    expect(await auditFor(t, k.orgId, 'bill.approved', bill.data.id)).toHaveLength(1)
    expect(await auditFor(t, k.orgId, 'approval.self_approved', bill.data.id)).toHaveLength(0)
    const line: EventRow = {
      id: event?.id ?? '',
      action: 'bill.approved',
      actorName: 'Adaeze Okafor',
      reason: null,
      after: (event?.after ?? {}) as Record<string, unknown>,
      createdAt: new Date(),
      approverName: null,
      reservationId: null,
      drawerName: null,
    }
    expect(words('bill_over_order', line)).toMatchObject({
      title:
        'Bariga Fresh Fish Ltd · BFF-3001 · ₦12,000.00 above what was received · self-approved by the owner',
      by: 'Adaeze Okafor',
      approvedBy: null,
    })
  })

  it("still needs another approver for a group admin's bill above what was received", async () => {
    const receipt = await receiveOne()
    const bill = await billFor(admin, receipt, 'BFF-3002', '62000')
    expect(bill.data.can).toMatchObject({ approve: false, submit: true })
    const own = await t.rpc<Coded>(admin.cookie, 'bills/approve', {
      billId: bill.data.id,
      version: bill.data.version,
    })
    expect(own.data.data?.code).toBe('OVER_ORDER_NEEDS_ANOTHER')
    expect(await auditFor(t, k.orgId, 'approval.self_approved', bill.data.id)).toHaveLength(0)
  })
})
