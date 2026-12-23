// Bills, splits, merges and payments against the test database (spec:
// docs/specs/stage-3-bills-and-payments.md): a bill freezes what the total includes and a reprint is
// counted and an exception; a split's checks add up to the original to the kobo; a merge closes one
// check; a cashier on her open shift takes cash, a POS terminal's RRN or a transfer (Not confirmed),
// a waiter can't, a resend changes nothing, a check with a payment can't be changed.
import {
  checkTaxes,
  dec,
  newId,
  type PosCheck,
  type PosChecks,
  type PosFloor,
  type PosMenu,
} from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { koraFolios, openShift } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('bills, splits and payments', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Awaited<ReturnType<typeof koraFolios>>
  let emeka: Person
  let halima: Person
  let menu: PosMenu

  const stamp = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const outlet = () => {
    const found = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    if (!found) throw new Error('no Calabash')
    return found
  }
  const itemId = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found.id
  }
  const call = <T>(who: Person, path: string, body: object) => rpc<T>(t, who.cookie, path, body)

  // A check on a table: Chapman for seat 1, Star lager and Jollof for seat 2.
  async function check(table: string) {
    const id = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: outlet().tables.find((row) => row.name === table)?.id,
      covers: 2,
    })
    const lines = { chapman: newId(), lager: newId(), jollof: newId() }
    const added = await call<PosCheck>(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: lines.chapman, itemId: itemId('Chapman'), seat: 1, quantity: 1 },
        { id: lines.lager, itemId: itemId('Star lager'), seat: 2, quantity: 2 },
        { id: lines.jollof, itemId: itemId('Jollof rice with chicken'), seat: 2, quantity: 1 },
      ],
    })
    expect(added.status).toBe(200)
    return { id, lines, total: added.data.total }
  }
  const billIt = (who: Person, checkId: string, key = newId()) =>
    call<PosCheck>(who, 'pos/check/bill', { ...stamp(), idempotencyKey: key, checkId })
  const rrn = () => String(Math.floor(Math.random() * 9e11) + 1e11)
  const payCash = (checkId: string, amount: string, id = newId()) =>
    call<PosCheck>(halima, 'pos/check/pay', {
      ...stamp(),
      checkId,
      lines: [{ id, method: 'cash', amount }],
    })

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    halima = await person(t, k.orgId, 'Halima Bello', 'cashier')
    for (const who of [emeka, halima]) await limitTo(t, k.owner, who, [k.vi.id])
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: k.gm.userId, name: 'Femi Adeyemi' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: access }),
    )
    menu = (await call<PosMenu>(emeka, 'pos/menu', { propertyId: k.vi.id })).data
  }, 180_000)

  it('bills once, prints a counted reprint, and clears the bill when the check changes', async () => {
    const c = await check('1')
    const key = newId()
    const first = await billIt(emeka, c.id, key)
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({ status: 'billed', billCopies: 1 })
    // What the total includes adds up: net + each line + rounding = the total.
    const taxes = first.data.taxes
    expect(taxes).not.toBeNull()
    const sum = dec(taxes?.net ?? '0')
      .plus(taxes?.rounding ?? '0')
      .plus((taxes?.lines ?? []).reduce((s, line) => s.plus(line.amount), dec('0')))
    expect(sum.toFixed(2)).toBe(first.data.total)
    // A resend of the same key is a no-op; a new key is the reprint, "copy 2".
    expect((await billIt(emeka, c.id, key)).data.billCopies).toBe(1)
    const again = await billIt(emeka, c.id)
    expect(again.data.billCopies).toBe(2)
    const events = await auditFor(t, k.orgId, 'pos_check.bill_reprinted', c.id)
    expect(events).toHaveLength(1)
    expect(events[0]?.after).toMatchObject({ exception: 'pos_bill_reprinted', copy: 2 })
    // Adding an item takes the bill back: open, no taxes, to be billed again.
    const more = await call<PosCheck>(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: c.id,
      lines: [{ id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 }],
    })
    expect(more.data).toMatchObject({ status: 'open', taxes: null })
    // Billing again after the change is a new bill, not a reprint.
    const rebilled = await billIt(emeka, c.id)
    expect(rebilled.data).toMatchObject({ status: 'billed', billCopies: 1 })
    // An empty check has nothing to bill.
    const empty = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id: empty,
      outletId: outlet().id,
      tableId: outlet().tables.find((row) => row.name === '2')?.id,
      covers: 1,
    })
    expect((await billIt(emeka, empty)).data.data?.code).toBe('POS_NOTHING_TO_BILL')
  })

  it('splits by moving items: the checks add up to the original to the kobo, a resend adds none', async () => {
    const c = await check('3')
    const key = newId()
    const newCheck = newId()
    const body = {
      ...stamp(),
      idempotencyKey: key,
      checkId: c.id,
      parts: [{ id: newCheck, lineIds: [c.lines.lager, c.lines.jollof] }],
    }
    const split = await call<PosChecks>(emeka, 'pos/check/split', body)
    expect(split.status).toBe(200)
    const [original, part] = [
      split.data.checks.find((row) => row.id === c.id),
      split.data.checks.find((row) => row.id === newCheck),
    ]
    expect(original?.lines.map((line) => line.id)).toEqual([c.lines.chapman])
    expect(part?.lines).toHaveLength(2)
    expect(
      dec(original?.total ?? '0')
        .plus(part?.total ?? '0')
        .toFixed(2),
    ).toBe(c.total)
    expect(part?.number).not.toBe(original?.number)
    // The same command again changes nothing.
    const replay = await call<PosChecks>(emeka, 'pos/check/split', body)
    expect(replay.status).toBe(200)
    // Everything can't leave the check, and a line that isn't on it can't move.
    const all = await call(emeka, 'pos/check/split', {
      ...stamp(),
      checkId: newCheck,
      parts: [{ id: newId(), lineIds: part?.lines.map((line) => line.id) ?? [] }],
    })
    expect(all.data.data?.code).toBe('POS_SPLIT')
    const stray = await call(emeka, 'pos/check/split', {
      ...stamp(),
      checkId: c.id,
      parts: [{ id: newId(), lineIds: [c.lines.lager] }],
    })
    expect(stray.data.data?.code).toBe('POS_SPLIT')
  })

  it('merges two checks onto one and closes the other', async () => {
    const a = await check('5')
    const b = await check('6')
    const merged = await call<PosChecks>(emeka, 'pos/check/merge', {
      ...stamp(),
      checkId: a.id,
      fromCheckId: b.id,
    })
    expect(merged.status).toBe(200)
    const target = merged.data.checks.find((row) => row.id === a.id)
    expect(target?.lines).toHaveLength(6)
    expect(target?.total).toBe(dec(a.total).plus(b.total).toFixed(2))
    expect(merged.data.checks.find((row) => row.id === b.id)?.status).toBe('merged')
    const floor = await call<{ checks: PosCheck[] }>(emeka, 'pos/floor', {
      propertyId: k.vi.id,
      outletId: outlet().id,
    })
    expect(floor.data.checks.some((row) => row.id === b.id)).toBe(false)
    const closed = await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: b.id,
      lines: [{ id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 }],
    })
    expect(closed.data.data?.code).toBe('POS_CHECK_CLOSED')
  })

  it('takes payment only from a cashier on her open shift, on a billed check', async () => {
    const c = await check('7')
    // A waiter can't take payment.
    const waiter = await call(emeka, 'pos/check/pay', {
      ...stamp(),
      checkId: c.id,
      lines: [{ id: newId(), method: 'cash', amount: '1000.00' }],
    })
    expect(waiter.status).toBe(403)
    // Not billed yet, then billed with no shift open.
    expect((await payCash(c.id, c.total)).data.data?.code).toBe('POS_NOT_BILLED')
    await billIt(emeka, c.id)
    expect((await payCash(c.id, c.total)).data.data?.code).toBe('NO_OPEN_SHIFT')
    await openShift(t, k, halima)
    // Part, then too much, then the rest: paid.
    const part = await payCash(c.id, '1000.00')
    expect(part.status).toBe(200)
    expect(part.data).toMatchObject({ status: 'billed' })
    expect(part.data.payments).toHaveLength(1)
    const over = await payCash(c.id, dec(c.total).toFixed(2))
    expect(over.data.data?.code).toBe('POS_OVERPAID')
    // The payment can't change under the bill.
    const edit = await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: c.id,
      lines: [{ id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 }],
    })
    expect(edit.data.data?.code).toBe('POS_CHECK_PAID_PART')
    const restId = newId()
    const rest = dec(c.total).minus('1000').toFixed(2)
    const done = await payCash(c.id, rest, restId)
    expect(done.data).toMatchObject({ status: 'paid' })
    expect(done.data.payments.map((p) => p.amount)).toEqual(['1000.00', rest])
    // A resend of the payment returns the check; the audit holds each payment once.
    expect((await payCash(c.id, rest, restId)).status).toBe(200)
    expect(await auditFor(t, k.orgId, 'pos_check.payment_taken', c.id)).toHaveLength(2)
    // Paid checks are closed.
    expect((await payCash(c.id, '1.00')).data.data?.code).toBe('POS_CHECK_CLOSED')
  })

  it('takes a POS terminal slip and a transfer, each reference once, the transfer Not confirmed', async () => {
    const c = await check('8')
    await billIt(emeka, c.id)
    const slip = rrn()
    const terminal = await call<PosCheck>(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: c.id,
      lines: [
        {
          id: newId(),
          method: 'pos_terminal',
          amount: '2000.00',
          reference: slip,
          posTerminalId: k.terminal.id,
        },
      ],
    })
    expect(terminal.data.message).toBeUndefined()
    expect(terminal.status).toBe(200)
    expect(terminal.data.payments[0]).toMatchObject({ method: 'pos_terminal', notConfirmed: false })
    // The same slip on another check is refused; a short RRN is refused.
    const d = await check('9')
    await billIt(emeka, d.id)
    const reused = await call(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: d.id,
      lines: [
        {
          id: newId(),
          method: 'pos_terminal',
          amount: '2000.00',
          reference: slip,
          posTerminalId: k.terminal.id,
        },
      ],
    })
    expect(reused.data.data?.code).toBe('REFERENCE_USED')
    const short = await call(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: d.id,
      lines: [
        {
          id: newId(),
          method: 'pos_terminal',
          amount: '2000.00',
          reference: '123',
          posTerminalId: k.terminal.id,
        },
      ],
    })
    expect(short.data.data?.code).toBe('REFERENCE_INVALID')
    const transfer = await call<PosCheck>(halima, 'pos/check/pay', {
      ...stamp(),
      checkId: d.id,
      lines: [
        { id: newId(), method: 'bank_transfer', amount: '3000.00', reference: `100004${rrn()}` },
      ],
    })
    expect(transfer.status).toBe(200)
    expect(transfer.data.payments[0]).toMatchObject({ method: 'bank_transfer', notConfirmed: true })
  })

  // D56: 3 covers split by seat, then merged back, are 3 covers, not 4.
  it('moves covers with a seat split and puts them back on merge, both audited', async () => {
    const id = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: outlet().tables.find((row) => row.name === '11')?.id,
      covers: 3,
    })
    const seat = (n: number, item: string) => ({
      id: newId(),
      itemId: itemId(item),
      seat: n,
      quantity: 1,
    })
    const lines = [seat(1, 'Chapman'), seat(2, 'Star lager'), seat(3, 'Jollof rice with chicken')]
    await call(emeka, 'pos/check/addLines', { ...stamp(), checkId: id, lines })
    const [two, three] = [newId(), newId()]
    const split = await call<PosChecks>(emeka, 'pos/check/split', {
      ...stamp(),
      checkId: id,
      parts: [
        { id: two, lineIds: [lines[1]?.id ?? ''] },
        { id: three, lineIds: [lines[2]?.id ?? ''] },
      ],
    })
    expect(split.status).toBe(200)
    const covers = (checkId: string, from: PosChecks) =>
      from.checks.find((row) => row.id === checkId)?.covers
    expect([covers(id, split.data), covers(two, split.data), covers(three, split.data)]).toEqual([
      1, 1, 1,
    ])
    const splitEvents = await auditFor(t, k.orgId, 'pos_check.split', id)
    expect(splitEvents[0]?.before).toMatchObject({ covers: 3 })
    expect(splitEvents[0]?.after).toMatchObject({
      covers: 1,
      newChecks: [{ covers: 1 }, { covers: 1 }],
    })
    // Merged back one at a time: 2, then 3 again.
    const once = await call<PosChecks>(emeka, 'pos/check/merge', {
      ...stamp(),
      checkId: id,
      fromCheckId: two,
    })
    expect(covers(id, once.data)).toBe(2)
    const back = await call<PosChecks>(emeka, 'pos/check/merge', {
      ...stamp(),
      checkId: id,
      fromCheckId: three,
    })
    expect(covers(id, back.data)).toBe(3)
    const merges = await auditFor(t, k.orgId, 'pos_check.merged', id)
    expect(merges.map((event) => event.after)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ covers: 2 }),
        expect.objectContaining({ covers: 3 }),
      ]),
    )
  })

  it('gives a part of shared items only no covers of its own, so the covers still add up', async () => {
    const id = newId()
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: outlet().tables.find((row) => row.name === '12')?.id,
      covers: 1,
    })
    const [mine, shared] = [newId(), newId()]
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: mine, itemId: itemId('Chapman'), seat: 1, quantity: 1 },
        { id: shared, itemId: itemId('Star lager'), seat: null, quantity: 1 },
      ],
    })
    const part = newId()
    const split = await call<PosChecks>(emeka, 'pos/check/split', {
      ...stamp(),
      checkId: id,
      parts: [{ id: part, lineIds: [shared] }],
    })
    expect(split.status).toBe(200)
    expect(split.data.checks.map((row) => [row.id === id, row.covers]).sort()).toEqual([
      [false, 0],
      [true, 1],
    ])
  })

  // D10: the tablet's menu carries the rules in force, and the same calculation on them gives
  // the bill the server freezes, with each tax's rate.
  it("lists the bill's includes lines from the menu's rules as the server bills them", async () => {
    expect(menu.taxRules?.map((rule) => rule.kind)).toEqual(['service_charge', 'vat', 'state_tax'])
    // The rules are for the business date the floor reports, so the tablet sees when they're stale.
    const floor = await call<PosFloor>(emeka, 'pos/floor', {
      propertyId: k.vi.id,
      outletId: outlet().id,
    })
    expect(menu.taxRulesDate).toBeTruthy()
    expect(floor.data.businessDate).toBe(menu.taxRulesDate)
    const c = await check('13')
    const billed = await billIt(emeka, c.id)
    const lines = billed.data.lines.map((line) => ({
      total: line.lineTotal,
      category: menu.items.find((item) => item.id === line.itemId)?.taxCategory ?? 'exempt',
    }))
    expect(checkTaxes(lines, menu.taxRules ?? [])).toEqual(billed.data.taxes)
    expect(billed.data.taxes?.lines.map((line) => [line.name, line.ratePercent])).toEqual([
      ['Service charge', '10'],
      ['VAT', '7.5'],
      ['Lagos consumption tax', '5'],
    ])
  })

  it("keeps another group's checks out of reach", async () => {
    const c = await check('10')
    const seen = await rpc(t, k.other.cookie, 'pos/check/bill', { ...stamp(), checkId: c.id })
    expect([403, 404]).toContain(seen.status)
  })
})
