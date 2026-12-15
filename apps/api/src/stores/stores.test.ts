// Stage 5 brick 9 (docs/specs/stage-5-stores.md, "Tests"): stores and items with levels; opening
// stock and its refusal after a count; below reorder level; the blind count (the counter's API never
// returns expected quantities before submit); difference and value rounding; posting within the
// limit; above it waiting for another person, the limit re-checked, declined and cancelled; the
// journal both ways by category and department, balanced; stock_variance; two counts at once; the
// stock_items import with undo; property scoping, another group and the switch.
import {
  type ApprovalView,
  type CountSheet,
  type CountView,
  type DataImportJob,
  dec,
  newId,
  type ReportView,
  type StockItem,
  type StoreDetail,
  type StoresView,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { expireApprovals } from '../approvals/expire.ts'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { stockMovements } from '../db/schema/stores.ts'
import { switchFeature } from '../features/switches.ts'
import { PINS } from '../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import { limitTo, type Person, person, setLive } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const MUSA_PIN = '4417'

describe.skipIf(!url)('stores, items and stock counts', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let counter: Person
  let kitchen: StoreDetail
  let bar: StoreDetail
  const items: Record<string, StockItem> = {}

  // A journal's lines as [account, debit, credit, department, hotel], in line order.
  async function journalLines(number: string | null) {
    const rows = await t.db
      .select({
        number: ledgerAccounts.number,
        debit: ledgerJournalLines.debit,
        credit: ledgerJournalLines.credit,
        department: ledgerJournalLines.department,
        propertyId: ledgerJournalLines.propertyId,
      })
      .from(ledgerJournalLines)
      .innerJoin(ledgerJournals, eq(ledgerJournals.id, ledgerJournalLines.journalId))
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
      .where(
        and(eq(ledgerJournals.organizationId, k.orgId), eq(ledgerJournals.number, number ?? '')),
      )
      .orderBy(asc(ledgerJournalLines.lineNo))
    return rows.map((r) => [r.number, r.debit, r.credit, r.department, r.propertyId])
  }

  const get = (who: Person, storeId: string) =>
    t.rpc<StoreDetail & Coded>(who.cookie, 'stores/get', { storeId })
  // Quantities and values are only for STOCK_VALUE_READERS: the tests read them as the GM.
  const seen = async (storeId: string) => (await get(k.gm, storeId)).data
  const asGm = async (countId: string) =>
    (await t.rpc<CountView>(k.gm.cookie, 'stores/count', { countId })).data
  const line = (store: StoreDetail, name: string) => {
    const found = store.lines.find((l) => l.name === name)
    if (!found) throw new Error(`no line ${name}`)
    return found
  }
  const count = (
    who: Person,
    store: StoreDetail,
    counted: Record<string, string>,
    pin = MUSA_PIN,
    key = newId(),
  ) =>
    t.rpc<CountView & Coded>(who.cookie, 'stores/submitCount', {
      storeId: store.id,
      lines: Object.entries(counted).map(([name, value]) => ({
        storeItemId: line(store, name).storeItemId,
        counted: value,
      })),
      pin,
      idempotencyKey: key,
    })

  async function item(name: string, category: string, issueUnit: string, perPurchase = '1') {
    const made = await t.rpc<StockItem & Coded>(k.storekeeper.cookie, 'stores/createItem', {
      name,
      category,
      purchaseUnit: 'carton',
      issueUnit,
      perPurchase,
    })
    if (made.status !== 200) throw new Error(`item failed: ${made.data.message}`)
    items[name] = made.data
    return made.data
  }

  async function stock(store: StoreDetail, name: string, quantity: string, unitCost: string) {
    const added = await t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/addItem', {
      storeId: store.id,
      itemId: items[name]?.id,
      par: '40',
      reorder: '12',
    })
    if (added.status !== 200) throw new Error(`add failed: ${added.data.message}`)
    const opened = await t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/setOpening', {
      storeItemId: line(added.data, name).storeItemId,
      quantity,
      unitCost,
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${opened.data.message}`)
    return opened.data
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Stores tests' })
    const pin = await t.rpc(k.storekeeper.cookie, 'pins/set', { pin: MUSA_PIN, password: PASSWORD })
    if (pin.status !== 200) throw new Error(`pin failed: ${pin.data.message}`)
    counter = await person(t, k.orgId, 'Grace Effiong', 'housekeeping_supervisor')
    await limitTo(t, k.owner, counter, [k.vi.id])
    const graced = await t.rpc(counter.cookie, 'pins/set', { pin: '6620', password: PASSWORD })
    if (graced.status !== 200) throw new Error(`pin failed: ${graced.data.message}`)
    const store = (name: string, kind: string) =>
      t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/create', {
        propertyId: k.vi.id,
        name,
        kind,
      })
    kitchen = (await store('Kitchen store', 'kitchen')).data
    bar = (await store('Bar store', 'bar')).data
    await item('Tilapia (whole)', 'food', 'kg', '10')
    await item('Salt (sachet)', 'food', 'sachet', '50')
    await item('Star lager (bottle)', 'beverage', 'bottle', '24')
    await item('Hennessy VS (bottle)', 'beverage', 'bottle', '6')
    kitchen = await stock(kitchen, 'Tilapia (whole)', '25', '4800')
    kitchen = await stock(kitchen, 'Salt (sachet)', '10', '0.125')
    bar = await stock(bar, 'Star lager (bottle)', '100', '650')
    bar = await stock(bar, 'Hennessy VS (bottle)', '20', '42000')
  })

  describe('setting up', () => {
    it('values a store at quantity × average cost and lists it for the hotel', async () => {
      const tilapia = line(await seen(kitchen.id), 'Tilapia (whole)')
      expect(tilapia).toMatchObject({
        onHand: '25.000',
        averageCost: '4800.0000',
        value: '120000.00',
        par: '40.000',
        reorder: '12.000',
        below: false,
        openingOpen: true,
      })
      const overview = await t.rpc<StoresView>(k.gm.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      expect(overview.status).toBe(200)
      expect(overview.data.countLimit).toBe('50000.00')
      expect(overview.data.stores.find((s) => s.id === kitchen.id)).toMatchObject({
        items: 2,
        value: '120001.25',
        // Salt: 10 on hand, reorder at 12.
        belowReorder: 1,
        waiting: false,
      })
      const [opened] = await auditFor(t, k.orgId, 'opening_stock.set', tilapia.storeItemId)
      expect(opened?.after).toMatchObject({ quantity: '25.000', unitCost: '4800.0000' })
      expect(await auditFor(t, k.orgId, 'store.created', kitchen.id)).toHaveLength(1)
    })

    it('flags an item at or below its reorder level, and a level change moves no stock', async () => {
      const salt = line(kitchen, 'Salt (sachet)')
      const set = await t.rpc<StoreDetail>(k.storekeeper.cookie, 'stores/setLevels', {
        storeItemId: salt.storeItemId,
        par: '20',
        reorder: '10',
      })
      // The storekeeper sees the flag and the order, never the quantity.
      expect(line(set.data, 'Salt (sachet)')).toMatchObject({ below: true, onHand: null })
      expect(set.data.lines[0]?.name).toBe('Salt (sachet)')
      expect(set.data.belowReorder).toBe(1)
      expect(line(await seen(kitchen.id), 'Salt (sachet)').onHand).toBe('10.000')
      const bad = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/setLevels', {
        storeItemId: salt.storeItemId,
        par: '5',
        reorder: '10',
      })
      expect(bad.status).toBe(400)
      const moved = await t.db
        .select({ n: sql<number>`count(*)::int` })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.organizationId, k.orgId),
            eq(stockMovements.storeItemId, salt.storeItemId),
          ),
        )
      expect(moved[0]?.n).toBe(1)
    })

    it('refuses a second store of the same name and a second item of the same name', async () => {
      const twin = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/create', {
        propertyId: k.vi.id,
        name: 'kitchen STORE',
        kind: 'kitchen',
      })
      expect(twin.data.data?.code).toBe('STORE_NAME_TAKEN')
      const again = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/createItem', {
        name: 'tilapia (whole)',
        category: 'food',
        purchaseUnit: 'carton',
        issueUnit: 'kg',
        perPurchase: '10',
      })
      expect(again.data.data?.code).toBe('STOCK_ITEM_NAME_TAKEN')
    })

    it('only the storekeeper, F&B manager and GM set up; a counter can not', async () => {
      const refused = await t.rpc<Coded>(counter.cookie, 'stores/create', {
        propertyId: k.vi.id,
        name: 'Linen store',
        kind: 'housekeeping',
      })
      expect(refused.status).toBe(403)
      const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      expect(desk.status).toBe(403)
    })
  })

  describe('the blind count', () => {
    it('gives the counter names and units only, and hides quantities everywhere before submit', async () => {
      const sheet = await t.rpc<CountSheet>(counter.cookie, 'stores/countSheet', {
        storeId: kitchen.id,
      })
      expect(sheet.status).toBe(200)
      expect(sheet.data.items.map((i) => Object.keys(i).sort())).toEqual([
        ['category', 'issueUnit', 'name', 'storeItemId'],
        ['category', 'issueUnit', 'name', 'storeItemId'],
      ])
      const body = JSON.stringify(sheet.data)
      expect(body).not.toMatch(/onHand|expected|averageCost|value|"25/)
      const store = await get(counter, kitchen.id)
      expect(store.status).toBe(200)
      expect(store.data.lines.every((l) => l.onHand === null && l.value === null)).toBe(true)
      expect(store.data.value).toBeNull()
      const overview = await t.rpc<StoresView>(counter.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      expect(overview.data.stores.every((s) => s.value === null)).toBe(true)
      expect(overview.data.stores.find((s) => s.id === kitchen.id)?.belowReorder).toBe(1)
      expect(overview.data.ledger).toBeNull()
      const report = await t.rpc<Coded>(counter.cookie, 'reports/get', {
        report: 'stock_variance',
        propertyId: k.vi.id,
      })
      expect(report.status).toBe(403)
    })

    it('keeps the storekeeper blind too: no quantity, cost or value anywhere before submit', async () => {
      const store = await get(k.storekeeper, kitchen.id)
      expect(store.data.canSetUp).toBe(true)
      expect(
        store.data.lines.every(
          (l) => l.onHand === null && l.averageCost === null && l.value === null,
        ),
      ).toBe(true)
      expect(store.data.value).toBeNull()
      expect(JSON.stringify(store.data)).not.toMatch(/4800\.0000|"25\.000"/)
      const overview = await t.rpc<StoresView>(k.storekeeper.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      expect(overview.data.stores.every((s) => s.value === null)).toBe(true)
      const report = await t.rpc<Coded>(k.storekeeper.cookie, 'reports/get', {
        report: 'stock_variance',
        propertyId: k.vi.id,
      })
      expect(report.status).toBe(403)
      const sheet = await t.rpc<CountSheet>(k.storekeeper.cookie, 'stores/countSheet', {
        storeId: kitchen.id,
      })
      expect(JSON.stringify(sheet.data)).not.toMatch(/onHand|expected|averageCost|value/)
    })

    it('refuses the same item twice in one count', async () => {
      const salt = line(kitchen, 'Salt (sachet)').storeItemId
      const twice = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/submitCount', {
        storeId: kitchen.id,
        lines: [
          { storeItemId: salt, counted: '9' },
          { storeItemId: salt, counted: '8' },
        ],
        pin: MUSA_PIN,
        idempotencyKey: newId(),
      })
      expect(twice.status).toBe(400)
      expect(JSON.stringify(twice.data)).toContain('Each item can be counted once.')
    })

    it('needs the counter PIN and at least one item', async () => {
      const wrong = await count(counter, kitchen, { 'Salt (sachet)': '10' }, '0000')
      expect(wrong.status).toBe(400)
      expect(wrong.data.data?.code).toBe('WRONG_PIN')
      const none = await t.rpc<Coded>(counter.cookie, 'stores/submitCount', {
        storeId: kitchen.id,
        lines: [],
        pin: '6620',
        idempotencyKey: newId(),
      })
      expect(none.status).toBe(400)
      expect(JSON.stringify(none.data)).toContain('Count at least one item.')
    })
  })

  describe('posting', () => {
    it('rounds each line once, half-up, and lists items left out', async () => {
      const done = await count(counter, kitchen, { 'Salt (sachet)': '9' }, '6620')
      expect(done.status).toBe(200)
      // The counter reads what they typed and the outcome, not what was expected.
      expect(done.data).toMatchObject({ status: 'posted', total: null, approverName: null })
      expect(done.data.lines).toEqual([
        {
          name: 'Salt (sachet)',
          issueUnit: 'sachet',
          expected: null,
          counted: '9.000',
          difference: null,
          unitCost: null,
          value: null,
        },
      ])
      expect(done.data.notCounted).toEqual([
        { name: 'Tilapia (whole)', issueUnit: 'kg', value: null },
      ])
      const full = await asGm(done.data.id)
      expect(full).toMatchObject({ total: '-0.13', short: '0.13', over: '0.00' })
      expect(full.lines).toEqual([
        {
          name: 'Salt (sachet)',
          issueUnit: 'sachet',
          expected: '10.000',
          counted: '9.000',
          difference: '-1.000',
          unitCost: '0.1250',
          value: '-0.13',
        },
      ])
      // Left out, with what it held: 25 kg at ₦4,800.00.
      expect(full.notCounted).toEqual([
        { name: 'Tilapia (whole)', issueUnit: 'kg', value: '120000.00' },
      ])
      expect(full.notCountedValue).toBe('120000.00')
      const [submitted] = await auditFor(t, k.orgId, 'stock_count.submitted', done.data.id)
      expect(submitted?.after).toMatchObject({ notCounted: 1, notCountedValue: '120000.00' })
      expect(await journalLines(done.data.journalNumber)).toEqual([
        ['5110', '0.13', '0.00', 'food', k.vi.id],
        ['1310', '0.00', '0.13', 'food', k.vi.id],
      ])
    })

    it('posts a shortage within the limit at once: Dr cost, Cr stock', async () => {
      const done = await count(k.storekeeper, kitchen, { 'Tilapia (whole)': '23' })
      expect(done.data).toMatchObject({ status: 'posted', total: null })
      expect((await asGm(done.data.id)).total).toBe('-9600.00')
      expect(done.data.journalNumber).not.toBeNull()
      expect(await journalLines(done.data.journalNumber)).toEqual([
        ['5110', '9600.00', '0.00', 'food', k.vi.id],
        ['1310', '0.00', '9600.00', 'food', k.vi.id],
      ])
      expect(line(await seen(kitchen.id), 'Tilapia (whole)')).toMatchObject({
        onHand: '23.000',
        value: '110400.00',
        openingOpen: false,
      })
      // The movement names the person who counted.
      const [moved] = await t.db
        .select({ byName: stockMovements.byName })
        .from(stockMovements)
        .where(
          and(eq(stockMovements.organizationId, k.orgId), eq(stockMovements.countId, done.data.id)),
        )
      expect(moved?.byName).toBe('Musa Ibrahim')
      const [posted] = await auditFor(t, k.orgId, 'stock_count.posted', done.data.id)
      expect(posted?.after).not.toHaveProperty('exception')
      // Another person's count shows what was expected: not to someone who only counts.
      const theirs = await t.rpc<Coded>(counter.cookie, 'stores/count', { countId: done.data.id })
      expect(theirs.status).toBe(404)
      const grace = await get(counter, kitchen.id)
      expect(grace.data.counts.map((c) => c.submittedByName)).toEqual(['Grace Effiong'])
      const [submitted] = await auditFor(t, k.orgId, 'stock_count.submitted', done.data.id)
      expect(submitted?.after).toMatchObject({
        total: '-9600.00',
        short: '9600.00',
        over: '0.00',
        counted: 1,
        notCounted: 1,
      })
    })

    it('refuses opening stock once the item has been counted', async () => {
      const refused = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/setOpening', {
        storeItemId: line(kitchen, 'Tilapia (whole)').storeItemId,
        quantity: '30',
        unitCost: '4800',
        idempotencyKey: newId(),
      })
      expect(refused.data.message).toBe('Opening stock is set. Count the store to correct it.')
    })

    it('posts an overage the other way, by category: Dr stock, Cr cost', async () => {
      const done = await count(k.storekeeper, bar, { 'Star lager (bottle)': '103' })
      expect(done.data.status).toBe('posted')
      expect((await asGm(done.data.id)).total).toBe('1950.00')
      const lines = await journalLines(done.data.journalNumber)
      expect(lines).toEqual([
        ['5120', '0.00', '1950.00', 'beverage', k.vi.id],
        ['1320', '1950.00', '0.00', 'beverage', k.vi.id],
      ])
      const debits = lines.reduce((s, l) => s.plus(String(l[1])), dec('0'))
      const credits = lines.reduce((s, l) => s.plus(String(l[2])), dec('0'))
      expect(debits.equals(credits)).toBe(true)
    })

    it('returns the same count for the same key, and never posts twice', async () => {
      const key = newId()
      const first = await count(k.storekeeper, bar, { 'Star lager (bottle)': '102' }, MUSA_PIN, key)
      const again = await count(k.storekeeper, bar, { 'Star lager (bottle)': '102' }, MUSA_PIN, key)
      expect(again.data.id).toBe(first.data.id)
      const moved = await t.db
        .select({ n: sql<number>`count(*)::int` })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.organizationId, k.orgId),
            eq(stockMovements.countId, first.data.id),
          ),
        )
      expect(moved[0]?.n).toBe(1)
    })

    it('two counts of one store at once: the second counts against the first', async () => {
      const [a, b] = await Promise.all([
        count(k.storekeeper, bar, { 'Star lager (bottle)': '98' }),
        count(counter, bar, { 'Star lager (bottle)': '98' }, '6620'),
      ])
      expect([a.status, b.status]).toEqual([200, 200])
      const totals = [(await asGm(a.data.id)).total, (await asGm(b.data.id)).total].sort()
      expect(totals).toEqual(['-2600.00', '0.00'])
      expect(line(await seen(bar.id), 'Star lager (bottle)').onHand).toBe('98.000')
    })
  })

  describe('above the limit', () => {
    let waiting: CountView

    it('waits for the GM, never the counter, and blocks a second count of the store', async () => {
      const asked = await count(k.storekeeper, kitchen, { 'Tilapia (whole)': '10' })
      expect(asked.status).toBe(200)
      waiting = asked.data
      // Waiting, the counter sees who it waits for, never the expected or the difference.
      expect(waiting).toMatchObject({
        status: 'pending_approval',
        total: null,
        approverName: 'Tunde Bello',
        journalNumber: null,
        canCancel: false,
      })
      expect(waiting.lines[0]).toMatchObject({ expected: null, difference: null, value: null })
      expect((await asGm(waiting.id)).total).toBe('-62400.00')
      const before = await get(k.storekeeper, kitchen.id)
      expect(line(await seen(kitchen.id), 'Tilapia (whole)').onHand).toBe('23.000')
      const next = await count(k.storekeeper, kitchen, { 'Salt (sachet)': '9' })
      expect(next.data.data?.code).toBe('COUNT_WAITING')
      const overview = await t.rpc<StoresView>(k.storekeeper.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      expect(overview.data.stores.find((st) => st.id === kitchen.id)?.waiting).toBe(true)
      expect(overview.data.stores.find((st) => st.id === bar.id)?.waiting).toBe(false)
      expect(before.data.counts[0]).toMatchObject({ status: 'pending_approval', counted: 1 })
      const listed = await t.rpc<{ items: StockItem[] }>(k.storekeeper.cookie, 'stores/items', {
        search: 'Tilapia',
      })
      expect(listed.data.items[0]?.stores).toBe(1)
      // Nobody approves their own count: the request is addressed to the GM, not the counter.
      const own = await t.rpc<Coded>(k.storekeeper.cookie, 'approvals/approve', {
        id: await approvalOf(waiting.id),
        pin: MUSA_PIN,
      })
      expect(own.status).not.toBe(200)
      // The counter's own request in the inbox carries no figures, and can't be withdrawn.
      const mine = await t.rpc<ApprovalView>(k.storekeeper.cookie, 'approvals/get', {
        id: await approvalOf(waiting.id),
      })
      expect(mine.status).toBe(200)
      expect(mine.data.value).toBe('0.00')
      expect(JSON.stringify(mine.data.subject)).not.toMatch(/62,400|62400|Tilapia/)
      const withdraw = await t.rpc<Coded>(k.storekeeper.cookie, 'approvals/cancel', {
        id: await approvalOf(waiting.id),
        reason: 'by_requester',
      })
      expect(withdraw.data.data?.code).toBe('COUNT_NO_WITHDRAW')
    })

    it('re-checks the approver limit when the GM answers', async () => {
      const lower = (limit: string | null) =>
        t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'general_manager',
          permission: 'stock.approve_count',
          allowed: true,
          limit,
          reason: 'Tighter this week',
        })
      await lower('50000')
      const approvalId = await approvalOf(waiting.id)
      const yes = await t.rpc<Coded>(k.gm.cookie, 'approvals/approve', {
        id: approvalId,
        pin: PINS.tunde,
      })
      await lower(null)
      expect(yes.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')
      const still = await t.rpc<CountView>(k.storekeeper.cookie, 'stores/count', {
        countId: waiting.id,
      })
      expect(still.data.status).toBe('pending_approval')
    })

    it('the GM approves: stock moves, the ledger gets it, the owner sees Stock variance', async () => {
      const yes = await t.rpc<ApprovalView>(k.gm.cookie, 'approvals/approve', {
        id: await approvalOf(waiting.id),
        pin: PINS.tunde,
      })
      expect(yes.status).toBe(200)
      const done = await t.rpc<CountView>(k.storekeeper.cookie, 'stores/count', {
        countId: waiting.id,
      })
      expect(done.data).toMatchObject({ status: 'posted', approverName: 'Tunde Bello' })
      expect(await journalLines(done.data.journalNumber)).toEqual([
        ['5110', '62400.00', '0.00', 'food', k.vi.id],
        ['1310', '0.00', '62400.00', 'food', k.vi.id],
      ])
      expect(line(await seen(kitchen.id), 'Tilapia (whole)')).toMatchObject({
        onHand: '10.000',
        below: true,
      })
      const [posted] = await auditFor(t, k.orgId, 'stock_count.posted', waiting.id)
      expect(posted?.approverMemberId).toBe(k.gm.memberId)
      // Approved by Tunde, counted by Musa: the movement names Musa.
      const [moved] = await t.db
        .select({ byName: stockMovements.byName })
        .from(stockMovements)
        .where(
          and(eq(stockMovements.organizationId, k.orgId), eq(stockMovements.countId, waiting.id)),
        )
      expect(moved?.byName).toBe('Musa Ibrahim')
      expect(posted?.after).toMatchObject({
        exception: 'stock_variance',
        title: 'Kitchen store count',
        total: '-62400.00',
        short: '62400.00',
        approverName: 'Tunde Bello',
      })
    })

    it('a declined count is cancelled with the words, and nothing moves', async () => {
      const asked = await count(k.storekeeper, bar, { 'Hennessy VS (bottle)': '18' })
      expect(asked.data.status).toBe('pending_approval')
      expect((await asGm(asked.data.id)).total).toBe('-84000.00')
      const no = await t.rpc<ApprovalView>(k.gm.cookie, 'approvals/decline', {
        id: await approvalOf(asked.data.id),
        comment: 'Count the back shelf too',
      })
      expect(no.status).toBe(200)
      const done = await t.rpc<CountView>(k.storekeeper.cookie, 'stores/count', {
        countId: asked.data.id,
      })
      expect(done.data).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Count the back shelf too',
      })
      expect(line(await seen(bar.id), 'Hennessy VS (bottle)').onHand).toBe('20.000')
    })

    it('only the approver cancels a waiting count, never the counter; a cancelled shortage is a Stock variance', async () => {
      const asked = await count(k.storekeeper, bar, { 'Hennessy VS (bottle)': '17' })
      const approvalId = await approvalOf(asked.data.id)
      const refused = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/cancelCount', {
        countId: asked.data.id,
        reason: 'Miscounted the top shelf',
      })
      expect(refused.status).toBe(403)
      expect((await asGm(asked.data.id)).canCancel).toBe(true)
      const cancelled = await t.rpc<CountView>(k.gm.cookie, 'stores/cancelCount', {
        countId: asked.data.id,
        reason: 'Count the back shelf first',
      })
      expect(cancelled.data).toMatchObject({ status: 'cancelled', canCancel: false })
      const late = await t.rpc<Coded>(k.gm.cookie, 'approvals/approve', {
        id: approvalId,
        pin: PINS.tunde,
      })
      expect(late.status).not.toBe(200)
      const [event] = await auditFor(t, k.orgId, 'stock_count.cancelled', asked.data.id)
      expect(event?.after).toMatchObject({
        exception: 'stock_variance',
        status: 'cancelled',
        short: '126000.00',
      })
    })

    it('an expired request cancels its count, so the store can be counted again', async () => {
      const asked = await count(k.storekeeper, bar, { 'Hennessy VS (bottle)': '17' })
      expect(asked.data.status).toBe('pending_approval')
      await t.db.execute(sql`
        update approvals set expires_at = now() - interval '1 minute'
        where organization_id = ${k.orgId}::uuid and id = ${await approvalOf(asked.data.id)}::uuid`)
      await expireApprovals(t.db)
      const done = await asGm(asked.data.id)
      expect(done).toMatchObject({ status: 'cancelled', cancelReason: 'Approval expired' })
      const [event] = await auditFor(t, k.orgId, 'stock_count.cancelled', asked.data.id)
      expect(event?.after).toMatchObject({ exception: 'stock_variance' })
      const sheet = await t.rpc<CountSheet>(k.storekeeper.cookie, 'stores/countSheet', {
        storeId: bar.id,
      })
      expect(sheet.data.waiting).toBe(false)
    })

    it('only the owner changes the hotel limit, with a reason', async () => {
      const refused = await t.rpc<Coded>(k.gm.cookie, 'stores/setCountLimit', {
        propertyId: k.vi.id,
        limit: '500000',
        reason: 'Bigger stores',
      })
      expect(refused.status).toBe(403)
      const set = await t.rpc<{ limit: string }>(k.owner.cookie, 'stores/setCountLimit', {
        propertyId: k.vi.id,
        limit: '100000',
        reason: 'Bar stock is dear',
      })
      expect(set.data.limit).toBe('100000.00')
      const within = await count(k.storekeeper, bar, { 'Hennessy VS (bottle)': '18' })
      expect(within.data.status).toBe('posted')
      expect((await asGm(within.data.id)).total).toBe('-84000.00')
      const [posted] = await auditFor(t, k.orgId, 'stock_count.posted', within.data.id)
      expect(posted?.after).not.toHaveProperty('exception')
    })

    it('overages do not hide a shortage: the larger of the shortages and the net needs approval', async () => {
      // Limit ₦100,000.00: Hennessy 3 short (₦126,000.00), Star lager 200 over (₦130,000.00).
      const asked = await count(k.storekeeper, bar, {
        'Hennessy VS (bottle)': '15',
        'Star lager (bottle)': '298',
      })
      expect(asked.data.status).toBe('pending_approval')
      expect(await asGm(asked.data.id)).toMatchObject({
        total: '4000.00',
        short: '126000.00',
        over: '130000.00',
      })
      const [submitted] = await auditFor(t, k.orgId, 'stock_count.submitted', asked.data.id)
      expect(submitted?.after).toMatchObject({
        short: '126000.00',
        over: '130000.00',
        size: '126000.00',
        waits: true,
      })
      const no = await t.rpc<ApprovalView>(k.gm.cookie, 'approvals/decline', {
        id: await approvalOf(asked.data.id),
        comment: 'Recount both',
      })
      expect(no.status).toBe(200)
    })
  })

  async function approvalOf(countId: string): Promise<string> {
    const rows = await t.db.execute<{ id: string }>(sql`
      select approval_id as id from stock_counts
      where organization_id = ${k.orgId}::uuid and id = ${countId}::uuid`)
    return rows.rows[0]?.id ?? ''
  }

  describe('the ledger, the report and the import', () => {
    it('shows Stores against the ledger per stock account to finance', async () => {
      const overview = await t.rpc<StoresView>(k.finance.cookie, 'stores/overview', {
        propertyId: k.vi.id,
      })
      const food = overview.data.ledger?.find((l) => l.accountNumber === '1310')
      // No ledger opening balances in this test: the ledger holds only the counts' differences.
      expect(food).toMatchObject({
        stores: '48001.13',
        ledger: '-72000.13',
        difference: '120001.26',
      })
    })

    it('reads Stock & variance for the GM', async () => {
      const report = await t.rpc<ReportView>(k.gm.cookie, 'reports/get', {
        report: 'stock_variance',
        propertyId: k.vi.id,
        from: '2026-11-25',
        to: '2026-11-25',
      })
      expect(report.status).toBe(200)
      expect(report.data.figures[2]).toMatchObject({ label: 'Below reorder level' })
      expect(report.data.tables[1]?.rows.length).toBeGreaterThan(3)
    })

    it('imports items into a store with opening stock, and undo takes them back', async () => {
      const csv = Buffer.from(
        [
          'Store,Item,Category,Purchase unit,Issue unit,Issue units per purchase unit,Par,Reorder at,Opening quantity,Unit cost',
          'Kitchen store,Palm oil (litre),Food,jerrycan,litre,25,50,10,30,"1,850.00"',
          'Kitchen store,Tilapia (whole),Food,carton,kg,10,40,12,,',
          'Pantry,Rice (bag),Food,bag,bag,1,10,2,4,52000',
        ].join('\n'),
      ).toString('base64')
      const job = await t.rpc<DataImportJob & Coded>(k.owner.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'stock_items',
        fileName: 'stock-items.csv',
        content: csv,
      })
      expect(job.status).toBe(200)
      expect(job.data.counts.problems).toBe(1)
      const applied = await t.rpc<DataImportJob>(k.owner.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: true,
      })
      expect(applied.data.status).toBe('applied')
      expect(line(await seen(kitchen.id), 'Palm oil (litre)')).toMatchObject({
        onHand: '30.000',
        value: '55500.00',
      })
      const undone = await t.rpc<DataImportJob>(k.owner.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        reason: 'Wrong file',
      })
      expect(undone.data.status).toBe('undone')
      expect(line(await seen(kitchen.id), 'Palm oil (litre)')).toMatchObject({
        archived: true,
        onHand: '0.000',
      })
      const list = await t.rpc<{ items: StockItem[] }>(k.storekeeper.cookie, 'stores/items', {
        search: 'Palm oil',
      })
      expect(list.data.items[0]?.archived).toBe(true)
    })
  })

  describe('after go-live', () => {
    it('skips a row whose item was added to the store after the preview', async () => {
      const csv = Buffer.from(
        [
          'Store,Item,Category,Purchase unit,Issue unit,Issue units per purchase unit,Par,Reorder at,Opening quantity,Unit cost',
          'Kitchen store,Yam (tuber),Food,basket,tuber,20,60,15,,',
        ].join('\n'),
      ).toString('base64')
      const job = await t.rpc<DataImportJob & Coded>(k.owner.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'stock_items',
        fileName: 'yams.csv',
        content: csv,
      })
      expect(job.data.counts.ready).toBe(1)
      await item('Yam (tuber)', 'food', 'tuber', '20')
      await t.rpc(k.storekeeper.cookie, 'stores/addItem', {
        storeId: kitchen.id,
        itemId: items['Yam (tuber)']?.id,
        par: '60',
        reorder: '15',
      })
      const applied = await t.rpc<DataImportJob>(k.owner.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: false,
      })
      expect(applied.data.status).toBe('applied')
      expect(applied.data.counts).toMatchObject({ applied: 0, conflicts: 0 })
      expect(applied.data.duplicates[0]?.message).toBe(
        'Already in Vento: Yam (tuber) in Kitchen store',
      )
      const lines = (await seen(kitchen.id)).lines.filter((l) => l.name === 'Yam (tuber)')
      expect(lines).toHaveLength(1)
    })

    it('needs a reason to set opening stock once the hotel is live, and tells the owner', async () => {
      await setLive(t, k.vi.id, '2026-11-01')
      try {
        const yam = line(await seen(kitchen.id), 'Yam (tuber)')
        const opening = (reason?: string) =>
          t.rpc<StoreDetail & Coded>(k.storekeeper.cookie, 'stores/setOpening', {
            storeItemId: yam.storeItemId,
            quantity: '40',
            unitCost: '1500',
            ...(reason ? { reason } : {}),
            idempotencyKey: newId(),
          })
        const refused = await opening()
        expect(refused.status).toBe(400)
        expect(refused.data.data?.code).toBe('REASON_REQUIRED')
        const done = await opening('Found a forgotten delivery')
        expect(done.status).toBe(200)
        expect(done.data.live).toBe(true)
        const [event] = await auditFor(t, k.orgId, 'opening_stock.set', yam.storeItemId)
        expect(event?.reason).toBe('Found a forgotten delivery')
        expect(event?.after).toMatchObject({ exception: 'setup_changed', liveProperty: true })
      } finally {
        await setLive(t, k.vi.id, null)
      }
    })
  })

  describe('who sees what', () => {
    it('keeps an Ikeja store from Victoria Island staff and another group', async () => {
      const ikeja = await t.rpc<StoreDetail>(k.owner.cookie, 'stores/create', {
        propertyId: k.ikeja.id,
        name: 'Main store',
        kind: 'main',
      })
      expect(ikeja.status).toBe(200)
      expect((await get(k.storekeeper, ikeja.data.id)).status).toBe(404)
      const sheet = await t.rpc<Coded>(k.storekeeper.cookie, 'stores/countSheet', {
        storeId: ikeja.data.id,
      })
      expect(sheet.status).toBe(404)
      await switchFeature(t.db, k.otherOrgId, {
        feature: 'inventory',
        to: 'on',
        reason: 'Isolation',
      })
      expect((await get(k.other, kitchen.id)).status).toBe(404)
      const theirs = await t.rpc<Coded>(k.other.cookie, 'stores/overview', { propertyId: k.vi.id })
      expect(theirs.status).toBe(404)
      const theirCount = await t.rpc<Coded>(k.other.cookie, 'stores/count', {
        countId: (await auditFor(t, k.orgId, 'stock_count.posted'))[0]?.entityId,
      })
      expect(theirCount.status).toBe(404)
    })

    it('is off when the inventory switch is off', async () => {
      await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'off', reason: 'Switch test' })
      const off = await t.rpc<Coded>(k.owner.cookie, 'stores/overview', { propertyId: k.vi.id })
      await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Switch test' })
      expect(off.status).toBe(403)
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    })
  })
})
