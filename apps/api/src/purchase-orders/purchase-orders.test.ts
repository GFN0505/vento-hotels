// Stage 5 brick 10 (docs/specs/stage-5-purchase-orders.md, "Tests"): draft, submit within and
// above the limit, approval by another (never the raiser), the limit re-checked, decline, expiry,
// cancel; send by email and print; receive part and full; over-receipt needs a reason and raises
// received_over_order; average cost for Q₀ > 0, Q₀ = 0 and Q₀ < 0 with its revaluation; the receipt
// journal; two receipts at once; close; a bill against a GRN posts Dr GRNI and the difference,
// bill_over_order needs another approver, one bill per GRN, a billed received order closes itself;
// a receipt without a journal bills to stock; GRNI is a control account; print and send refused
// before approval or once cancelled; a receive replay and a key reused by another person; property
// scoping and another group.
import {
  type ApprovalView,
  type BillDetail,
  newId,
  type PurchaseOrderDetail,
  type PurchaseOrderList,
  type StockItem,
  type StoreDetail,
  type UnbilledReceipt,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { expireApprovals } from '../approvals/expire.ts'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { stockMovements, storeItems } from '../db/schema/stores.ts'
import { switchFeature } from '../features/switches.ts'
import { DAY, draft, PINS } from '../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables, supplier } from '../payables/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const MUSA_PIN = '4417'

// A minimal JPEG (a 1×1 frame), as the phone sends.
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
]
const JPEG = Buffer.from([
  0xff,
  0xd8,
  ...segment(0xe0, [1, 2, 3]),
  ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
  ...segment(0xda, [5]),
  0x11,
  0x22,
  0xff,
  0xd9,
]).toString('base64')
const PHOTO = { contentType: 'image/jpeg', data: JPEG }

type Order = PurchaseOrderDetail & Coded

