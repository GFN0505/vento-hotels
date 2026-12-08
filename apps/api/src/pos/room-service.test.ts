// Room service by phone against the test database (spec: docs/specs/stage-3-room-service.md): an
// order is opened at the Room service outlet against a room with a guest in house, takes lines at
// room-service prices, and Send makes a ticket per station that reads "Room 502" on the kitchen
// display; a room with no guest is refused (and so is a table, or a room at a table outlet);
// another group and a waiter limited to another hotel can't open one; night audit's open-bills check
// lists it as "Room service · Room 502"; post to room settles it on the guest's folio.
import {
  addDays,
  dec,
  type KitchenBoard,
  type NightAuditState,
  newId,
  type PosCheck,
  type PosFloor,
  type PosInHouse,
  type PosMenu,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { stays } from '../db/schema/reservations.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { folioOf, inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

type Guest = Awaited<ReturnType<typeof inHouse>>

describe.skipIf(!url)('room service by phone', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let emeka: Person
  let abujaWaiter: Person
  let menu: PosMenu
  let day = DAY
  let room = 0

  const stamp = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const outletNamed = (name: string) => {
    const found = menu.outlets.find((o) => o.name === name)
    if (!found) throw new Error(`no ${name}`)
    return found
  }
  const roomService = () => outletNamed('Room service')
  const itemId = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found.id
  }
  const call = <T>(who: Person, path: string, body: object) => rpc<T>(t, who.cookie, path, body)
  const code = (response: { data: unknown }) =>
    (response.data as { data?: { code?: string } }).data?.code
  const guest = async () => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    room = (room + 1) % 4
    return inHouse(t, k, day, room)
  }
  const openFor = (who: Person, g: Guest, id = newId(), outletId = roomService().id) =>
    call<PosCheck>(who, 'pos/check/open', {
      ...stamp(),
      id,
      outletId,
      room: { roomId: g.room.id, stayId: g.stay.id },
      covers: 1,
    })
  // Goat meat pepper soup and a Chapman, sent.
  async function order(g: Guest) {
    const id = newId()
    const opened = await openFor(emeka, g, id)
    expect(opened.status).toBe(200)
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [
        { id: newId(), itemId: itemId('Goat meat pepper soup'), seat: null, quantity: 1 },
        { id: newId(), itemId: itemId('Chapman'), seat: null, quantity: 1 },
      ],
    })
    const sent = await call<PosCheck>(emeka, 'pos/check/send', { ...stamp(), checkId: id })
    return { id, check: sent.data }
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    abujaWaiter = await person(t, k.orgId, 'Bisi Lawal', 'waiter')
    await limitTo(t, k.owner, emeka, [k.vi.id])
    await limitTo(t, k.owner, abujaWaiter, [k.ikeja.id])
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

  it('sets up Room service with no tables, its own prices and the three stations', async () => {
    const outlet = roomService()
    expect(outlet).toMatchObject({ kind: 'room_service', closesAt: '23:30', tables: [] })
    const soup = menu.items.find((row) => row.name === 'Goat meat pepper soup')
    expect(soup?.prices.find((p) => p.outletId === outlet.id)?.price).toBe('12000.00')
    for (const name of ['KITCHEN-1', 'GRILL-1', 'BAR-2']) {
      expect(menu.stations.find((s) => s.name === name)?.outletIds).toContain(outlet.id)
    }
    // No tables at a room-service outlet.
    const table = await rpc(t, k.gm.cookie, 'pos/saveTable', {
      propertyId: k.vi.id,
      outletId: outlet.id,
      area: 'Rooms',
      name: '1',
      seats: 2,
      shape: 'round',
    })
    expect((table.data as { data?: { code?: string } }).data?.code).toBe('POS_NO_TABLES')
  })

  it('opens an order for an in-house room, prices it there, sends a ticket per station', async () => {
    const g = await guest()
    const { id, check } = await order(g)
    expect(check).toMatchObject({
      tableId: null,
      room: { roomId: g.room.id, stayId: g.stay.id, number: g.room.number },
      total: '18500.00',
    })
    expect(check.room?.guestName).toMatch(/\S+ \S+/)
    expect(check.lines.every((line) => line.status === 'sent' && line.seat === null)).toBe(true)
    const floor = await call<PosFloor>(emeka, 'pos/floor', {
      propertyId: k.vi.id,
      outletId: roomService().id,
    })
    expect(floor.data.outlet.kind).toBe('room_service')
    expect(floor.data.checks.map((row) => row.id)).toContain(id)
    const [opened] = await auditFor(t, k.orgId, 'pos_check.opened', id)
    expect(opened?.after).toMatchObject({ room: g.room.number, stayId: g.stay.id })
    // A resend of the same open returns the same order.
    const again = await call<PosCheck>(emeka, 'pos/check/open', {
      ...stamp(),
      id,
      outletId: roomService().id,
      room: { roomId: g.room.id, stayId: g.stay.id },
      covers: 1,
    })
    expect(again.data.id).toBe(id)
  })

  it("the kitchen display's ticket reads Room service · Room 502, with no table", async () => {
    const g = await guest()
    const { id } = await order(g)
    const response = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: {
        json: {
          name: 'KDS-VI-09',
          kind: 'kitchen_display',
          propertyId: k.vi.id,
          stationIds: menu.stations.map((s) => s.id),
        },
      },
    })
    expect(response.status).toBe(200)
    const cookie =
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith('vento_device='))
        ?.split(';')[0] ?? ''
    const board = (await rpc<KitchenBoard>(t, cookie, 'kitchen/board', undefined)).data
    if (board.status !== 'ready') throw new Error(`board is ${board.status}`)
    const [number] = (await auditFor(t, k.orgId, 'pos_check.opened', id)).map(
      (event) => (event.after as { number: number }).number,
    )
    const mine = board.tickets.filter((ticket) => ticket.checkNumber === number)
    expect(mine.map((ticket) => ticket.station).sort()).toEqual(['BAR-2', 'KITCHEN-1'])
    for (const ticket of mine) {
      expect(ticket).toMatchObject({
        outlet: 'Room service',
        room: g.room.number,
        table: g.room.number,
      })
    }
  })

  it('refuses a room with no guest in house, a table here, and a room at a table outlet', async () => {
    const g = await guest()
    const other = await guest()
    // A stay that isn't in that room, or no stay at all: nobody in house there.
    for (const empty of [
      { ...g, room: other.room },
      { ...g, stay: { ...g.stay, id: newId() } },
    ]) {
      const refused = await openFor(emeka, empty)
      const problem = refused.data as unknown as { message: string; data?: { code?: string } }
      expect(problem.data?.code).toBe('POS_ROOM_NOT_IN_HOUSE')
      expect(problem.message).toBe(`Room ${empty.room.number} has no guest in house.`)
    }
    // A room at Calabash, or a table at Room service.
    const atCalabash = await openFor(emeka, other, newId(), outletNamed('Calabash restaurant').id)
    expect(atCalabash.status).toBe(404)
    const tableHere = await call(emeka, 'pos/check/open', {
      ...stamp(),
      id: newId(),
      outletId: roomService().id,
      tableId: outletNamed('Calabash restaurant').tables[0]?.id,
      covers: 1,
    })
    expect(tableHere.status).toBe(404)
  })

  it('another group and a waiter limited to another hotel never open one', async () => {
    const g = await guest()
    expect((await openFor(k.other, g)).status).not.toBe(200)
    expect((await openFor(abujaWaiter, g)).status).not.toBe(200)
    const floor = await call(abujaWaiter, 'pos/floor', {
      propertyId: k.vi.id,
      outletId: roomService().id,
    })
    expect(floor.status).not.toBe(200)
  })

  it('night audit lists it as Room service · Room 502; posting it to the room closes it', async () => {
    const g = await guest()
    const { id } = await order(g)
    const bills = async () =>
      (
        await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.vi.id })
      ).data.checks.find((c) => c.kind === 'open_bills')
    const listed = await bills()
    expect(listed?.tone).toBe('block')
    expect(listed?.detail).toContain(`Room service · Room ${g.room.number} · ₦18,500.00`)
    const billed = await call<PosCheck>(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    expect(billed.data.status).toBe('billed')
    const posted = await call<PosCheck>(emeka, 'pos/check/postToRoom', {
      ...stamp(),
      checkId: id,
      roomId: g.room.id,
      stayId: g.stay.id,
    })
    expect(posted.data.status).toBe('posted_to_room')
    const charges = (await folioOf(t, k.frontDesk, g.stay.id, 'A')).data.postings.items.filter(
      (p) => p.kind === 'charge' && (p.chargeCode === 'pos_food' || p.chargeCode === 'pos_drinks'),
    )
    expect(charges.reduce((sum, p) => sum.plus(p.gross), dec('0')).toFixed(2)).toBe('18500.00')
    expect(
      charges.every((p) => p.description.includes(`Room service · Room ${g.room.number}`)),
    ).toBe(true)
    // Rooms are reused by earlier tests: one fewer of this room's orders is listed.
    const count = (detail: string | null | undefined) =>
      (detail ?? '').split('; ').filter((row) => row.includes(`Room ${g.room.number} ·`)).length
    expect(count((await bills())?.detail)).toBe(count(listed?.detail) - 1)
  })

  it("posts only to the order's own room and stay", async () => {
    const g = await guest()
    const other = await guest()
    const { id } = await order(g)
    await call(emeka, 'pos/check/bill', { ...stamp(), checkId: id })
    const post = (to: Guest) =>
      call<PosCheck>(emeka, 'pos/check/postToRoom', {
        ...stamp(),
        checkId: id,
        roomId: to.room.id,
        stayId: to.stay.id,
      })
    const refused = await post(other)
    expect(code(refused)).toBe('POS_ROOM_ORDER_ELSEWHERE')
    expect((refused.data as unknown as { message: string }).message).toBe(
      `This order is for Room ${g.room.number}. Post it to Room ${g.room.number} or take another payment.`,
    )
    expect((await post(g)).data.status).toBe('posted_to_room')
  })

  it('a replayed open returns the order; the same id for another stay or outlet is refused', async () => {
    const g = await guest()
    const other = await guest()
    const id = newId()
    expect((await openFor(emeka, g, id)).status).toBe(200)
    expect((await openFor(emeka, g, id)).data.id).toBe(id)
    expect(code(await openFor(emeka, other, id))).toBe('IDEMPOTENCY_CONFLICT')
    expect(code(await openFor(emeka, g, id, outletNamed('Calabash restaurant').id))).toBe(
      'IDEMPOTENCY_CONFLICT',
    )
  })

  it('Send is refused once the guest has checked out of the room', async () => {
    const g = await guest()
    const id = newId()
    await openFor(emeka, g, id)
    await call(emeka, 'pos/check/addLines', {
      ...stamp(),
      checkId: id,
      lines: [{ id: newId(), itemId: itemId('Chapman'), seat: null, quantity: 1 }],
    })
    await t.db
      .update(stays)
      .set({
        status: 'checked_out',
        checkedOutAt: new Date(),
        checkedOutByName: 'Front desk',
        checkedOutBusinessDate: '2026-12-02',
      })
      .where(eq(stays.id, g.stay.id))
    const sent = await call<PosCheck>(emeka, 'pos/check/send', { ...stamp(), checkId: id })
    expect(code(sent)).toBe('POS_ROOM_CHECKED_OUT')
    expect((sent.data as unknown as { message: string }).message).toBe(
      `Room ${g.room.number} checked out. Take payment for this order or void it.`,
    )
  })

  it('a split keeps the room; orders for two rooms never merge', async () => {
    const g = await guest()
    const other = await guest()
    const a = await order(g)
    const b = await order(other)
    const partId = newId()
    const split = await call<{ checks: PosCheck[] }>(emeka, 'pos/check/split', {
      ...stamp(),
      checkId: a.id,
      parts: [{ id: partId, lineIds: [a.check.lines[0]?.id] }],
    })
    expect(split.status).toBe(200)
    expect(split.data.checks.find((c) => c.id === partId)).toMatchObject({
      tableId: null,
      room: { roomId: g.room.id, stayId: g.stay.id, number: g.room.number },
    })
    const merged = await call(emeka, 'pos/check/merge', {
      ...stamp(),
      checkId: a.id,
      fromCheckId: b.id,
    })
    expect((merged.data as unknown as { message: string }).message).toBe(
      'Both orders must be for one room.',
    )
    // The same room's two orders do merge.
    const same = await call(emeka, 'pos/check/merge', {
      ...stamp(),
      checkId: a.id,
      fromCheckId: partId,
    })
    expect(same.status).toBe(200)
  })

  it('an outlet with open orders or tables keeps its kind', async () => {
    await order(await guest())
    const save = (outlet: PosMenu['outlets'][number], kind: string) =>
      rpc(t, k.gm.cookie, 'pos/saveOutlet', {
        propertyId: k.vi.id,
        id: outlet.id,
        name: outlet.name,
        kind,
        closesAt: outlet.closesAt,
        pricesIncludeTaxes: outlet.pricesIncludeTaxes,
      })
    expect(code(await save(roomService(), 'restaurant'))).toBe('POS_KIND_LOCKED')
    expect(code(await save(outletNamed('Calabash restaurant'), 'room_service'))).toBe(
      'POS_NO_TABLES',
    )
  })

  it("a waiter limited to another hotel doesn't get this hotel's in-house list", async () => {
    await guest()
    const own = await call<PosInHouse>(emeka, 'pos/inHouse', { propertyId: k.vi.id })
    expect(own.status).toBe(200)
    expect(own.data.rooms.length).toBeGreaterThan(0)
    expect(own.data.rooms.every((r) => Object.keys(r).length === 5)).toBe(true)
    const outside = await call<PosInHouse>(abujaWaiter, 'pos/inHouse', { propertyId: k.vi.id })
    expect(outside.status === 200 ? outside.data.rooms : []).toEqual([])
  })
})
