// Stage 5 brick 11 (docs/specs/stage-5-requisitions.md, "Tests"): draft, submit, approve by another,
// refused for the raiser, F&B manager refused for housekeeping, decline back to draft, cancel; issue
// part and full, "nothing more to come", refused for the raiser, refused beyond on hand without
// revealing it, quantities rounding to 0 refused; the issue journal by department, balanced,
// rounding; two issues at once; send within a hotel (no journal) and between hotels (journal by
// hotel), another company refused; receive full and short with transfer_short and the short
// journal; the receiving average cost for Q₀ > 0 and Q₀ = 0; cancel; Stores vs ledger with stock on
// the way; no journals with finance off; replays of issue, send and receive; property scoping and
// another group.
import {
  newId,
  type RequisitionDetail,
  type StockCheckResult,
  type StockItem,
  type StoreDetail,
  type StoresView,
  type TransferDetail,
  type TransferList,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { stockIssues } from '../db/schema/requisitions.ts'
import { stockMovements } from '../db/schema/stores.ts'
import { switchFeature } from '../features/switches.ts'
import { DAY, PINS } from '../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const MUSA = '4417'
const FEMI = '7430'
const BOLA = '1357'

type Req = RequisitionDetail & Coded
type Tr = TransferDetail & Coded

describe.skipIf(!url)('requisitions and transfers', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  let fnb: Person
  let hk: Person
  let bola: Person
  let kitchen: StoreDetail
  let viMain: StoreDetail
  let ikejaMain: StoreDetail
  let phMain: StoreDetail
  const items: Record<string, StockItem> = {}

  const line = (store: StoreDetail, name: string) => {
    const found = store.lines.find((l) => l.name === name)
    if (!found) throw new Error(`no line ${name}`)
    return found
  }
  const onHand = async (storeId: string, name: string) => {
    const store = (await t.rpc<StoreDetail>(k.owner.cookie, 'stores/get', { storeId })).data
    return store.lines.find((l) => l.name === name) ?? null
  }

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

  async function item(name: string, category: string, issueUnit: string) {
    const made = await t.rpc<StockItem & Coded>(k.owner.cookie, 'stores/createItem', {
      name,
      category,
      purchaseUnit: 'carton',
      issueUnit,
      perPurchase: '1',
    })
    if (made.status !== 200) throw new Error(`item failed: ${made.data.message}`)
    items[name] = made.data
  }

  async function add(store: StoreDetail, name: string, opening?: [string, string]) {
    const added = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/addItem', {
      storeId: store.id,
      itemId: items[name]?.id,
      par: '40',
      reorder: '12',
    })
    if (added.status !== 200) throw new Error(`add failed: ${added.data.message}`)
    if (!opening) return added.data
    const opened = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/setOpening', {
      storeItemId: line(added.data, name).storeItemId,
      quantity: opening[0],
      unitCost: opening[1],
      idempotencyKey: newId(),
    })
    if (opened.status !== 200) throw new Error(`opening failed: ${opened.data.message}`)
    return opened.data
  }

  const store = async (propertyId: string, name: string, kind: string) => {
    const made = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/create', {
      propertyId,
      name,
      kind,
    })
    if (made.status !== 200) throw new Error(`store failed: ${made.data.message}`)
    return made.data
  }

  const raise = (
    who: Person,
    from: StoreDetail,
    department: string,
    lines: Record<string, string>,
    key = newId(),
  ) =>
    t.rpc<Req>(who.cookie, 'requisitions/create', {
      propertyId: from.propertyId,
      storeId: from.id,
      department,
      lines: Object.entries(lines).map(([name, quantity]) => ({
        storeItemId: line(from, name).storeItemId,
        quantity,
      })),
      idempotencyKey: key,
    })
  const submit = (who: Person, r: RequisitionDetail) =>
    t.rpc<Req>(who.cookie, 'requisitions/submit', { requisitionId: r.id, version: r.version })
  const approve = (who: Person, r: RequisitionDetail, pin: string) =>
    t.rpc<Req>(who.cookie, 'requisitions/approve', { requisitionId: r.id, pin })
  const issue = (
    who: Person,
    r: RequisitionDetail,
    lines: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) =>
    t.rpc<Req>(who.cookie, 'requisitions/issue', {
      requisitionId: r.id,
      lines: r.lines.map((l) => ({ lineId: l.id, quantity: lines[l.name] ?? '0' })),
      pin: MUSA,
      idempotencyKey: newId(),
      ...extra,
    })
  const approved = async (who: Person, from: StoreDetail, lines: Record<string, string>) => {
    const made = await raise(who, from, 'kitchen', lines)
    const sent = await submit(who, made.data)
    const yes = await approve(fnb, sent.data, FEMI)
    if (yes.status !== 200) throw new Error(`approve failed: ${yes.data.message}`)
    return yes.data
  }
  const send = (
    who: Person,
    from: StoreDetail,
    to: StoreDetail,
    lines: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) =>
    t.rpc<Tr>(who.cookie, 'transfers/send', {
      fromStoreId: from.id,
      toStoreId: to.id,
      lines: Object.entries(lines).map(([name, quantity]) => ({
        storeItemId: line(from, name).storeItemId,
        quantity,
      })),
      pin: MUSA,
      idempotencyKey: newId(),
      ...extra,
    })
  const receive = (
    who: Person,
    tr: TransferDetail,
    lines: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) =>
    t.rpc<Tr>(who.cookie, 'transfers/receive', {
      transferId: tr.id,
      lines: tr.lines.flatMap((l) =>
        lines[l.name] === undefined ? [] : [{ lineId: l.id, quantity: lines[l.name] }],
      ),
      pin: BOLA,
      idempotencyKey: newId(),
      ...extra,
    })
  const ledgerAt = async (propertyId: string, account: string) => {
    const view = await t.rpc<StoresView>(k.finance.cookie, 'stores/overview', { propertyId })
    return view.data.ledger?.find((l) => l.accountNumber === account)
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Brick 11 tests' })
    fnb = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    await limitTo(t, k.owner, fnb, [k.vi.id])
    hk = await person(t, k.orgId, 'Grace Obi', 'housekeeping_supervisor')
    await limitTo(t, k.owner, hk, [k.vi.id])
    bola = await person(t, k.orgId, 'Bola Ade', 'storekeeper')
    await limitTo(t, k.owner, bola, [k.ikeja.id])
    for (const [who, pin] of [
      [k.storekeeper, MUSA],
      [fnb, FEMI],
      [bola, BOLA],
    ] as const) {
      const set = await t.rpc(who.cookie, 'pins/set', { pin, password: PASSWORD })
      if (set.status !== 200) throw new Error(`pin failed: ${set.data.message}`)
    }
    await item('Tilapia (whole)', 'food', 'kg')
    await item('Pepper (bag)', 'food', 'bag')
    await item('Rice (50kg bag)', 'food', 'bag')
    await item('Malt drink (can)', 'beverage', 'can')
    kitchen = await store(k.vi.id, 'Kitchen store', 'kitchen')
    viMain = await store(k.vi.id, 'Main store', 'main')
    ikejaMain = await store(k.ikeja.id, 'Main store', 'main')
    phMain = await store(k.ph.id, 'Main store', 'main')
    kitchen = await add(kitchen, 'Tilapia (whole)', ['12', '4800'])
    kitchen = await add(kitchen, 'Pepper (bag)', ['3', '333.3333'])
    viMain = await add(viMain, 'Rice (50kg bag)', ['10', '78000'])
    viMain = await add(viMain, 'Malt drink (can)', ['480', '400'])
    ikejaMain = await add(ikejaMain, 'Rice (50kg bag)', ['2', '80000'])
  })

  let rq: RequisitionDetail

  describe('requisitions', () => {
    it('keeps a draft, refuses an empty one and a quantity that rounds to 0', async () => {
      const empty = await t.rpc<Coded>(k.gm.cookie, 'requisitions/create', {
        propertyId: k.vi.id,
        storeId: kitchen.id,
        department: 'kitchen',
        lines: [],
        idempotencyKey: newId(),
      })
      expect(empty.status).toBe(400)
      expect(JSON.stringify(empty.data)).toMatch(/Add at least one item\./)
      const tiny = await raise(k.gm, kitchen, 'kitchen', { 'Tilapia (whole)': '0.0004' })
      expect(tiny.status).toBe(400)
      const key = newId()
      const made = await raise(k.gm, kitchen, 'kitchen', { 'Tilapia (whole)': '4' }, key)
      expect(made.status).toBe(200)
      rq = made.data
      expect(rq).toMatchObject({ status: 'draft', number: null, raisedByName: 'Tunde Bello' })
      expect(rq.lines[0]).toMatchObject({ asked: '4.000', issued: '0.000', toIssue: '4.000' })
      // A double tap makes one requisition.
      expect((await raise(k.gm, kitchen, 'kitchen', { 'Tilapia (whole)': '4' }, key)).data.id).toBe(
        rq.id,
      )
      expect(await auditFor(t, k.orgId, 'requisition.created', rq.id)).toHaveLength(1)
      const other = await t.rpc<Coded>(fnb.cookie, 'requisitions/update', {
        requisitionId: rq.id,
        version: rq.version,
        propertyId: k.vi.id,
        storeId: kitchen.id,
        department: 'kitchen',
        lines: [{ storeItemId: line(kitchen, 'Tilapia (whole)').storeItemId, quantity: '1' }],
      })
      expect(other.status).toBe(403)
    })

    it('is numbered on submit and approved by another with their PIN, never the raiser', async () => {
      const sent = await submit(k.gm, rq)
      expect(sent.data).toMatchObject({ status: 'submitted', number: 'RQ-VIC-0001' })
      const [submitted] = await auditFor(t, k.orgId, 'requisition.submitted', rq.id)
      expect(submitted).toMatchObject({
        actorMemberId: k.gm.memberId,
        actorName: 'Tunde Bello',
        businessDate: DAY,
        propertyId: k.vi.id,
      })
      expect((await submit(k.gm, rq)).data.status).toBe('submitted')
      const own = await approve(k.gm, sent.data, PINS.tunde)
      expect(own.data.data?.code).toBe('APPROVER_IS_REQUESTER')
      const wrong = await approve(fnb, sent.data, '0000')
      expect(wrong.data.data?.code).toBe('WRONG_PIN')
      const yes = await approve(fnb, sent.data, FEMI)
      expect(yes.data).toMatchObject({ status: 'approved', approvedByName: 'Femi Adeyemi' })
      const [event] = await auditFor(t, k.orgId, 'requisition.approved', rq.id)
      expect(event).toMatchObject({
        approverMemberId: fnb.memberId,
        actorMemberId: fnb.memberId,
        businessDate: DAY,
      })
      rq = yes.data
    })

    // D35/D37: each line shows what the store holds (blind counters see only "short"), and the
    // raiser is told someone else approves and issues it.
    it('shows stock on hand and short lines on the detail, and who raised it', async () => {
      const made = await raise(k.gm, kitchen, 'kitchen', { 'Pepper (bag)': '500' })
      const mine = await t.rpc<Req>(k.gm.cookie, 'requisitions/get', {
        requisitionId: made.data.id,
      })
      expect(mine.data.raisedByMe).toBe(true)
      expect(mine.data.lines[0]).toMatchObject({ short: true })
      expect(mine.data.lines[0]?.onHand).toMatch(/^\d+(\.\d+)?$/)
      const blind = await t.rpc<Req>(k.storekeeper.cookie, 'requisitions/get', {
        requisitionId: made.data.id,
      })
      expect(blind.data.raisedByMe).toBe(false)
      expect(blind.data.lines[0]).toMatchObject({ onHand: null, short: true })
      const gone = await t.rpc<Req>(k.gm.cookie, 'requisitions/cancel', {
        requisitionId: made.data.id,
        reason: 'Typed 500 by mistake',
      })
      expect(gone.status).toBe(200)
    })

    it('leaves housekeeping to the GM, declines back to draft, and the raiser cancels', async () => {
      const made = await raise(hk, viMain, 'housekeeping', { 'Rice (50kg bag)': '1' })
      expect(made.status).toBe(200)
      const sent = await submit(hk, made.data)
      const notFnb = await approve(fnb, sent.data, FEMI)
      expect(notFnb.data.data?.code).toBe('NOT_YOUR_DEPARTMENT')
      const no = await t.rpc<Req>(k.gm.cookie, 'requisitions/decline', {
        requisitionId: made.data.id,
        reason: 'Use the linen store',
      })
      expect(no.data).toMatchObject({
        status: 'draft',
        declined: { byName: 'Tunde Bello', comment: 'Use the linen store' },
      })
      const [declined] = await auditFor(t, k.orgId, 'requisition.declined', made.data.id)
      expect(declined).toMatchObject({
        actorMemberId: k.gm.memberId,
        reason: 'Use the linen store',
        businessDate: DAY,
      })
      const gone = await t.rpc<Req>(hk.cookie, 'requisitions/cancel', {
        requisitionId: made.data.id,
        reason: 'Not needed',
      })
      expect(gone.data.status).toBe('cancelled')
      expect(await auditFor(t, k.orgId, 'requisition.cancelled', made.data.id)).toHaveLength(1)
    })
  })

  describe('issuing', () => {
    it('refuses the raiser, too much, and an empty issue', async () => {
      const own = await t.rpc<Req>(k.gm.cookie, 'requisitions/issue', {
        requisitionId: rq.id,
        lines: [{ lineId: rq.lines[0]?.id, quantity: '1' }],
        pin: PINS.tunde,
        idempotencyKey: newId(),
      })
      expect(own.data.data?.code).toBe('ISSUER_IS_REQUESTER')
      expect((await issue(k.storekeeper, rq, { 'Tilapia (whole)': '5' })).data.data?.code).toBe(
        'ISSUE_TOO_MUCH',
      )
      expect((await issue(k.storekeeper, rq, {})).data.data?.code).toBe('ISSUE_EMPTY')
      expect((await issue(k.storekeeper, rq, {}, { nothingMore: true })).data.data?.code).toBe(
        'ISSUE_EMPTY',
      )
    })

    it('issues part, then the rest once on a replay, at average cost with its journal', async () => {
      const part = await issue(k.storekeeper, rq, { 'Tilapia (whole)': '1' })
      expect(part.data).toMatchObject({ status: 'approved' })
      expect(part.data.lines[0]).toMatchObject({ issued: '1.000', toIssue: '3.000' })
      const cancel = await t.rpc<Req>(fnb.cookie, 'requisitions/cancel', {
        requisitionId: rq.id,
        reason: 'Too late',
      })
      expect(cancel.data.data?.code).toBe('REQUISITION_NOT_CANCELLABLE')
      const key = newId()
      const rest = await issue(
        k.storekeeper,
        part.data,
        { 'Tilapia (whole)': '3' },
        {
          idempotencyKey: key,
        },
      )
      const again = await issue(
        k.storekeeper,
        part.data,
        { 'Tilapia (whole)': '3' },
        {
          idempotencyKey: key,
        },
      )
      expect(again.status).toBe(200)
      expect(rest.data.status).toBe('issued')
      expect(rest.data.issues).toHaveLength(2)
      expect((await onHand(kitchen.id, 'Tilapia (whole)'))?.onHand).toBe('8.000')
      // Musa doesn't see values; finance does.
      expect(again.data.issues.at(-1)).toMatchObject({ value: null, issuedByName: 'Musa Ibrahim' })
      const viewed = await t.rpc<Req>(k.finance.cookie, 'requisitions/get', {
        requisitionId: rq.id,
      })
      expect(viewed.data.issues.at(-1)?.value).toBe('14400.00')
      const number = viewed.data.issues.at(-1)?.journalNumber ?? null
      expect(await journalLines(number)).toEqual([
        ['5110', '14400.00', '0.00', 'food', k.vi.id],
        ['1310', '0.00', '14400.00', 'food', k.vi.id],
      ])
      const events = await auditFor(t, k.orgId, 'stock.issued', rq.id)
      expect(events.map((e) => (e.after as { status?: string }).status).sort()).toEqual([
        'approved',
        'issued',
      ])
      const moves = await t.db
        .select({ quantity: stockMovements.quantity, value: stockMovements.value })
        .from(stockMovements)
        .where(and(eq(stockMovements.organizationId, k.orgId), eq(stockMovements.kind, 'issue')))
      expect(moves).toHaveLength(2)
    })

    it('refuses more than on hand without saying how much, and rounds each line once', async () => {
      const big = await approved(k.gm, kitchen, { 'Tilapia (whole)': '30', 'Pepper (bag)': '1' })
      const refused = await issue(k.storekeeper, big, { 'Tilapia (whole)': '30' })
      expect(refused.data.data?.code).toBe('NOT_ENOUGH_STOCK')
      expect(refused.data.message).toBe(
        'Not enough Tilapia (whole) in the Kitchen store. Issue less, or count the store first.',
      )
      const done = await issue(
        k.storekeeper,
        big,
        { 'Tilapia (whole)': '2', 'Pepper (bag)': '1' },
        { nothingMore: true },
      )
      expect(done.data).toMatchObject({ status: 'issued', nothingMore: true })
      const view = await t.rpc<Req>(k.finance.cookie, 'requisitions/get', { requisitionId: big.id })
      // 2 × 4,800 + 1 × 333.3333 → 9,600.00 + 333.33
      expect(view.data.issues[0]?.value).toBe('9933.33')
      const lines = await journalLines(view.data.issues[0]?.journalNumber ?? null)
      const debit = lines.reduce((s, l) => s + Number(l[1]), 0)
      const credit = lines.reduce((s, l) => s + Number(l[2]), 0)
      expect(debit.toFixed(2)).toBe('9933.33')
      expect(credit.toFixed(2)).toBe('9933.33')
    })

    it('lets only one of two issues at once take the last of the stock', async () => {
      // 6 kg left: two requisitions of 4 kg each, issued together.
      const a = await approved(k.gm, kitchen, { 'Tilapia (whole)': '4' })
      const b = await approved(k.gm, kitchen, { 'Tilapia (whole)': '4' })
      const both = await Promise.all([
        issue(k.storekeeper, a, { 'Tilapia (whole)': '4' }),
        issue(k.storekeeper, b, { 'Tilapia (whole)': '4' }),
      ])
      expect(both.map((r) => r.status).sort()).toEqual([200, 409])
      expect((await onHand(kitchen.id, 'Tilapia (whole)'))?.onHand).toBe('2.000')
    })

    it('posts no journal with finance off', async () => {
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'off', reason: 'Test' })
      const small = await approved(k.gm, kitchen, { 'Pepper (bag)': '1' })
      const done = await issue(k.storekeeper, small, { 'Pepper (bag)': '1' })
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Test' })
      expect(done.data.status).toBe('issued')
      const [row] = await t.db
        .select({ journalId: stockIssues.journalId })
        .from(stockIssues)
        .where(
          and(eq(stockIssues.organizationId, k.orgId), eq(stockIssues.requisitionId, small.id)),
        )
      expect(row?.journalId).toBeNull()
    })
  })

  let tr: TransferDetail

  describe('transfers', () => {
    it('sends within a hotel with no journal, and the item joins the store on receipt', async () => {
      const sent = await send(k.storekeeper, viMain, kitchen, { 'Rice (50kg bag)': '1' })
      expect(sent.status).toBe(200)
      expect(sent.data).toMatchObject({
        status: 'sent',
        number: 'TR-VIC-0001',
        betweenHotels: false,
      })
      const view = await t.rpc<Tr>(k.finance.cookie, 'transfers/get', { transferId: sent.data.id })
      expect(view.data.journals.send).toBeNull()
      const got = await t.rpc<Tr>(k.storekeeper.cookie, 'transfers/receive', {
        transferId: sent.data.id,
        lines: sent.data.lines.map((l) => ({ lineId: l.id, quantity: l.sent })),
        pin: MUSA,
        idempotencyKey: newId(),
      })
      expect(got.data.status).toBe('received')
      expect(await onHand(kitchen.id, 'Rice (50kg bag)')).toMatchObject({
        onHand: '1.000',
        averageCost: '78000.0000',
      })
    })

    it('refuses another company, the same store and more than on hand', async () => {
      expect(
        (await send(k.storekeeper, viMain, phMain, { 'Rice (50kg bag)': '1' })).data.data?.code,
      ).toBe('TRANSFER_OTHER_COMPANY')
      expect(
        (await send(k.storekeeper, viMain, viMain, { 'Rice (50kg bag)': '1' })).data.data?.code,
      ).toBe('TRANSFER_SAME_STORE')
      const much = await send(k.storekeeper, viMain, ikejaMain, { 'Rice (50kg bag)': '90' })
      expect(much.data.data?.code).toBe('NOT_ENOUGH_STOCK')
      expect(much.data.message).toBe(
        'Not enough Rice (50kg bag) in the Main store. Send less, or count the store first.',
      )
    })

    // D39 (stage-6 test fixes): for someone who sees quantities, a send the store can't cover is
    // refused before the PIN is read, so a wrong PIN never counts against a send that couldn't go.
    it('refuses more than on hand before reading the PIN, for those who see quantities', async () => {
      const much = await send(k.gm, viMain, ikejaMain, { 'Rice (50kg bag)': '90' }, { pin: '0000' })
      expect(much.data.data?.code).toBe('NOT_ENOUGH_STOCK')
      // The same wrong PIN on a send the store can cover is read, and refused for the PIN.
      const wrong = await send(k.gm, viMain, ikejaMain, { 'Rice (50kg bag)': '1' }, { pin: '0000' })
      expect(wrong.data.data?.code).not.toBe('NOT_ENOUGH_STOCK')
      expect(wrong.status).not.toBe(200)
    })

    // Review: a blind counter must not read the store by trying quantities. Before the PIN, too
    // much and enough get the same answer (the PIN's); only after a right PIN is too much refused.
    it('tells a blind counter nothing about the stock before their PIN', async () => {
      const much = await send(
        k.storekeeper,
        viMain,
        ikejaMain,
        { 'Rice (50kg bag)': '90' },
        {
          pin: '0000',
        },
      )
      const enough = await send(
        k.storekeeper,
        viMain,
        ikejaMain,
        { 'Rice (50kg bag)': '1' },
        {
          pin: '0000',
        },
      )
      expect(much.status).toBe(enough.status)
      expect(much.data.data?.code).toBe(enough.data.data?.code)
      expect(much.data.data?.code).not.toBe('NOT_ENOUGH_STOCK')
      const afterPin = await send(k.storekeeper, viMain, ikejaMain, { 'Rice (50kg bag)': '90' })
      expect(afterPin.data.data?.code).toBe('NOT_ENOUGH_STOCK')
    })

    it('checks stock before Send for those who see quantities, and refuses blind counters', async () => {
      const lines = [
        { storeItemId: line(viMain, 'Rice (50kg bag)').storeItemId, quantity: '90' },
        { storeItemId: line(viMain, 'Malt drink (can)').storeItemId, quantity: '1' },
      ]
      const ask = (who: Person) =>
        t.rpc<StockCheckResult & Coded>(who.cookie, 'requisitions/checkStock', {
          storeId: viMain.id,
          lines,
        })
      for (const blind of [k.storekeeper, hk]) {
        const refused = await ask(blind)
        expect(refused.status).toBe(403)
        expect(refused.data.data?.code).toBe('STOCK_BLIND')
      }
      const seen = await ask(k.gm)
      expect(seen.data.lines[0]).toMatchObject({ short: true })
      expect(seen.data.lines[0]?.onHand).toMatch(/^\d+\.000$/)
      expect(seen.data.lines[1]).toMatchObject({ short: false })
      await switchFeature(t.db, k.otherOrgId, {
        feature: 'inventory',
        to: 'on',
        reason: 'Brick 11 tests',
      })
      expect((await ask(k.other)).status).toBe(404)
      const ikejaOnly = await person(t, k.orgId, 'Ngozi Ikeja', 'general_manager')
      await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
      expect((await ask(ikejaOnly)).status).toBe(404)
      expect((await ask(k.frontDesk)).status).toBe(403)
    })

    it('sends between hotels once on a replay, moving the value by hotel, shown on the way', async () => {
      const before = await ledgerAt(k.vi.id, '1320')
      const key = newId()
      const lines = { 'Rice (50kg bag)': '2', 'Malt drink (can)': '48' }
      const sent = await send(k.storekeeper, viMain, ikejaMain, lines, { idempotencyKey: key })
      const again = await send(k.storekeeper, viMain, ikejaMain, lines, { idempotencyKey: key })
      expect(again.data.id).toBe(sent.data.id)
      tr = sent.data
      expect(tr).toMatchObject({ number: 'TR-VIC-0002', betweenHotels: true, status: 'sent' })
      const [sentEvent] = await auditFor(t, k.orgId, 'transfer.sent', tr.id)
      expect(sentEvent).toMatchObject({
        actorMemberId: k.storekeeper.memberId,
        actorName: 'Musa Ibrahim',
        businessDate: DAY,
        propertyId: k.vi.id,
      })
      expect((await onHand(viMain.id, 'Malt drink (can)'))?.onHand).toBe('432.000')
      const view = await t.rpc<Tr>(k.finance.cookie, 'transfers/get', { transferId: tr.id })
      expect(view.data.sentValue).toBe('175200.00')
      expect(await journalLines(view.data.journals.send)).toEqual([
        ['1310', '156000.00', '0.00', 'food', k.ikeja.id],
        ['1310', '0.00', '156000.00', 'food', k.vi.id],
        ['1320', '19200.00', '0.00', 'beverage', k.ikeja.id],
        ['1320', '0.00', '19200.00', 'beverage', k.vi.id],
      ])
      const after = await ledgerAt(k.vi.id, '1320')
      expect(after).toMatchObject({ onTheWay: '19200.00', difference: before?.difference })
      const incoming = await t.rpc<TransferList>(bola.cookie, 'transfers/list', {
        propertyId: k.ikeja.id,
        filter: 'to_receive',
      })
      expect(incoming.data.items.map((i) => i.number)).toEqual(['TR-VIC-0002'])
      expect(incoming.data.items[0]?.incoming).toBe(true)
    })

    it('is received only at the receiving hotel, every line, a reason when short', async () => {
      const musa = await t.rpc<Tr>(k.storekeeper.cookie, 'transfers/receive', {
        transferId: tr.id,
        lines: tr.lines.map((l) => ({ lineId: l.id, quantity: l.sent })),
        pin: MUSA,
        idempotencyKey: newId(),
      })
      expect(musa.status).toBe(403)
      expect((await receive(bola, tr, { 'Rice (50kg bag)': '2' })).data.data?.code).toBe(
        'RECEIVE_EVERY_LINE',
      )
      expect(
        (await receive(bola, tr, { 'Rice (50kg bag)': '3', 'Malt drink (can)': '48' })).data.data
          ?.code,
      ).toBe('RECEIVE_OVER_SENT')
      expect(
        (await receive(bola, tr, { 'Rice (50kg bag)': '2', 'Malt drink (can)': '46' })).data.data
          ?.code,
      ).toBe('REASON_REQUIRED')
    })

    it('receives short once on a replay: transfer_short, the short journal, the new average', async () => {
      const before = await ledgerAt(k.ikeja.id, '1320')
      const key = newId()
      const lines = { 'Rice (50kg bag)': '2', 'Malt drink (can)': '46' }
      const extra = { reason: 'Two cans crushed in the bus', idempotencyKey: key }
      const got = await receive(bola, tr, lines, extra)
      const again = await receive(bola, tr, lines, extra)
      expect(again.status).toBe(200)
      expect(got.data).toMatchObject({
        status: 'received',
        shortQuantity: '2.000',
        received: { byName: 'Bola Ade', reason: 'Two cans crushed in the bus' },
      })
      const [event] = await auditFor(t, k.orgId, 'transfer.received', tr.id)
      expect(event?.after).toMatchObject({
        exception: 'transfer_short',
        liveProperty: false,
        route: 'Main store → Kora Ikeja GRA',
        shortWords: '2 short',
        shortValue: '800.00',
      })
      const view = await t.rpc<Tr>(k.finance.cookie, 'transfers/get', { transferId: tr.id })
      expect(view.data.shortValue).toBe('800.00')
      expect(await journalLines(view.data.journals.receive)).toEqual([
        ['5120', '800.00', '0.00', 'beverage', k.ikeja.id],
        ['1320', '0.00', '800.00', 'beverage', k.ikeja.id],
      ])
      // Q₀ > 0: (2 × 80,000 + 2 × 78,000) / 4; Q₀ = 0: the sending store's cost.
      expect(await onHand(ikejaMain.id, 'Rice (50kg bag)')).toMatchObject({
        onHand: '4.000',
        averageCost: '79000.0000',
      })
      expect(await onHand(ikejaMain.id, 'Malt drink (can)')).toMatchObject({
        onHand: '46.000',
        averageCost: '400.0000',
      })
      const after = await ledgerAt(k.ikeja.id, '1320')
      expect(after).toMatchObject({ onTheWay: '0.00', difference: before?.difference })
    })

    it('cancels before it is received, at the sending hotel, reversing stock and journal', async () => {
      const sent = await send(k.storekeeper, viMain, ikejaMain, { 'Rice (50kg bag)': '1' })
      const there = await t.rpc<Tr>(bola.cookie, 'transfers/cancel', {
        transferId: sent.data.id,
        reason: 'Bus broke down',
      })
      expect(there.status).toBe(403)
      const gone = await t.rpc<Tr>(k.storekeeper.cookie, 'transfers/cancel', {
        transferId: sent.data.id,
        reason: 'Bus broke down',
      })
      expect(gone.data).toMatchObject({
        status: 'cancelled',
        cancelled: { reason: 'Bus broke down' },
      })
      expect((await onHand(viMain.id, 'Rice (50kg bag)'))?.onHand).toBe('7.000')
      const view = await t.rpc<Tr>(k.finance.cookie, 'transfers/get', { transferId: sent.data.id })
      expect(await journalLines(view.data.journals.cancel)).toEqual([
        ['1310', '78000.00', '0.00', 'food', k.vi.id],
        ['1310', '0.00', '78000.00', 'food', k.ikeja.id],
      ])
      const late = await receive(bola, sent.data, { 'Rice (50kg bag)': '1' })
      expect(late.data.data?.code).toBe('TRANSFER_NOT_RECEIVABLE')
      expect(await auditFor(t, k.orgId, 'transfer.cancelled', sent.data.id)).toHaveLength(1)
    })
  })

  describe('two at once', () => {
    it('receives a transfer once when two receive it together', async () => {
      const sent = await send(k.storekeeper, viMain, ikejaMain, { 'Malt drink (can)': '6' })
      const both = await Promise.all([
        receive(bola, sent.data, { 'Malt drink (can)': '6' }),
        receive(bola, sent.data, { 'Malt drink (can)': '6' }),
      ])
      expect(both.map((r) => r.status).sort()).toEqual([200, 409])
      expect(both.find((r) => r.status === 409)?.data.data?.code).toBe('TRANSFER_NOT_RECEIVABLE')
      const ins = await t.db
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.organizationId, k.orgId),
            eq(stockMovements.transferId, sent.data.id),
            eq(stockMovements.kind, 'transfer_in'),
          ),
        )
      expect(ins).toHaveLength(1)
    })

    it('lets exactly one of a receive and a cancel win, leaving the stock consistent', async () => {
      const sent = await send(k.storekeeper, viMain, ikejaMain, { 'Malt drink (can)': '4' })
      const [got, gone] = await Promise.all([
        receive(bola, sent.data, { 'Malt drink (can)': '4' }),
        t.rpc<Tr>(k.storekeeper.cookie, 'transfers/cancel', {
          transferId: sent.data.id,
          reason: 'Sent by mistake',
        }),
      ])
      expect([got.status, gone.status].sort()).toEqual([200, 409])
      const moves = await t.db
        .select({ kind: stockMovements.kind, reversesId: stockMovements.reversesId })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.organizationId, k.orgId),
            eq(stockMovements.transferId, sent.data.id),
          ),
        )
      const view = await t.rpc<Tr>(k.finance.cookie, 'transfers/get', { transferId: sent.data.id })
      if (got.status === 200) {
        expect(view.data.status).toBe('received')
        expect(moves.filter((m) => m.kind === 'transfer_in')).toHaveLength(1)
        expect(moves.filter((m) => m.reversesId !== null)).toHaveLength(0)
      } else {
        expect(view.data.status).toBe('cancelled')
        expect(moves.filter((m) => m.kind === 'transfer_in')).toHaveLength(0)
        expect(moves.filter((m) => m.reversesId !== null)).toHaveLength(1)
      }
    })

    it('lets only one of two sends take the last of the stock', async () => {
      await item('Sugar (bag)', 'food', 'bag')
      viMain = await add(viMain, 'Sugar (bag)', ['3', '25000'])
      const both = await Promise.all([
        send(k.storekeeper, viMain, kitchen, { 'Sugar (bag)': '2' }),
        send(k.storekeeper, viMain, kitchen, { 'Sugar (bag)': '2' }),
      ])
      expect(both.map((r) => r.status).sort()).toEqual([200, 409])
      expect(both.find((r) => r.status === 409)?.data.data?.code).toBe('NOT_ENOUGH_STOCK')
      expect((await onHand(viMain.id, 'Sugar (bag)'))?.onHand).toBe('1.000')
    })
  })

  describe('who sees what', () => {
    let ikejaGm: Person
    beforeAll(async () => {
      await switchFeature(t.db, k.otherOrgId, {
        feature: 'inventory',
        to: 'on',
        reason: 'Brick 11 tests',
      })
      ikejaGm = await person(t, k.orgId, 'Ifeoma Ikeja', 'general_manager')
      await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    })

    it('keeps a one-hotel member to their hotel and another group out', async () => {
      const read = await t.rpc<Coded>(bola.cookie, 'requisitions/get', { requisitionId: rq.id })
      expect(read.status).toBe(404)
      const list = await t.rpc<Coded>(bola.cookie, 'requisitions/list', { propertyId: k.vi.id })
      expect(list.status).toBe(404)
      const outsider = await t.rpc<Coded>(k.other.cookie, 'requisitions/get', {
        requisitionId: rq.id,
      })
      expect(outsider.status).toBe(404)
      const theirs = await t.rpc<Coded>(k.other.cookie, 'transfers/get', { transferId: tr.id })
      expect(theirs.status).toBe(404)
      const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'requisitions/list', {
        propertyId: k.vi.id,
      })
      expect(desk.status).toBe(403)
      // The sending storekeeper still sees the transfer, without values.
      const musa = await t.rpc<Tr>(k.storekeeper.cookie, 'transfers/get', { transferId: tr.id })
      expect(musa.data).toMatchObject({ sentValue: null, shortValue: null })
    })

    it('refuses changes by id from another group, and from another hotel of the group', async () => {
      const waiting = await raise(k.gm, kitchen, 'kitchen', { 'Pepper (bag)': '1' })
      const asked = (await submit(k.gm, waiting.data)).data
      const toIssue = await approved(k.gm, kitchen, { 'Pepper (bag)': '1' })
      const onTheWay = (await send(k.storekeeper, viMain, kitchen, { 'Malt drink (can)': '1' }))
        .data
      const tries = (who: Person, pin: string) => [
        t.rpc<Coded>(who.cookie, 'requisitions/approve', { requisitionId: asked.id, pin }),
        t.rpc<Coded>(who.cookie, 'requisitions/cancel', {
          requisitionId: asked.id,
          reason: 'Not ours',
        }),
        t.rpc<Coded>(who.cookie, 'requisitions/issue', {
          requisitionId: toIssue.id,
          lines: toIssue.lines.map((l) => ({ lineId: l.id, quantity: '1' })),
          pin,
          idempotencyKey: newId(),
        }),
        t.rpc<Coded>(who.cookie, 'transfers/send', {
          fromStoreId: viMain.id,
          toStoreId: kitchen.id,
          lines: [{ storeItemId: line(viMain, 'Malt drink (can)').storeItemId, quantity: '1' }],
          pin,
          idempotencyKey: newId(),
        }),
        t.rpc<Coded>(who.cookie, 'transfers/receive', {
          transferId: onTheWay.id,
          lines: onTheWay.lines.map((l) => ({ lineId: l.id, quantity: l.sent })),
          pin,
          idempotencyKey: newId(),
        }),
      ]
      const outsider = await Promise.all(tries(k.other, '1111'))
      expect(outsider.map((r) => r.status)).toEqual([404, 404, 404, 404, 404])
      // Ikeja's GM approves and cancels requisitions, but not Victoria Island's.
      const gm = await Promise.all(tries(ikejaGm, '1111').slice(0, 2))
      expect(gm.map((r) => r.status)).toEqual([404, 404])
      // Ikeja's storekeeper issues, sends and receives, but not at Victoria Island.
      const keeper = await Promise.all(tries(bola, BOLA).slice(2))
      expect(keeper.map((r) => r.status)).toEqual([404, 404, 404])
      // Nothing moved: the requisitions and the transfer are as they were.
      const still = await t.rpc<Req>(k.gm.cookie, 'requisitions/get', { requisitionId: asked.id })
      expect(still.data.status).toBe('submitted')
      const open = await t.rpc<Tr>(k.storekeeper.cookie, 'transfers/get', {
        transferId: onTheWay.id,
      })
      expect(open.data.status).toBe('sent')
    })
  })
})
