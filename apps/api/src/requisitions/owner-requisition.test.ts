// Decision 0041 for requisitions (docs/specs/stage-5-owner-skips-approval.md): the owner's
// requisition is approved on Submit, self-approved, and a double tap approves it once; a GM's still
// waits for someone else.
import { newId, type RequisitionDetail, type StockItem, type StoreDetail } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { DAY, PINS } from '../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

type Req = RequisitionDetail & Coded

describe.skipIf(!url)('the owner skips approval: requisitions', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let main: StoreDetail

  const raise = (who: Person) =>
    t.rpc<Req>(who.cookie, 'requisitions/create', {
      propertyId: k.vi.id,
      storeId: main.id,
      department: 'kitchen',
      lines: [{ storeItemId: main.lines[0]?.storeItemId, quantity: '2' }],
      idempotencyKey: newId(),
    })
  const submit = (who: Person, r: RequisitionDetail) =>
    t.rpc<Req>(who.cookie, 'requisitions/submit', { requisitionId: r.id, version: r.version })

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Owner tests' })
    const store = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/create', {
      propertyId: k.vi.id,
      name: 'Main store',
      kind: 'main',
    })
    const rice = await t.rpc<StockItem>(k.owner.cookie, 'stores/createItem', {
      name: 'Rice (50 kg bag)',
      category: 'food',
      purchaseUnit: 'bag',
      issueUnit: 'bag',
      perPurchase: '1',
    })
    const added = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/addItem', {
      storeId: store.data.id,
      itemId: rice.data.id,
      par: '40',
      reorder: '12',
    })
    const opened = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/setOpening', {
      storeItemId: added.data.lines[0]?.storeItemId,
      quantity: '20',
      unitCost: '75000',
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${opened.data.message}`)
    main = opened.data
  })

  it("approves the owner's requisition on Submit, self-approved, once", async () => {
    const made = await raise(k.owner)
    expect(made.status).toBe(200)
    const sent = await submit(k.owner, made.data)
    expect(sent.data).toMatchObject({ status: 'approved', approvedByName: 'Adaeze Okafor' })
    expect(sent.data.number).toMatch(/^RQ-/)
    const [approved] = await auditFor(t, k.orgId, 'requisition.approved', made.data.id)
    expect(approved?.after).toMatchObject({
      selfApproved: true,
      approval: 'self-approved by the owner',
    })
    // A double tap answers with it, approved once.
    expect((await submit(k.owner, made.data)).data.status).toBe('approved')
    expect(await auditFor(t, k.orgId, 'requisition.approved', made.data.id)).toHaveLength(1)
    const listed = await auditFor(t, k.orgId, 'approval.self_approved', made.data.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ propertyId: k.vi.id, businessDate: DAY })
    expect(listed[0]?.after).toMatchObject({ kind: 'requisition', reference: sent.data.number })
  })

  it("still needs someone else to approve the GM's requisition", async () => {
    const made = await raise(k.gm)
    const sent = await submit(k.gm, made.data)
    expect(sent.data.status).toBe('submitted')
    const own = await t.rpc<Coded>(k.gm.cookie, 'requisitions/approve', {
      requisitionId: made.data.id,
      pin: PINS.tunde,
    })
    expect(own.data.data?.code).toBe('APPROVER_IS_REQUESTER')
    expect(await auditFor(t, k.orgId, 'approval.self_approved', made.data.id)).toHaveLength(0)
  })
})
