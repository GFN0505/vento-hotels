// Night audit's open bills check against the test database (spec: docs/specs/stage-3-night-audit-open-bills.md):
// a check with lines, open or billed, blocks Run and is listed; an empty one is not a bill; posting it to a
// room clears it and, after the outlet's closing time, writes one pos_bill_open_past_closing exception.
import { addDays, type NightAuditState, newId, type PosCheck, type PosMenu } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { posOutlets } from '../db/schema/pos.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { folioOf, inHouse, type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('night audit open bills', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let emeka: Person
  let halima: Person
  let attendant: Person
  let menu: PosMenu
  let day = DAY
  let table = 0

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
  const guest = async (roomIndex = 0) => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return inHouse(t, k, day, roomIndex)
  }
  // A billed check: a Chapman (drink) and a Jollof (food).
  async function billed() {
    const id = newId()
    const tables = outlet().tables
    table = (table % tables.length) + 1
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: tables[table - 1]?.id,
      covers: 1,
    })
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 },
        { id: newId(), itemId: itemId('Jollof rice with chicken'), seat: 1, quantity: 1 },
      ],
    })
    const bill = await call<PosCheck>(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    return { id, total: bill.data.total }
  }
  const post = (
    who: Person,
    checkId: string,
    g: { stay: { id: string }; room: { id: string } },
    key = newId(),
  ) =>
    call<PosCheck>(who, 'pos/check/postToRoom', {
      ...stamp(),
      idempotencyKey: key,
      checkId,
      roomId: g.room.id,
      stayId: g.stay.id,
    })
  const posCharges = async (stayId: string, letter: 'A' | 'B' = 'A') =>
    (await folioOf(t, k.frontDesk, stayId, letter)).data.postings.items.filter(
      (p) => p.kind === 'charge' && (p.chargeCode === 'pos_food' || p.chargeCode === 'pos_drinks'),
    )

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    halima = await person(t, k.orgId, 'Halima Bello', 'cashier')
    attendant = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    for (const who of [emeka, halima, attendant]) await limitTo(t, k.owner, who, [k.vi.id])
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

  const state = async () =>
    (await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.vi.id })).data
      .checks
  const bills = async () => (await state()).find((c) => c.kind === 'open_bills')
  const ring = async (withLines: boolean) => {
    const id = newId()
    const tables = outlet().tables
    table = (table % tables.length) + 1
    await call(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: outlet().id,
      tableId: tables[table - 1]?.id,
      covers: 1,
    })
    if (withLines) {
      await call(emeka, 'pos/check/addLines', {
        ...stamp(),
        checkId: id,
        lines: [{ id: newId(), itemId: itemId('Chapman'), seat: 1, quantity: 1 }],
      })
    }
    return id
  }

  it('lists an open then billed check and blocks; an empty check is not a bill', async () => {
    expect(await bills()).toBeUndefined()
    await ring(false)
    expect(await bills()).toBeUndefined()
    const id = await ring(true)
    const open = await bills()
    expect(open).toMatchObject({ tone: 'block', step: 1, title: '1 POS bill still open' })
    expect(open?.detail).toContain('Calabash restaurant')
    expect(open?.detail).toContain('Emeka')
    await call<PosCheck>(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    expect((await bills())?.title).toBe('1 POS bill still open')
  })

  it('posting to a room closes it, and after closing time leaves one exception', async () => {
    // Closes at 10:00 on the day the check was rung: well before it is closed now.
    await t.db.update(posOutlets).set({ closesAt: '10:00' }).where(eq(posOutlets.id, outlet().id))
    const g = await guest()
    const id = await ring(true)
    await call(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    const before = (await state()).find((c) => c.kind === 'open_bills')
    expect(before?.title).toMatch(/POS bills? still open/)
    const key = newId()
    expect((await post(emeka, id, g, key)).status).toBe(200)
    expect((await post(emeka, id, g, key)).status).toBe(200)
    const events = await auditFor(t, k.orgId, 'pos_check.closed_past_closing', id)
    expect(events).toHaveLength(1)
    expect(events[0]?.after).toMatchObject({
      exception: 'pos_bill_open_past_closing',
      how: 'posted_to_room',
      closesAt: '10:00',
    })
  })
})
