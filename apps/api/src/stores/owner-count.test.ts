// Decision 0041 for stock counts (docs/specs/stage-5-owner-skips-approval.md): the owner's own count
// above the hotel's limit posts at once, self-approved, with no request, and a replay of the same key
// posts it once; a group admin's still waits for someone else.
import { type CountView, newId, type StockItem, type StoreDetail } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import { switchFeature } from '../features/switches.ts'
import { DAY, PINS } from '../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import { type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const ADMIN_PIN = '3719'

describe.skipIf(!url)('the owner skips approval: stock counts', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let admin: Person
  let bar: StoreDetail
  let cellar: StoreDetail

  const requestsFor = (countId: string) =>
    t.db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.organizationId, k.orgId), eq(approvals.actionKey, countId)))

  // Hennessy at ₦42,000.00 a bottle: two short is ₦84,000.00, above the ₦50,000.00 limit.
  const count = (who: Person, store: StoreDetail, pin: string, key = newId()) =>
    t.rpc<CountView & Coded>(who.cookie, 'stores/submitCount', {
      storeId: store.id,
      lines: [{ storeItemId: store.lines[0]?.storeItemId, counted: '18' }],
      pin,
      idempotencyKey: key,
    })

  async function stocked(name: string, item: StockItem) {
    const made = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/create', {
      propertyId: k.vi.id,
      name,
      kind: 'bar',
    })
    const added = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/addItem', {
      storeId: made.data.id,
      itemId: item.id,
      par: '40',
      reorder: '12',
    })
    const opened = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/setOpening', {
      storeItemId: added.data.lines[0]?.storeItemId,
      quantity: '20',
      unitCost: '42000',
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${opened.data.message}`)
    return opened.data
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Owner tests' })
    admin = await person(t, k.orgId, 'Ngozi Obi', 'group_admin')
    const pin = await t.rpc(admin.cookie, 'pins/set', { pin: ADMIN_PIN, password: PASSWORD })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
    const hennessy = await t.rpc<StockItem>(k.owner.cookie, 'stores/createItem', {
      name: 'Hennessy VS (bottle)',
      category: 'beverage',
      purchaseUnit: 'carton',
      issueUnit: 'bottle',
      perPurchase: '6',
    })
    bar = await stocked('Bar store', hennessy.data)
    cellar = await stocked('Cellar', hennessy.data)
  })

  it("posts the owner's count above the limit at once, self-approved, once per key", async () => {
    const key = newId()
    const posted = await count(k.owner, bar, PINS.owner, key)
    expect(posted.status).toBe(200)
    expect(posted.data.status).toBe('posted')
    expect(await requestsFor(posted.data.id)).toHaveLength(0)
    const [event] = await auditFor(t, k.orgId, 'stock_count.posted', posted.data.id)
    expect(event?.after).toMatchObject({
      exception: 'stock_variance',
      total: '-84000.00',
      selfApproved: true,
      approval: 'self-approved by the owner',
    })
    const again = await count(k.owner, bar, PINS.owner, key)
    expect(again.data.id).toBe(posted.data.id)
    const listed = await auditFor(t, k.orgId, 'approval.self_approved', posted.data.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ propertyId: k.vi.id, businessDate: DAY })
    expect(listed[0]?.after).toMatchObject({
      kind: 'stock_count',
      reference: 'Bar store count',
      amount: '84000.00',
      hotelName: 'Kora Victoria Island',
    })
  })

  it("still sends a group admin's count above the limit to someone else", async () => {
    const asked = await count(admin, cellar, ADMIN_PIN)
    expect(asked.status).toBe(200)
    expect(asked.data.status).toBe('pending_approval')
    expect(await requestsFor(asked.data.id)).toHaveLength(1)
    expect(await auditFor(t, k.orgId, 'approval.self_approved', asked.data.id)).toHaveLength(0)
  })
})
