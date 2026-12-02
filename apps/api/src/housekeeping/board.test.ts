// The room status board against the test database (spec: stage-2-room-status-board.md): every room
// with its housekeeping status and its front office state on the business date (stayover, due out,
// arrival, vacant, out of order); marks from the board through the status service, audited; who may
// read it, property scoping, other groups and the housekeeping switch.
import type { Board, ChartRoom } from '@vento/shared'
import { addDays, compareRoomNumbers } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { assign, outOfOrder, setStatus } from '../tape-chart/testing.ts'
import { limitTo, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('room status board', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const D = DAY
  let k: KoraFolios
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const board = (cookie: string, propertyId = k.vi.id) =>
    rpc<Board>(t, cookie, 'housekeeping/board', { propertyId })
  const onBoard = (data: Board, of: ChartRoom) => data.rooms.find((r) => r.id === of.id)

  beforeAll(async () => {
    k = await koraFolios(t)
    const other = await rpc<{ organization: { id: string } }>(
      t,
      k.other.cookie,
      'organization/current',
      {},
    )
    for (const org of [k.orgId, other.data.organization.id]) {
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'Board tests' })
    }
    // Room 0: due out today (in since D − 1). Room 1: a stayover. Room 2: an arrival assigned for
    // today. Room 3: out of order D → D + 2. Room 4: vacant.
    await setHotel(t, k.vi.id, { businessDate: addDays(D, -1) })
    await inHouse(t, k, addDays(D, -1), 0, 1)
    await setHotel(t, k.vi.id, { businessDate: D })
    await inHouse(t, k, D, 1, 2)
    const arrival = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 2),
    })
    const assigned = await assign(t, k.frontDesk.cookie, arrival.stay, room(2).id)
    if (assigned.status !== 200) throw new Error(`assign failed: ${assigned.data.message}`)
    const ooo = await outOfOrder(t, k.gm.cookie, {
      propertyId: k.vi.id,
      roomId: room(3).id,
      from: D,
      backInService: addDays(D, 2),
    })
    if (ooo.status !== 200) throw new Error(`out of order failed: ${ooo.data.message}`)
  }, 120_000)

  it('shows every room by floor with its status and front office state on the business date', async () => {
    const read = await board(k.frontDesk.cookie)
    expect(read.status).toBe(200)
    const data = read.data
    expect(data.hotel).toMatchObject({ id: k.vi.id, businessDate: D })
    expect(data.can.status).toBe(true)
    // Floor, then number.
    const sorted = [...data.rooms].sort(
      (a, b) => a.floor - b.floor || compareRoomNumbers(a.number, b.number),
    )
    expect(data.rooms.map((r) => r.number)).toEqual(sorted.map((r) => r.number))
    expect(onBoard(data, room(0))).toMatchObject({ occupancy: 'due_out', outOfOrder: null })
    expect(onBoard(data, room(1))).toMatchObject({ occupancy: 'stayover' })
    expect(onBoard(data, room(2))).toMatchObject({ occupancy: 'arrival' })
    expect(onBoard(data, room(3))).toMatchObject({
      occupancy: 'vacant',
      outOfOrder: { reason: 'ac', backInService: addDays(D, 2) },
    })
    expect(onBoard(data, room(4))).toMatchObject({
      occupancy: 'vacant',
      outOfOrder: null,
      roomTypeCode: 'DLK',
      roomTypeName: 'Deluxe King',
    })
    // Nothing about guests is sent.
    expect(JSON.stringify(data)).not.toMatch(/guest|firstName|lastName/i)
  })

  it('marks through the status service, one audited change per room', async () => {
    for (const target of [room(4), room(5)]) {
      const marked = await setStatus(t, k.frontDesk.cookie, k.vi.id, target.id, 'dirty', {
        source: 'board',
      })
      expect(marked.data).toMatchObject({ outcome: 'applied', status: 'dirty' })
      const events = await auditFor(t, k.orgId, 'room.status_changed', target.id)
      expect(
        events.filter((e) => (e.after as { source?: string }).source === 'board'),
      ).toHaveLength(1)
    }
    const read = await board(k.gm.cookie)
    expect(onBoard(read.data, room(4))).toMatchObject({ status: 'dirty' })
    expect(onBoard(read.data, room(4))?.statusBy).toBeTruthy()
  })

  it('is read by housekeeping, not a cashier, and only at the hotels a member works at', async () => {
    const attendant = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    await limitTo(t, k.owner, attendant, [k.vi.id])
    expect((await board(attendant.cookie)).status).toBe(200)
    const cashier = await person(t, k.orgId, 'Halima Yusuf', 'cashier')
    await limitTo(t, k.owner, cashier, [k.vi.id])
    expect((await board(cashier.cookie)).status).toBe(403)
    const ikejaDesk = await person(t, k.orgId, 'Ifeoma Nnadi', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
    expect((await board(ikejaDesk.cookie)).status).toBe(404)
    expect((await board(ikejaDesk.cookie, k.ikeja.id)).status).toBe(200)
    expect((await board(k.other.cookie)).status).toBe(404)
  })

  it('is behind the housekeeping switch', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Test' })
    try {
      const off = await board(k.frontDesk.cookie)
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Test' })
    }
  })
})
