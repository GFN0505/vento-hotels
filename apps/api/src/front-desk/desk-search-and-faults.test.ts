// Tester fixes P2-11 and P2-10 against the test database: a search on one front desk list also
// finds the stay in the other lists and names the list; check-in and the walk-in offer a room with
// an open fault after every room without one, and say what the fault is.
import type { CheckInPrepare, FrontDeskList, WalkInOptions } from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type KoraApprovals, koraApprovals } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { allowPayLater, checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const today = addDays(DAY, 40)

describe.skipIf(!url)('front desk search and rooms with faults', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraApprovals
  const arrival = (nights: number) =>
    bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bb.id,
      arrival: today,
      departure: addDays(today, nights),
    })
  const options = async () => {
    const got = await rpc<WalkInOptions>(t, k.frontDesk.cookie, 'walkIn/options', {
      propertyId: k.vi.id,
      departure: addDays(today, 1),
      adults: 1,
      children: 0,
    })
    expect(got.status, JSON.stringify(got.data)).toBe(200)
    return got.data.types.find((type) => type.roomTypeId === k.types.dlk.id)?.rooms ?? []
  }

  beforeAll(async () => {
    k = await koraApprovals(t)
    await allowPayLater(t, k.orgId)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Fault tests' })
    await setHotel(t, k.vi.id, { businessDate: today })
  })

  it('finds a guest checked in today from Departures and says they are in In house (P2-11)', async () => {
    const booked = await arrival(2)
    const [room] = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    if (!room) throw new Error('no room')
    const done = await checkIn(t, k.owner.cookie, booked.stay, room.id, { businessDate: today })
    expect(done.status, JSON.stringify(done.data)).toBe(200)

    const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'departures',
      search: 'collins',
    })
    expect(list.status).toBe(200)
    expect(list.data.items.find((row) => row.stayId === booked.stay.id)).toBeUndefined()
    expect(list.data.elsewhere.find((item) => item.stayId === booked.stay.id)).toMatchObject({
      tab: 'in_house',
      status: 'checked_in',
      number: booked.number,
      roomNumber: room.number,
    })

    // The open list's own results aren't repeated, and no search finds nothing elsewhere.
    const inHouse = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'in_house',
      search: 'collins',
    })
    expect(inHouse.data.items.some((row) => row.stayId === booked.stay.id)).toBe(true)
    expect(inHouse.data.elsewhere.some((item) => item.stayId === booked.stay.id)).toBe(false)
    const plain = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'departures',
    })
    expect(plain.data.elsewhere).toEqual([])
  })

  it('offers the room with an open fault last, with the fault, in walk-in and check-in (P2-10)', async () => {
    const before = await options()
    const first = before[0]
    if (!first || before.length < 2) throw new Error('need two free rooms')
    const reported = await rpc<{ number: string }>(t, k.owner.cookie, 'workOrders/report', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      area: 'room',
      roomId: first.id,
      category: 'ac',
      title: 'Not cooling',
      occurredAt: new Date().toISOString(),
    })
    expect(reported.status, JSON.stringify(reported.data)).toBe(200)

    const after = await options()
    expect(after[0]?.id).not.toBe(first.id)
    expect(after.at(-1)).toMatchObject({ id: first.id, fault: { title: 'Not cooling' } })
    expect(after[0]?.fault).toBeNull()

    const booked = await arrival(1)
    const prepared = await rpc<CheckInPrepare>(t, k.frontDesk.cookie, 'checkIn/prepare', {
      stayId: booked.stay.id,
    })
    expect(prepared.status, JSON.stringify(prepared.data)).toBe(200)
    const rooms = prepared.data.rooms
    expect(rooms.at(-1)).toMatchObject({ id: first.id, fault: { title: 'Not cooling' } })
    expect(rooms.map((r) => r.id)).toEqual(after.map((r) => r.id))
  })
})
