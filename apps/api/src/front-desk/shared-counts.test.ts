// One figure, one definition (fix brief D6, D7, D8, D49), against the test database: the same
// hotel state gives the same arrivals still to come on the front desk, Home and night audit; the
// same rooms out of order on the front desk, Home, housekeeping and the maintenance board; and
// Mark clean from the board puts the room on Inspections, as an attendant's Done does.
import type {
  Board,
  FrontDeskList,
  HomeWork,
  Inspections,
  NightAuditState,
  WorkOrderBoard,
} from '@vento/shared'
import { addDays } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { assign as assignStay, outOfOrder, setStatus } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('shared counts', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  // The business date: one day after the overdue arrival was due.
  const D = addDays(DAY, 1)
  let k: KoraFolios
  let grace: Person
  let overdue: Awaited<ReturnType<typeof bookStay>>
  let today: Awaited<ReturnType<typeof bookStay>>
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const ok = <T>(read: { status: number; data: T }, what: string): T => {
    if (read.status !== 200) throw new Error(`${what} failed: ${JSON.stringify(read.data)}`)
    return read.data
  }
  const frontDesk = async () =>
    ok(
      await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
        propertyId: k.vi.id,
        tab: 'arrivals',
        pageSize: 100,
      }),
      'frontDesk/list',
    )

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Counts' })
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    await limitTo(t, k.owner, grace, [k.vi.id])
    await setHotel(t, k.vi.id, { businessDate: DAY })
    // Due on DAY and never checked in nor marked a no-show; another due on D. Both in rooms.
    overdue = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: addDays(DAY, 3),
    })
    today = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 2),
    })
    ok(await assignStay(t, k.frontDesk.cookie, overdue.stay, room(2).id), 'assign')
    ok(await assignStay(t, k.frontDesk.cookie, today.stay, room(3).id), 'assign')
    await setHotel(t, k.vi.id, { businessDate: D })
    // Out of order tonight with no work order behind it (the maintenance board missed these).
    ok(
      await outOfOrder(t, k.gm.cookie, {
        propertyId: k.vi.id,
        roomId: room(5).id,
        from: D,
        backInService: addDays(D, 2),
      }),
      'out of order',
    )
  }, 180_000)

  it('counts the arrivals still to come the same on the front desk, Home and night audit (D6)', async () => {
    const list = await frontDesk()
    const toCome = list.items.filter((row) => row.status === 'confirmed').map((row) => row.stayId)
    expect(toCome).toEqual(expect.arrayContaining([overdue.stay.id, today.stay.id]))
    expect(list.counts.toCome).toBe(toCome.length)

    const home = ok(
      await rpc<HomeWork>(t, k.frontDesk.cookie, 'home/work', {
        propertyId: k.vi.id,
        parts: ['desk'],
      }),
      'home/work',
    )
    expect(home.desk?.arrivals.toCome).toBe(list.counts.toCome)

    const audit = ok(
      await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.vi.id }),
      'nightAudit/state',
    )
    expect(audit.arrivals.map((a) => a.stayId).sort()).toEqual([...toCome].sort())
  })

  it('holds both arrivals’ rooms on the housekeeping board, rooms not guests (D7)', async () => {
    const board = ok(
      await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id }),
      'housekeeping/board',
    )
    const arrivalRooms = board.rooms.filter((r) => r.occupancy === 'arrival').map((r) => r.id)
    expect(arrivalRooms).toEqual(expect.arrayContaining([room(2).id, room(3).id]))
    // Never more rooms than guests to come: an arrival without a room has none to hold.
    expect(arrivalRooms.length).toBeLessThanOrEqual((await frontDesk()).counts.toCome)
  })

  it('counts rooms out of order the same everywhere, with or without a work order (D8)', async () => {
    const list = await frontDesk()
    const home = ok(
      await rpc<HomeWork>(t, k.frontDesk.cookie, 'home/work', {
        propertyId: k.vi.id,
        parts: ['desk'],
      }),
      'home/work',
    )
    const board = ok(
      await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id }),
      'housekeeping/board',
    )
    const maintenance = ok(
      await rpc<WorkOrderBoard>(t, k.gm.cookie, 'workOrders/board', { propertyId: k.vi.id }),
      'workOrders/board',
    )
    const n = list.tonight.outOfOrder
    expect(n).toBeGreaterThanOrEqual(1)
    expect(home.desk?.outOfOrder).toBe(n)
    expect(board.rooms.filter((r) => r.outOfOrder).length).toBe(n)
    expect(maintenance.counts.outOfOrder).toBe(n)
  })

  it('puts a room marked clean on the board on Inspections, and Undo takes it off (D49)', async () => {
    const target = room(4)
    // The GM marks it clean from the board: not an attendant, nobody's room this shift.
    ok(await setStatus(t, k.gm.cookie, k.vi.id, target.id, 'dirty', { source: 'board' }), 'dirty')
    ok(await setStatus(t, k.gm.cookie, k.vi.id, target.id, 'clean', { source: 'board' }), 'clean')
    const queue = ok(
      await rpc<Inspections>(t, grace.cookie, 'housekeeping/inspections', { propertyId: k.vi.id }),
      'housekeeping/inspections',
    )
    const row = queue.rooms.find((r) => r.roomId === target.id)
    expect(row).toMatchObject({
      status: 'done',
      housekeepingStatus: 'clean',
      attendant: { id: k.gm.memberId },
    })
    // The status change is still audited, with the queueing beside it.
    const changed = await auditFor(t, k.orgId, 'room.status_changed', target.id)
    expect(changed.some((e) => (e.after as { source?: string }).source === 'board')).toBe(true)
    expect(await auditFor(t, k.orgId, 'room.cleaning_done', target.id)).not.toHaveLength(0)
    // The GM isn't an attendant: the mark is no cleaner's load on the board.
    const board = ok(
      await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id }),
      'housekeeping/board',
    )
    expect(board.attendants.map((a) => a.id)).not.toContain(k.gm.memberId)

    ok(await setStatus(t, k.gm.cookie, k.vi.id, target.id, 'dirty', { source: 'undo' }), 'undo')
    const left = await t.db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.roomId, target.id), eq(assignments.businessDate, D)))
    expect(left).toHaveLength(0)
  })
})
