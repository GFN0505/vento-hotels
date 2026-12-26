// Group reservations and the rooming list against the test database through the real HTTP flow
// (spec: stage-1-group-reservations.md). Kora Victoria Island, business date 25 Nov 2026: Deluxe King
// (6 rooms) and Standard Queen (4) on Best available, a group with its master folio.
import {
  addDays,
  assignRoomingList,
  type GroupView,
  newId,
  parseRoomingList,
  reservationStatusFrom,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { folioPostings, folios, roomNightCharges } from '../../db/schema/folios.ts'
import { auditEvents } from '../../db/schema/governance.ts'
import { guests, reservations, roomTypeInventory, stays } from '../../db/schema/reservations.ts'
import { setHotel } from '../../finance/testing.ts'
import { type KoraFolios, koraFolios, openShift, take } from '../../folios/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { rpc } from '../change/testing.ts'
import { checkIn } from '../check-in/testing.ts'
import { DAY, quote } from '../testing.ts'

const url = process.env.TEST_DATABASE_URL

describe('the rooming list (no database)', () => {
  const types = [
    { id: 'dlk', name: 'Deluxe King', code: 'DLK' },
    { id: 'exk', name: 'Executive King', code: 'EXK' },
  ]
  it('reads name, contact and room type, and says what is missing', () => {
    const lines = parseRoomingList(
      [
        'Name, Phone, Room type',
        'Mrs Chiamaka Obi, 0803 555 0101, Deluxe King',
        'Samuel Tetteh\tsamuel@example.com\tExecutive',
        'Ruth, 08035550103',
        'Kwame Asante',
        'Ada Eze, 0803 555 0104, Penthouse',
      ].join('\n'),
      types,
    )
    expect(lines.map((l) => [l.firstName, l.lastName, l.roomTypeId, l.problem])).toEqual([
      ['Chiamaka', 'Obi', 'dlk', null],
      ['Samuel', 'Tetteh', 'exk', null],
      ['Ruth', '', null, 'Add a first and last name'],
      ['Kwame', 'Asante', null, 'Add a phone number or email'],
      ['Ada', 'Eze', null, 'No room type called "Penthouse"'],
    ])
    expect(lines[0]).toMatchObject({ title: 'Mrs', phone: '+2348035550101' })
    expect(lines[1]?.email).toBe('samuel@example.com')
  })

  it('fills rooms of the type asked first, then any room left', () => {
    const lines = parseRoomingList(
      'Ann Bello, 0803 555 0001\nBola Ade, 0803 555 0002, EXK\nChi Obi, 0803 555 0003, EXK',
      types,
    )
    const matched = assignRoomingList(lines, [
      { stayId: 's1', roomTypeId: 'dlk', roomTypeName: 'Deluxe King' },
      { stayId: 's2', roomTypeId: 'exk', roomTypeName: 'Executive King' },
    ])
    expect(matched.map((m) => [m.firstName, m.stayId, m.problem])).toEqual([
      ['Ann', 's1', null],
      ['Bola', 's2', null],
      ['Chi', null, 'No unnamed Executive King room left'],
    ])
  })

  it("follows the rooms for the reservation's status", () => {
    expect(reservationStatusFrom(['checked_in', 'confirmed'])).toBe('confirmed')
    expect(reservationStatusFrom(['checked_in', 'no_show'])).toBe('checked_in')
    expect(reservationStatusFrom(['checked_out', 'checked_in'])).toBe('checked_in')
    expect(reservationStatusFrom(['checked_out', 'cancelled'])).toBe('checked_out')
    expect(reservationStatusFrom(['cancelled', 'no_show'])).toBe('no_show')
    expect(reservationStatusFrom(['cancelled', 'cancelled'])).toBe('cancelled')
  })
})

describe.skipIf(!url)('group reservations', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios

  const quoteHash = async (roomTypeId: string, arrival: string, departure: string) => {
    const q = await quote(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId,
      ratePlanId: k.bar.id,
      arrival,
      departure,
    })
    if (q.status !== 200) throw new Error(`quote failed: ${JSON.stringify(q.data)}`)
    return q.data.quoteHash
  }
  const bookGroup = async (
    rooms: { roomTypeId: string; count: number }[],
    arrival: string,
    departure: string,
    extra: Record<string, unknown> = {},
  ) => {
    const lines = []
    for (const room of rooms) {
      lines.push({ ...room, quoteHash: await quoteHash(room.roomTypeId, arrival, departure) })
    }
    return rpc<{ id: string; number: string; rooms: number }>(
      t,
      k.frontDesk.cookie,
      'groups/create',
      {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        groupName: 'Bello–Okafor wedding',
        guest: {
          kind: 'new',
          fields: { title: 'Mrs', firstName: 'Funke', lastName: 'Bello', phone: '08035550199' },
        },
        source: 'phone',
        arrival,
        departure,
        ratePlanId: k.bar.id,
        adults: 1,
        rooms: lines,
        ...extra,
      },
    )
  }
  const group = (id: string) =>
    rpc<GroupView>(t, k.frontDesk.cookie, 'groups/get', { reservationId: id })
  const guest = (first: string, last: string, phone: string) => ({
    kind: 'new' as const,
    fields: { firstName: first, lastName: last, phone },
  })
  const name = (id: string, names: { stayId: string; guest: unknown }[], key = newId()) =>
    rpc<{ named: number }>(t, k.frontDesk.cookie, 'groups/name', {
      idempotencyKey: key,
      reservationId: id,
      names,
    })
  const booked = async (typeId: string, date: string) =>
    (
      await t.db
        .select({ booked: roomTypeInventory.booked })
        .from(roomTypeInventory)
        .where(and(eq(roomTypeInventory.roomTypeId, typeId), eq(roomTypeInventory.date, date)))
    )[0]?.booked ?? 0

  beforeAll(async () => {
    k = await koraFolios(t)
  }, 120_000)

  describe('booked ahead, named later', () => {
    const arrival = addDays(DAY, 10)
    const departure = addDays(DAY, 12)
    let made: { id: string; number: string; rooms: number }

    it('books every room in one reservation, Name to come, with one master folio', async () => {
      const before = await booked(k.types.dlk.id, arrival)
      const res = await bookGroup(
        [
          { roomTypeId: k.types.dlk.id, count: 3 },
          { roomTypeId: k.types.stq.id, count: 2 },
        ],
        arrival,
        departure,
      )
      expect(res.status).toBe(200)
      made = res.data
      expect(made.rooms).toBe(5)
      expect(await booked(k.types.dlk.id, arrival)).toBe(before + 3)
      const rows = await t.db.select().from(stays).where(eq(stays.reservationId, made.id))
      expect(rows).toHaveLength(5)
      expect(rows.every((s) => s.nameToCome && s.routing === 'room_nights')).toBe(true)
      const [master] = await t.db
        .select()
        .from(folios)
        .where(and(eq(folios.reservationId, made.id), eq(folios.letter, 'M')))
      expect(master).toMatchObject({
        number: `${made.number}-M`,
        payerName: 'Bello–Okafor wedding',
      })
      expect(master?.stayId).toBe([...rows.map((s) => s.id)].sort()[0])
      const view = await group(made.id)
      expect(view.data).toMatchObject({ groupName: 'Bello–Okafor wedding', named: 0, live: 5 })
      expect(view.data.rooms.every((r) => r.guest === null && r.can.name)).toBe(true)
      expect(view.data.types.map((ty) => [ty.name, ty.rooms])).toEqual([
        ['Deluxe King', 3],
        ['Standard Queen', 2],
      ])
      expect(view.data.master?.settle.allowed).toBe(false)
      const [event] = await t.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.entityId, made.id), eq(auditEvents.action, 'reservation.created')),
        )
      expect((event?.after as { group?: unknown } | undefined)?.group).toEqual({
        name: 'Bello–Okafor wedding',
        rooms: 5,
        masterFolio: true,
      })
    })

    it('refuses the whole group when a type has too few rooms left, saving nothing', async () => {
      const before = await booked(k.types.dlk.id, arrival)
      const res = await bookGroup([{ roomTypeId: k.types.dlk.id, count: 6 }], arrival, departure)
      expect(res.status).toBe(409)
      expect(res.data.data?.code).toBe('SOLD_OUT')
      expect(await booked(k.types.dlk.id, arrival)).toBe(before)
    })

    it('names rooms, reuses a guest with the same name and phone, and replays a resend', async () => {
      const view = (await group(made.id)).data
      const [r1, r2] = view.rooms
      if (!r1 || !r2) throw new Error('no rooms')
      const key = newId()
      const first = await name(
        made.id,
        [
          { stayId: r1.stayId, guest: guest('Chiamaka', 'Obi', '08035550101') },
          { stayId: r2.stayId, guest: guest('Samuel', 'Tetteh', '08035550102') },
        ],
        key,
      )
      expect(first.status).toBe(200)
      expect(first.data.named).toBe(2)
      const again = await name(
        made.id,
        [
          { stayId: r1.stayId, guest: guest('Chiamaka', 'Obi', '08035550101') },
          { stayId: r2.stayId, guest: guest('Samuel', 'Tetteh', '08035550102') },
        ],
        key,
      )
      expect(again.data.named).toBe(2)
      const after = (await group(made.id)).data
      expect(after.named).toBe(2)
      expect(after.rooms.find((r) => r.stayId === r1.stayId)?.guest?.name).toBe('Chiamaka Obi')
      // Nobody gave the organiser's or these guests' nationality, so none is recorded (B6).
      const people = await t.db
        .select({ firstName: guests.firstName, nationality: guests.nationality })
        .from(guests)
        .where(
          and(
            eq(guests.organizationId, k.orgId),
            inArray(guests.phone, ['+2348035550199', '+2348035550101', '+2348035550102']),
          ),
        )
      expect(new Set(people.map((p) => p.firstName))).toEqual(
        new Set(['Funke', 'Chiamaka', 'Samuel']),
      )
      expect(people.every((p) => p.nationality === null)).toBe(true)
      // The same person pasted again for another room is the same guest: refused, one guest can't
      // sleep in two rooms of the group the same nights.
      const r3 = after.rooms.find((r) => r.guest === null)
      if (!r3) throw new Error('no unnamed room')
      const twice = await name(made.id, [
        { stayId: r3.stayId, guest: guest('Chiamaka', 'Obi', '+2348035550101') },
      ])
      expect(twice.status).toBe(409)
      expect(twice.data.data?.code).toBe('GUEST_IN_TWO_ROOMS')
      const events = await t.db
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.entityId, made.id), eq(auditEvents.action, 'stay.guest_named')))
      expect(events).toHaveLength(2)
    })

    it('cancels one room alone, releasing its nights', async () => {
      const view = (await group(made.id)).data
      const room = view.rooms.find((r) => r.guest === null && r.roomTypeName === 'Standard Queen')
      if (!room) throw new Error('no room')
      const before = await booked(k.types.stq.id, arrival)
      const res = await rpc(t, k.frontDesk.cookie, 'reservations/cancel', {
        idempotencyKey: newId(),
        reservationId: made.id,
        stayId: room.stayId,
        version: room.version,
        reason: 'guest_request',
      })
      expect(res.status).toBe(200)
      expect(await booked(k.types.stq.id, arrival)).toBe(before - 1)
      const after = (await group(made.id)).data
      expect(after.status).toBe('confirmed')
      expect(after.live).toBe(4)
      expect(after.rooms.find((r) => r.stayId === room.stayId)?.status).toBe('cancelled')
    })
  })

  describe('arriving today', () => {
    let made: { id: string; number: string; rooms: number }
    let view: GroupView
    const D = addDays(DAY, 40)

    beforeAll(async () => {
      await setHotel(t, k.vi.id, { businessDate: D })
      const res = await bookGroup([{ roomTypeId: k.types.dlk.id, count: 2 }], D, addDays(D, 1))
      if (res.status !== 200) throw new Error(`group failed: ${JSON.stringify(res.data)}`)
      made = res.data
      view = (await group(made.id)).data
    })

    it("won't check in a room whose name is still to come", async () => {
      const room = view.rooms[0]
      if (!room) throw new Error('no room')
      const res = await checkIn(
        t,
        k.gm.cookie,
        { id: room.stayId, version: room.version },
        k.dlk[0]?.id ?? '',
        { businessDate: D },
      )
      expect(res.status).toBe(409)
      expect(res.data.message).toContain('name first')
    })

    it("covers a room's nights from the master folio, first come first served", async () => {
      const [a, b] = view.rooms
      if (!a || !b) throw new Error('no rooms')
      await name(made.id, [
        { stayId: a.stayId, guest: guest('Ngozi', 'Adeyemi', '08035550201') },
        { stayId: b.stayId, guest: guest('Kwame', 'Asante', '08035550202') },
      ])
      const fresh = (await group(made.id)).data
      const roomA = fresh.rooms.find((r) => r.stayId === a.stayId)
      const roomB = fresh.rooms.find((r) => r.stayId === b.stayId)
      if (!roomA || !roomB || !fresh.master) throw new Error('no rooms')
      // Nothing paid: not covered, and the server says so without Pay later.
      const refused = await checkIn(
        t,
        k.gm.cookie,
        { id: roomA.stayId, version: roomA.version },
        k.dlk[0]?.id ?? '',
        { businessDate: D, payLater: undefined },
      )
      expect(refused.status).toBe(409)
      expect(refused.data.data?.code).toBe('NOT_COVERED')
      // The organiser pays one room's night on the master folio.
      await openShift(t, k, k.frontDesk)
      const paid = await take(
        t,
        k.frontDesk,
        fresh.master.stayId,
        [{ method: 'cash', amount: '150000' }],
        { letter: 'M', businessDate: D },
      )
      expect(paid.status).toBe(200)
      const first = await checkIn(
        t,
        k.gm.cookie,
        { id: roomA.stayId, version: roomA.version },
        k.dlk[0]?.id ?? '',
        { businessDate: D, payLater: undefined },
      )
      expect(first.status).toBe(200)
      // The money is spoken for by the first room: the second isn't covered.
      const second = await checkIn(
        t,
        k.gm.cookie,
        { id: roomB.stayId, version: roomB.version },
        k.dlk[1]?.id ?? '',
        { businessDate: D, payLater: undefined },
      )
      expect(second.status).toBe(409)
      expect(second.data.data?.code).toBe('NOT_COVERED')
      // The reservation stays confirmed while one of its rooms is still to arrive.
      const [row] = await t.db.select().from(reservations).where(eq(reservations.id, made.id))
      expect(row?.status).toBe('confirmed')
    })

    it("posts the room's night to the master folio at check-out, and settles only the guest's own", async () => {
      const fresh = (await group(made.id)).data
      const inHouse = fresh.rooms.find((r) => r.status === 'checked_in')
      const other = fresh.rooms.find((r) => r.status === 'confirmed')
      if (!inHouse || !other || !fresh.master?.folioId) throw new Error('no rooms')
      // The other room is a no-show; the in-house guest leaves the next day.
      await setHotel(t, k.vi.id, { businessDate: addDays(D, 1) })
      const noShow = await rpc(t, k.frontDesk.cookie, 'reservations/markNoShow', {
        idempotencyKey: newId(),
        reservationId: made.id,
        stayId: other.stayId,
        version: other.version,
      })
      expect(noShow.status).toBe(200)
      const blocked = await rpc(t, k.gm.cookie, 'groups/settleMaster', {
        idempotencyKey: newId(),
        reservationId: made.id,
      })
      expect(blocked.status).toBe(409)
      const stay = (await t.db.select().from(stays).where(eq(stays.id, inHouse.stayId)))[0]
      const out = await rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
        idempotencyKey: newId(),
        stayId: inHouse.stayId,
        version: stay?.version ?? 0,
      })
      expect(out.status).toBe(200)
      const charges = await t.db
        .select({ folioId: folioPostings.folioId })
        .from(roomNightCharges)
        .innerJoin(folioPostings, eq(folioPostings.id, roomNightCharges.postingId))
        .where(eq(roomNightCharges.stayId, inHouse.stayId))
      expect(charges.map((c) => c.folioId)).toEqual([fresh.master.folioId])
      const after = (await group(made.id)).data
      expect(after.status).toBe('checked_out')
      // The no-show room's penalty (its first night, guaranteed by the deposit rule) is the group's.
      expect(after.master).toMatchObject({ balance: '150000.00', status: 'open' })
      const owing = await rpc(t, k.gm.cookie, 'groups/settleMaster', {
        idempotencyKey: newId(),
        reservationId: made.id,
      })
      expect(owing.status).toBe(409)
      expect(owing.data.message).toContain('₦150,000.00 to pay')
      const paid = await take(
        t,
        k.frontDesk,
        fresh.master.stayId,
        [{ method: 'cash', amount: '150000' }],
        { letter: 'M', businessDate: addDays(D, 1) },
      )
      expect(paid.status).toBe(200)
      const settled = await rpc<{ status: string }>(t, k.gm.cookie, 'groups/settleMaster', {
        idempotencyKey: newId(),
        reservationId: made.id,
      })
      expect(settled.status).toBe(200)
      expect(settled.data.status).toBe('settled')
    })
  })

  describe('two missed rooms at night audit', () => {
    const D2 = addDays(DAY, 50)
    let made: { id: string; number: string; rooms: number }

    beforeAll(async () => {
      await setHotel(t, k.vi.id, { businessDate: D2 })
      const res = await bookGroup([{ roomTypeId: k.types.dlk.id, count: 2 }], D2, addDays(D2, 1))
      if (res.status !== 200) throw new Error(`group failed: ${JSON.stringify(res.data)}`)
      made = res.data
    })

    it("won't forfeit the master folio's deposit while the group is still booked", async () => {
      const view = (await group(made.id)).data
      if (!view.master?.folioId) throw new Error('no master folio')
      const paid = await take(
        t,
        k.frontDesk,
        view.master.stayId,
        [{ method: 'cash', amount: '100000' }],
        { letter: 'M', businessDate: D2 },
      )
      expect(paid.status).toBe(200)
      // The first room alone is cancelled: the group's money still isn't anyone's to forfeit.
      const first = view.rooms.find((r) => r.stayId === view.master?.stayId)
      if (!first) throw new Error('no first room')
      const forfeit = await rpc(t, k.gm.cookie, 'deposits/forfeit', {
        idempotencyKey: newId(),
        folioId: view.master.folioId,
        reason: 'Group did not come',
      })
      expect(forfeit.status).toBe(409)
    })

    it('marks each room no-show on its own version, one after the other', async () => {
      const view = (await group(made.id)).data
      const res = await rpc<{ results: { marked: boolean; message: string | null }[] }>(
        t,
        k.gm.cookie,
        'nightAudit/markNoShows',
        {
          idempotencyKey: newId(),
          propertyId: k.vi.id,
          reservations: view.rooms.map((r) => ({
            reservationId: made.id,
            stayId: r.stayId,
            version: r.version,
          })),
        },
      )
      expect(res.status).toBe(200)
      expect(res.data.results.map((r) => r.marked)).toEqual([true, true])
      const after = (await group(made.id)).data
      expect(after.status).toBe('no_show')
      expect(after.rooms.every((r) => r.status === 'no_show')).toBe(true)
    })
  })

  it("isn't readable or changeable from another group", async () => {
    const res = await bookGroup(
      [{ roomTypeId: k.types.stq.id, count: 2 }],
      addDays(DAY, 60),
      addDays(DAY, 61),
    )
    const other = await rpc(t, k.other.cookie, 'groups/get', { reservationId: res.data.id })
    expect(other.status).toBe(404)
    const view = (await group(res.data.id)).data
    const named = await rpc(t, k.other.cookie, 'groups/name', {
      idempotencyKey: newId(),
      reservationId: res.data.id,
      names: [{ stayId: view.rooms[0]?.stayId, guest: guest('Eve', 'Outsider', '08035550999') }],
    })
    expect(named.status).toBe(404)
    const settled = await rpc(t, k.other.cookie, 'groups/settleMaster', {
      idempotencyKey: newId(),
      reservationId: res.data.id,
    })
    expect(settled.status).toBe(404)
  })
})