describe.skipIf(!url)('purchase orders and receiving', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let kitchen: StoreDetail
  let fish: { id: string }
  let quiet: { id: string }
  const items: Record<string, StockItem> = {}

  const line = (store: StoreDetail, name: string) => {
    const found = store.lines.find((l) => l.name === name)
    if (!found) throw new Error(`no line ${name}`)
    return found
  }
  const asGm = async (storeId: string) =>
    (await t.rpc<StoreDetail>(k.gm.cookie, 'stores/get', { storeId })).data
  const orderLine = (order: PurchaseOrderDetail, name: string) => {
    const found = order.lines.find((l) => l.name === name)
    if (!found) throw new Error(`no order line ${name}`)
    return found
  }

  async function journalLines(number: string | null) {
    const rows = await t.db
      .select({
        number: ledgerAccounts.number,
        debit: ledgerJournalLines.debit,
        credit: ledgerJournalLines.credit,
        department: ledgerJournalLines.department,
      })
      .from(ledgerJournalLines)
      .innerJoin(ledgerJournals, eq(ledgerJournals.id, ledgerJournalLines.journalId))
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
      .where(
        and(eq(ledgerJournals.organizationId, k.orgId), eq(ledgerJournals.number, number ?? '')),
      )
      .orderBy(asc(ledgerJournalLines.lineNo))
    return rows.map((r) => [r.number, r.debit, r.credit, r.department])
  }

  async function approvalOf(orderId: string): Promise<string> {
    const rows = await t.db.execute<{ id: string }>(sql`
      select approval_id as id from purchase_orders
      where organization_id = ${k.orgId}::uuid and id = ${orderId}::uuid`)
    return rows.rows[0]?.id ?? ''
  }

  const raise = (
    who: Person,
    lines: Record<string, [string, string]>,
    extra: Record<string, unknown> = {},
  ) =>
    t.rpc<Order>(who.cookie, 'purchaseOrders/create', {
      propertyId: k.vi.id,
      storeId: kitchen.id,
      supplierId: fish.id,
      expectedDate: DAY,
      lines: Object.entries(lines).map(([name, [quantity, price]]) => ({
        storeItemId: line(kitchen, name).storeItemId,
        quantity,
        price,
      })),
      idempotencyKey: newId(),
      ...extra,
    })
  const submit = (who: Person, order: PurchaseOrderDetail, key = newId()) =>
    t.rpc<Order>(who.cookie, 'purchaseOrders/submit', {
      orderId: order.id,
      version: order.version,
      idempotencyKey: key,
    })
  const get = (who: Person, orderId: string) =>
    t.rpc<Order>(who.cookie, 'purchaseOrders/get', { orderId })
  const receive = (
    order: PurchaseOrderDetail,
    lines: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) =>
    t.rpc<Order>(k.storekeeper.cookie, 'purchaseOrders/receive', {
      orderId: order.id,
      lines: Object.entries(lines).map(([name, quantity]) => ({
        orderLineId: orderLine(order, name).id,
        quantity,
      })),
      photo: PHOTO,
      pin: MUSA_PIN,
      idempotencyKey: newId(),
      ...extra,
    })
  const approveInbox = (who: Person, approvalId: string, pin: string) =>
    t.rpc<ApprovalView & Coded>(who.cookie, 'approvals/approve', { id: approvalId, pin })

  // An approved order, raised by the storekeeper and approved by the GM in the inbox.
  async function approvedOrder(lines: Record<string, [string, string]>) {
    const made = await raise(k.storekeeper, lines)
    const sent = await submit(k.storekeeper, made.data)
    expect(sent.data.status).toBe('pending_approval')
    const yes = await approveInbox(k.gm, await approvalOf(made.data.id), PINS.tunde)
    expect(yes.status).toBe(200)
    return (await get(k.storekeeper, made.data.id)).data
  }

  async function item(name: string, category: string, issueUnit: string, perPurchase: string) {
    const made = await t.rpc<StockItem & Coded>(k.storekeeper.cookie, 'stores/createItem', {
      name,
      category,
      purchaseUnit: 'carton',
      issueUnit,
      perPurchase,
    })
    if (made.status !== 200) throw new Error(`item failed: ${made.data.message}`)
    items[name] = made.data
  }

  async function add(name: string, opening?: [string, string]) {
    const added = await t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/addItem', {
      storeId: kitchen.id,
      itemId: items[name]?.id,
      par: '40',
      reorder: '12',
    })
    if (added.status !== 200) throw new Error(`add failed: ${added.data.message}`)
    kitchen = added.data
    if (!opening) return
    const opened = await t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/setOpening', {
      storeItemId: line(kitchen, name).storeItemId,
      quantity: opening[0],
      unitCost: opening[1],
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${opened.data.message}`)
    kitchen = opened.data
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'PO tests' })
    const pin = await t.rpc(k.storekeeper.cookie, 'pins/set', { pin: MUSA_PIN, password: PASSWORD })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
    const store = await t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/create', {
      propertyId: k.vi.id,
      name: 'Kitchen store',
      kind: 'kitchen',
    })
    kitchen = store.data
    await item('Tilapia (whole)', 'food', 'kg', '10')
    await item('Croaker (whole)', 'food', 'kg', '10')
    await item('Palm oil', 'food', 'litre', '25')
    await item('Pepper (bag)', 'food', 'bag', '1')
    await add('Tilapia (whole)', ['25', '4800'])
    await add('Croaker (whole)')
    await add('Palm oil')
    await add('Pepper (bag)')
    fish = await supplier(t, k.finance, {
      name: 'Bariga Fresh Fish Ltd',
      email: 'orders@bariga-fish.example.test',
    })
    quiet = await supplier(t, k.finance, { name: 'Mile 12 Traders' })
  })

  let po: PurchaseOrderDetail

  describe('raising and approving', () => {
    it('keeps a draft with its lines and total, and refuses an empty one', async () => {
      const empty = await t.rpc<Coded>(k.storekeeper.cookie, 'purchaseOrders/create', {
        propertyId: k.vi.id,
        storeId: kitchen.id,
        supplierId: fish.id,
        lines: [],
        idempotencyKey: newId(),
      })
      expect(empty.status).toBe(400)
      expect(JSON.stringify(empty.data)).toMatch(/Add at least one item\./)
      const made = await raise(k.storekeeper, {
        'Tilapia (whole)': ['3', '50000'],
        'Croaker (whole)': ['2', '55000'],
      })
      expect(made.status).toBe(200)
      po = made.data
      expect(po).toMatchObject({ status: 'draft', number: null, total: '260000.00' })
      expect(orderLine(po, 'Tilapia (whole)')).toMatchObject({
        quantity: '3.000',
        price: '50000.00',
        value: '150000.00',
        purchaseUnit: 'carton',
      })
      expect(await auditFor(t, k.orgId, 'purchase_order.created', po.id)).toHaveLength(1)
      // Only the raiser changes a draft.
      const other = await t.rpc<Coded>(k.gm.cookie, 'purchaseOrders/update', {
        orderId: po.id,
        version: po.version,
        propertyId: k.vi.id,
        storeId: kitchen.id,
        supplierId: fish.id,
        lines: [
          { storeItemId: line(kitchen, 'Tilapia (whole)').storeItemId, quantity: '1', price: '1' },
        ],
      })
      expect(other.status).toBe(403)
    })

    it('rounds a line once to kobo', async () => {
      const made = await raise(k.storekeeper, { 'Pepper (bag)': ['1.333', '1000.005'] })
      expect(made.status).toBe(400)
      const ok = await raise(k.storekeeper, { 'Pepper (bag)': ['1.333', '1000.01'] })
      // 1.333 × 1,000.01 = 1,333.01333 → 1,333.01
      expect(ok.data.total).toBe('1333.01')
      await t.rpc(k.storekeeper.cookie, 'purchaseOrders/cancel', {
        orderId: ok.data.id,
        reason: 'Typed by mistake',
      })
    })

    it('goes to the GM above the raiser’s limit, numbered, never approved by the raiser', async () => {
      const sent = await submit(k.storekeeper, po)
      expect(sent.status).toBe(200)
      expect(sent.data).toMatchObject({
        status: 'pending_approval',
        number: 'PO-VIC-0001',
        approval: { approverName: 'Tunde Bello' },
      })
      // A double tap returns the same order.
      expect((await submit(k.storekeeper, po)).data.status).toBe('pending_approval')
      const own = await approveInbox(k.storekeeper, await approvalOf(po.id), MUSA_PIN)
      expect(own.status).not.toBe(200)
    })

    it('re-checks the approver’s limit at the yes', async () => {
      const limit = (value: string) =>
        t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'general_manager',
          permission: 'purchase_order.approve',
          allowed: true,
          limit: value,
          reason: 'Tighter this week',
        })
      await limit('100000')
      const yes = await approveInbox(k.gm, await approvalOf(po.id), PINS.tunde)
      await limit('500000')
      expect(yes.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')
      expect((await get(k.storekeeper, po.id)).data.status).toBe('pending_approval')
    })

    it('a decline returns it to draft with the comment, and the GM approves it next time', async () => {
      const no = await t.rpc<ApprovalView>(k.gm.cookie, 'approvals/decline', {
        id: await approvalOf(po.id),
        comment: 'Croaker is ₦52,000 at Bariga this week',
      })
      expect(no.status).toBe(200)
      const back = (await get(k.storekeeper, po.id)).data
      expect(back).toMatchObject({
        status: 'draft',
        number: 'PO-VIC-0001',
        declined: { byName: 'Tunde Bello', comment: 'Croaker is ₦52,000 at Bariga this week' },
      })
      expect(await auditFor(t, k.orgId, 'purchase_order.declined', po.id)).toHaveLength(1)
      const again = await submit(k.storekeeper, back)
      expect(again.data.number).toBe('PO-VIC-0001')
      const yes = await approveInbox(k.gm, await approvalOf(po.id), PINS.tunde)
      expect(yes.status).toBe(200)
      po = (await get(k.storekeeper, po.id)).data
      expect(po).toMatchObject({ status: 'approved', approvedByName: 'Tunde Bello' })
      const [approved] = await auditFor(t, k.orgId, 'purchase_order.approved', po.id)
      expect(approved?.approverMemberId).toBe(k.gm.memberId)
    })

    it('never approves the raiser’s own order: within the GM’s limit or above it, finance is asked', async () => {
      // D42: nobody approves their own order (only the owner self-approves).
      const small = await raise(k.gm, { 'Palm oil': ['2', '45000'] })
      const done = await submit(k.gm, small.data)
      expect(done.data).toMatchObject({
        status: 'pending_approval',
        approval: { approverName: 'Kunle Ade' },
      })
      expect(await auditFor(t, k.orgId, 'purchase_order.approved', small.data.id)).toHaveLength(0)
      const [submitted] = await auditFor(t, k.orgId, 'purchase_order.submitted', small.data.id)
      expect(submitted?.after).toMatchObject({ withinLimit: false })
      const big = await raise(k.gm, { 'Palm oil': ['20', '45000'] })
      const waiting = await submit(k.gm, big.data)
      expect(waiting.data).toMatchObject({
        status: 'pending_approval',
        approval: { approverName: 'Kunle Ade' },
      })
      const own = await approveInbox(k.gm, await approvalOf(big.data.id), PINS.tunde)
      expect(own.status).not.toBe(200)
      for (const id of [small.data.id, big.data.id]) {
        const cancelled = await t.rpc<Order>(k.gm.cookie, 'purchaseOrders/cancel', {
          orderId: id,
          reason: 'Ordered from the market instead',
        })
        expect(cancelled.data.status).toBe('cancelled')
      }
      const [withdrawn] = await auditFor(t, k.orgId, 'approval.cancelled')
      expect(withdrawn?.reason).toBe('Order cancelled')
    })

    it('approves the owner’s own order at once, self-approved and on the owner’s report', async () => {
      const mine = await raise(k.owner, { 'Palm oil': ['1', '45000'] })
      const done = await submit(k.owner, mine.data)
      expect(done.data).toMatchObject({ status: 'approved', approvedByName: 'Adaeze Okafor' })
      const [approved] = await auditFor(t, k.orgId, 'purchase_order.approved', mine.data.id)
      expect(approved?.after).toMatchObject({ selfApproved: true })
      const [listed] = await auditFor(t, k.orgId, 'approval.self_approved', mine.data.id)
      expect(listed?.after).toMatchObject({
        kind: 'purchase_order',
        exception: 'owner_self_approved',
      })
      const cancelled = await t.rpc<Order>(k.owner.cookie, 'purchaseOrders/cancel', {
        orderId: mine.data.id,
        reason: 'Ordered from the market instead',
      })
      expect(cancelled.data.status).toBe('cancelled')
    })

    it('an expired request makes the order a draft again', async () => {
      const made = await raise(k.storekeeper, { 'Pepper (bag)': ['4', '9000'] })
      await submit(k.storekeeper, made.data)
      await t.db.execute(sql`
        update approvals set expires_at = now() - interval '1 minute'
        where organization_id = ${k.orgId}::uuid and id = ${await approvalOf(made.data.id)}::uuid`)
      await expireApprovals(t.db)
      const after = (await get(k.storekeeper, made.data.id)).data
      expect(after.status).toBe('draft')
      const [event] = await auditFor(t, k.orgId, 'purchase_order.changed', made.data.id)
      expect(event?.reason).toBe('Approval expired')
      await t.rpc(k.storekeeper.cookie, 'purchaseOrders/cancel', {
        orderId: made.data.id,
        reason: 'Not needed',
      })
    })
  })

  describe('sending', () => {
    it('emails the PDF to the supplier, and Mark as sent can be repeated', async () => {
      const before = t.email.sent.length
      const sent = await t.rpc<Order>(k.storekeeper.cookie, 'purchaseOrders/send', {
        orderId: po.id,
        method: 'email',
      })
      expect(sent.status).toBe(200)
      expect(sent.data.status).toBe('sent')
      const mail = t.email.sent.at(-1)
      expect(t.email.sent.length).toBe(before + 1)
      expect(mail?.to).toBe('orders@bariga-fish.example.test')
      expect(mail?.subject).toBe('Purchase order PO-VIC-0001 from Kora Victoria Island')
      // No booking site at this hotel here: still its own name and address (decision 0049).
      expect(mail?.fromName).toBe('Kora Victoria Island')
      expect(mail?.fromLocalPart).toMatch(/^kora-victoria-island(-\d+)?$/)
      expect(
        Buffer.from(mail?.attachments?.[0]?.content ?? [])
          .subarray(0, 4)
          .toString(),
      ).toBe('%PDF')
      const link = await t.rpc<{ url: string }>(k.storekeeper.cookie, 'purchaseOrders/printLink', {
        orderId: po.id,
      })
      expect(link.data.url).toMatch(/^\/api\/files\/purchase-order\?t=/)
      const file = await t.app.request(link.data.url)
      expect(file.headers.get('content-type')).toBe('application/pdf')
      const again = await t.rpc<Order>(k.storekeeper.cookie, 'purchaseOrders/send', {
        orderId: po.id,
        method: 'print',
      })
      expect(again.data).toMatchObject({ status: 'sent', sent: { method: 'print' } })
      expect(await auditFor(t, k.orgId, 'purchase_order.sent', po.id)).toHaveLength(2)
      po = again.data
    })

    it('refuses email to a supplier with none', async () => {
      const made = await raise(
        k.storekeeper,
        { 'Pepper (bag)': ['1', '9000'] },
        { supplierId: quiet.id },
      )
      await submit(k.storekeeper, made.data)
      expect((await approveInbox(k.gm, await approvalOf(made.data.id), PINS.tunde)).status).toBe(
        200,
      )
      const done = await get(k.gm, made.data.id)
      const refused = await t.rpc<Coded>(k.gm.cookie, 'purchaseOrders/send', {
        orderId: done.data.id,
        method: 'email',
      })
      expect(refused.data.data?.code).toBe('SUPPLIER_NO_EMAIL')
      await t.rpc(k.gm.cookie, 'purchaseOrders/cancel', { orderId: made.data.id, reason: 'Test' })
    })

    it('never prints a numbered draft or emails a cancelled order', async () => {
      const made = await raise(k.storekeeper, { 'Pepper (bag)': ['30', '9000'] })
      await submit(k.storekeeper, made.data)
      await t.rpc(k.gm.cookie, 'approvals/decline', {
        id: await approvalOf(made.data.id),
        comment: 'Too many bags',
      })
      const declined = (await get(k.storekeeper, made.data.id)).data
      expect(declined).toMatchObject({ status: 'draft', number: expect.any(String) })
      const print = await t.rpc<Coded>(k.storekeeper.cookie, 'purchaseOrders/printLink', {
        orderId: made.data.id,
      })
      expect(print.data.data?.code).toBe('ORDER_NOT_SENDABLE')
      await t.rpc(k.storekeeper.cookie, 'purchaseOrders/cancel', {
        orderId: made.data.id,
        reason: 'Not needed',
      })
      const before = t.email.sent.length
      const mail = await t.rpc<Coded>(k.storekeeper.cookie, 'purchaseOrders/send', {
        orderId: made.data.id,
        method: 'email',
      })
      expect(mail.data.data?.code).toBe('ORDER_NOT_SENDABLE')
      expect(t.email.sent.length).toBe(before)
    })
  })

  describe('receiving', () => {
    let grn: string
    it('needs a photo and something received', async () => {
      const noPhoto = await receive(po, { 'Croaker (whole)': '2' }, { photo: undefined })
      expect(noPhoto.data.data?.code).toBe('PHOTO_REQUIRED')
      expect(noPhoto.data.message).toBe('Take a photo of the delivery note.')
      const nothing = await receive(po, { 'Croaker (whole)': '0' })
      expect(nothing.data.data?.code).toBe('RECEIVE_EMPTY')
      const wrong = await receive(po, { 'Croaker (whole)': '2' }, { pin: '0000' })
      expect(wrong.data.data?.code).toBe('WRONG_PIN')
    })

    it('receives part: stock, average cost from zero, the movement and the journal', async () => {
      const got = await receive(po, { 'Croaker (whole)': '2' }, { deliveryNote: 'BFF-DN-881' })
      expect(got.status).toBe(200)
      expect(got.data.status).toBe('partially_received')
      expect(orderLine(got.data, 'Croaker (whole)')).toMatchObject({
        received: '2.000',
        toCome: '0.000',
      })
      expect(orderLine(got.data, 'Tilapia (whole)').toCome).toBe('3.000')
      const receipt = got.data.receipts[0]
      expect(receipt).toMatchObject({
        number: 'GRN-VIC-0001',
        value: '110000.00',
        receivedByName: 'Musa Ibrahim',
        deliveryNote: 'BFF-DN-881',
        bill: null,
      })
      grn = receipt?.id ?? ''
      const croaker = line(await asGm(kitchen.id), 'Croaker (whole)')
      expect(croaker).toMatchObject({
        onHand: '20.000',
        averageCost: '5500.0000',
        value: '110000.00',
      })
      const [moved] = await t.db
        .select()
        .from(stockMovements)
        .where(
          and(eq(stockMovements.organizationId, k.orgId), eq(stockMovements.goodsReceiptId, grn)),
        )
      expect(moved).toMatchObject({
        kind: 'receipt',
        quantity: '20.000',
        unitCost: '5500.0000',
        value: '110000.00',
      })
      expect(await journalLines(receipt?.journalNumber ?? null)).toEqual([
        ['1310', '110000.00', '0.00', 'food'],
        ['2030', '0.00', '110000.00', null],
      ])
      const [event] = await auditFor(t, k.orgId, 'goods.received', grn)
      expect(event?.after).toMatchObject({ number: 'GRN-VIC-0001', value: '110000.00' })
      expect(event?.after).not.toHaveProperty('exception')
      // The photo is private, behind a short link.
      const photo = await t.rpc<{ url: string }>(k.gm.cookie, 'purchaseOrders/receiptPhoto', {
        receiptId: grn,
      })
      expect(photo.status).toBe(200)
    })

    it('averages a receipt into stock on hand (Q₀ > 0), rounded once to 4 places', async () => {
      const got = await receive(po, { 'Tilapia (whole)': '1' })
      expect(got.status).toBe(200)
      // (25 × 4,800 + 50,000) ÷ 35 = 4,857.142857… → 4,857.1429
      expect(line(await asGm(kitchen.id), 'Tilapia (whole)')).toMatchObject({
        onHand: '35.000',
        averageCost: '4857.1429',
      })
    })

    it('over-receiving needs a reason and is received_over_order', async () => {
      const refused = await receive(po, { 'Tilapia (whole)': '3' })
      expect(refused.data.data?.code).toBe('OVER_REASON_REQUIRED')
      const got = await receive(
        po,
        { 'Tilapia (whole)': '3' },
        { overReason: 'Supplier sent an extra carton; chef wanted it' },
      )
      expect(got.data.status).toBe('received')
      const id = got.data.receipts.at(-1)?.id
      const [event] = await auditFor(t, k.orgId, 'goods.received', id)
      expect(event?.reason).toBe('Supplier sent an extra carton; chef wanted it')
      expect(event?.after).toMatchObject({
        exception: 'received_over_order',
        orderNumber: 'PO-VIC-0001',
        overValue: '50000.00',
        overLines: [{ item: 'Tilapia (whole)', overWords: '10 kg over order' }],
      })
      const late = await receive(po, { 'Tilapia (whole)': '1' }, { overReason: 'More' })
      expect(late.data.data?.code).toBe('ORDER_NOT_RECEIVABLE')
      po = got.data
    })

    it('revalues stock issued below zero (Q₀ < 0)', async () => {
      // Brick 11's issues don't exist yet: put the palm oil below zero directly.
      const oil = line(kitchen, 'Palm oil')
      await t.db.insert(stockMovements).values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        storeId: kitchen.id,
        itemId: items['Palm oil']?.id ?? '',
        storeItemId: oil.storeItemId,
        kind: 'opening',
        quantity: '-4',
        unitCost: '1000',
        value: '-4000',
        businessDate: DAY,
        byName: 'Test',
      })
      await t.db
        .update(storeItems)
        .set({ averageCost: '1000' })
        .where(eq(storeItems.id, oil.storeItemId))
      const order = await approvedOrder({ 'Palm oil': ['1', '30000'] })
      const got = await receive(order, { 'Palm oil': '1' })
      expect(got.status).toBe(200)
      // q = 25 litres, V = ₦30,000 → A₁ = 1,200; R = −4 × (1,200 − 1,000) = −₦800.
      expect(line(await asGm(kitchen.id), 'Palm oil')).toMatchObject({
        onHand: '21.000',
        averageCost: '1200.0000',
        value: '25200.00',
      })
      expect(await journalLines(got.data.receipts[0]?.journalNumber ?? null)).toEqual([
        ['1310', '30000.00', '0.00', 'food'],
        ['5110', '800.00', '0.00', 'food'],
        ['1310', '0.00', '800.00', 'food'],
        ['2030', '0.00', '30000.00', null],
      ])
    })

    it('two receipts at once never over-receive', async () => {
      const order = await approvedOrder({ 'Pepper (bag)': ['5', '9000'] })
      const [a, b] = await Promise.all([
        receive(order, { 'Pepper (bag)': '5' }),
        receive(order, { 'Pepper (bag)': '5' }),
      ])
      const codes = [a, b].map((r) => (r.status === 200 ? 'ok' : r.data.data?.code)).sort()
      expect(codes).toEqual(['ORDER_NOT_RECEIVABLE', 'ok'])
      expect(line(await asGm(kitchen.id), 'Pepper (bag)')).toMatchObject({
        onHand: '5.000',
        averageCost: '9000.0000',
      })
    })

    it('a replay returns the same receipt; another person’s key is refused', async () => {
      const order = await approvedOrder({ 'Pepper (bag)': ['2', '9000'] })
      const key = newId()
      const first = await receive(order, { 'Pepper (bag)': '1' }, { idempotencyKey: key })
      const again = await receive(order, { 'Pepper (bag)': '1' }, { idempotencyKey: key })
      expect(first.status).toBe(200)
      expect(again.data.receipts).toHaveLength(1)
      expect(again.data.receipts[0]?.id).toBe(first.data.receipts[0]?.id)
      const theirs = await t.rpc<Coded>(k.gm.cookie, 'purchaseOrders/receive', {
        orderId: order.id,
        lines: [{ orderLineId: orderLine(order, 'Pepper (bag)').id, quantity: '1' }],
        photo: PHOTO,
        pin: PINS.tunde,
        idempotencyKey: key,
      })
      expect(theirs.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    })

    it('refuses a quantity whose issue units round to nothing', async () => {
      await item('Saffron (tin)', 'food', 'tin', '0.1')
      await add('Saffron (tin)')
      const order = await approvedOrder({ 'Saffron (tin)': ['1', '90000'] })
      const tiny = await receive(order, { 'Saffron (tin)': '0.001' })
      expect(tiny.status).toBe(400)
      expect(tiny.data.data?.code).toBe('RECEIVE_TOO_SMALL')
      expect(tiny.data.message).toBe(
        'The saffron (tin) received is too small to count. Check the quantity.',
      )
      await t.rpc(k.storekeeper.cookie, 'purchaseOrders/cancel', {
        orderId: order.id,
        reason: 'Test',
      })
    })

    it('closes a part-received order with a reason; it can’t be cancelled or received again', async () => {
      const order = await approvedOrder({ 'Croaker (whole)': ['4', '55000'] })
      const got = await receive(order, { 'Croaker (whole)': '1' })
      const cancel = await t.rpc<Coded>(k.storekeeper.cookie, 'purchaseOrders/cancel', {
        orderId: order.id,
        reason: 'Changed mind',
      })
      expect(cancel.data.data?.code).toBe('ORDER_NOT_CANCELLABLE')
      const closed = await t.rpc<Order>(k.storekeeper.cookie, 'purchaseOrders/close', {
        orderId: order.id,
        reason: 'Bariga has no more croaker this week',
      })
      expect(closed.data).toMatchObject({
        status: 'closed',
        closeReason: 'Bariga has no more croaker this week',
      })
      expect(orderLine(closed.data, 'Croaker (whole)').toCome).toBe('0.000')
      const late = await receive(got.data, { 'Croaker (whole)': '1' })
      expect(late.data.data?.code).toBe('ORDER_NOT_RECEIVABLE')
    })
  })

  describe('bills against a receipt', () => {
    const receiptsAt = async () =>
      (
        await t.rpc<{ items: UnbilledReceipt[] }>(k.finance.cookie, 'bills/receipts', {
          propertyId: k.vi.id,
        })
      ).data.items
    // Entered by the storekeeper, approved by finance: nobody approves their own bill (D42).
    const billFor = (
      receipt: UnbilledReceipt,
      invoice: string,
      amounts: string[],
      who: Person = k.storekeeper,
    ) =>
      t.rpc<BillDetail & Coded>(who.cookie, 'bills/createFromReceipt', {
        goodsReceiptId: receipt.id,
        supplierInvoiceNumber: invoice,
        billDate: DAY,
        lines: receipt.lines.map((l, i) => ({
          receiptLineId: l.id,
          amount: amounts[i] ?? l.value,
        })),
        idempotencyKey: newId(),
      })

    it('posts Dr GRNI at the received value, once per GRN', async () => {
      const all = await receiptsAt()
      const first = all.find((r) => r.number === 'GRN-VIC-0001')
      if (!first) throw new Error('GRN-VIC-0001 not listed')
      expect(first).toMatchObject({ supplierName: 'Bariga Fresh Fish Ltd', value: '110000.00' })
      const bill = await billFor(first, 'BFF-2201', ['110000'])
      expect(bill.status).toBe(200)
      expect(bill.data).toMatchObject({
        overOrder: null,
        receipt: { number: 'GRN-VIC-0001', value: '110000.00', orderNumber: 'PO-VIC-0001' },
      })
      expect(bill.data.lines[0]?.accountLabel).toBe('2030 Goods received not invoiced')
      const approved = await t.rpc<BillDetail>(k.finance.cookie, 'bills/approve', {
        billId: bill.data.id,
        version: bill.data.version,
      })
      expect(approved.data.status).toBe('approved')
      expect(await journalLines(approved.data.journalNumber)).toEqual([
        ['2030', '110000.00', '0.00', 'food'],
        ['2010', '0.00', '110000.00', null],
      ])
      const twice = await billFor(first, 'BFF-2202', ['110000'])
      expect(twice.data.data?.code).toBe('RECEIPT_BILLED')
      expect((await receiptsAt()).some((r) => r.id === first.id)).toBe(false)
    })

    it('a bill above what was received needs another approver and is bill_over_order', async () => {
      const second = (await receiptsAt()).find(
        (r) => r.orderNumber === 'PO-VIC-0001' && r.value === '50000.00',
      )
      if (!second) throw new Error('no tilapia receipt')
      const bill = await billFor(second, 'BFF-2211', ['62000'], k.finance)
      expect(bill.data.overOrder).toBe('12000.00')
      expect(bill.data.can).toMatchObject({ approve: false, submit: true })
      const self = await t.rpc<Coded>(k.finance.cookie, 'bills/approve', {
        billId: bill.data.id,
        version: bill.data.version,
      })
      expect(self.data.data?.code).toBe('OVER_ORDER_NEEDS_ANOTHER')
      const asked = await t.rpc<BillDetail>(k.finance.cookie, 'bills/submit', {
        billId: bill.data.id,
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(asked.data.status).toBe('pending_approval')
      const approval = await t.db.execute<{ id: string }>(sql`
        select approval_id as id from bills
        where organization_id = ${k.orgId}::uuid and id = ${bill.data.id}::uuid`)
      const yes = await approveInbox(k.owner, approval.rows[0]?.id ?? '', PINS.owner)
      expect(yes.status).toBe(200)
      const done = (
        await t.rpc<BillDetail>(k.finance.cookie, 'bills/get', { billId: bill.data.id })
      ).data
      expect(await journalLines(done.journalNumber)).toEqual([
        ['2030', '50000.00', '0.00', 'food'],
        ['5110', '12000.00', '0.00', 'food'],
        ['2010', '0.00', '62000.00', null],
      ])
      const [event] = await auditFor(t, k.orgId, 'bill.approved', bill.data.id)
      expect(event?.after).toMatchObject({ exception: 'bill_over_order', overOrder: '12000.00' })
    })

    it('a received order closes itself once every receipt is billed', async () => {
      const left = (await receiptsAt()).filter((r) => r.orderNumber === 'PO-VIC-0001')
      for (const r of left) {
        const bill = await billFor(r, `BFF-${r.number}`, [])
        const ok = await t.rpc<BillDetail>(k.finance.cookie, 'bills/approve', {
          billId: bill.data.id,
          version: bill.data.version,
        })
        expect(ok.data.status).toBe('approved')
      }
      const closed = (await get(k.storekeeper, po.id)).data
      expect(closed.status).toBe('closed')
      expect(closed.receipts.every((r) => r.bill !== null)).toBe(true)
    })

    it('a receipt taken while finance was off is billed to stock, not GRNI', async () => {
      const order = await approvedOrder({ 'Croaker (whole)': ['1', '55000'] })
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'off', reason: 'GRNI test' })
      const got = await receive(order, { 'Croaker (whole)': '1' })
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'GRNI test' })
      expect(got.status).toBe(200)
      expect(got.data.receipts[0]?.journalNumber).toBeNull()
      const receipt = (await receiptsAt()).find((r) => r.id === got.data.receipts[0]?.id)
      if (!receipt) throw new Error('receipt not listed')
      const bill = await billFor(receipt, 'BFF-NOGL-1', ['54000'])
      expect(bill.data.lines[0]?.accountLabel).toMatch(/^1310 /)
      const approved = await t.rpc<BillDetail>(k.finance.cookie, 'bills/approve', {
        billId: bill.data.id,
        version: bill.data.version,
      })
      expect(approved.data.status).toBe('approved')
      expect(await journalLines(approved.data.journalNumber)).toEqual([
        ['1310', '55000.00', '0.00', 'food'],
        ['5110', '0.00', '1000.00', 'food'],
        ['2010', '0.00', '54000.00', null],
      ])
    })

    it('keeps goods received not invoiced out of manual journals', async () => {
      const made = await draft(t, k.finance, k.hospitality.id, DAY, 'Clear GRNI', [
        { account: '2030', debit: '1000' },
        { account: '6110', credit: '1000' },
      ])
      expect(made.data.data?.code).toBe('ACCOUNT_CONTROLLED')
    })
  })

  describe('who sees what', () => {
    it('keeps orders from another hotel’s staff and another group', async () => {
      const ikeja = await person(t, k.orgId, 'Ngozi Eze', 'storekeeper')
      await limitTo(t, k.owner, ikeja, [k.ikeja.id])
      expect((await get(ikeja, po.id)).status).toBe(404)
      const photo = await t.rpc<Coded>(ikeja.cookie, 'purchaseOrders/receiptPhoto', {
        receiptId: po.receipts[0]?.id,
      })
      expect(photo.status).toBe(404)
      const list = await t.rpc<PurchaseOrderList & Coded>(ikeja.cookie, 'purchaseOrders/list', {
        propertyId: k.vi.id,
      })
      expect(list.status).toBe(404)
      await switchFeature(t.db, k.otherOrgId, {
        feature: 'inventory',
        to: 'on',
        reason: 'Isolation',
      })
      expect((await get(k.other, po.id)).status).toBe(404)
      const theirs = await t.rpc<Coded>(k.other.cookie, 'purchaseOrders/receiptPhoto', {
        receiptId: po.receipts[0]?.id,
      })
      expect(theirs.status).toBe(404)
    })

    it('lists the hotel’s orders newest first, by status', async () => {
      const all = await t.rpc<PurchaseOrderList>(k.storekeeper.cookie, 'purchaseOrders/list', {
        propertyId: k.vi.id,
      })
      expect(all.data.total).toBeGreaterThan(3)
      expect(all.data.items.at(-1)?.number).toBe('PO-VIC-0001')
      const closed = await t.rpc<PurchaseOrderList>(k.storekeeper.cookie, 'purchaseOrders/list', {
        propertyId: k.vi.id,
        status: 'closed',
      })
      expect(closed.data.items.every((o) => o.status === 'closed')).toBe(true)
    })

    it('is off when the inventory switch is off', async () => {
      await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'off', reason: 'Switch test' })
      const off = await get(k.owner, po.id)
      await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Switch test' })
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    })
  })
})
