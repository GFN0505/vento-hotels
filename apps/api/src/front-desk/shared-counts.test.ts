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
import { addDays, housekeepingCounts, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { rooms } from '../db/schema/rooms.ts'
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
  let ended: Awaited<ReturnType<typeof bookStay>>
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
    // Due on DAY for one night: by D its departure has come too, so it holds no room tonight.
    ended = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: D,
    })
    ok(await assignStay(t, k.frontDesk.cookie, overdue.stay, room(2).id), 'assign')
    ok(await assignStay(t, k.frontDesk.cookie, ended.stay, room(1).id), 'assign')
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

  it('lists an overdue arrival whose departure has come for a no-show, but holds no room for it', async () => {
    const list = await frontDesk()
    const row = list.items.find((r) => r.stayId === ended.stay.id)
    // Confirmed with an arrival before the business date: the desk shows it with the Due badge.
    expect(row).toMatchObject({ status: 'confirmed', arrival: DAY })
    const audit = ok(
      await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.vi.id }),
      'nightAudit/state',
    )
    expect(audit.arrivals.map((a) => a.stayId)).toContain(ended.stay.id)
    const board = ok(
      await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id }),
      'housekeeping/board',
    )
    expect(board.rooms.find((r) => r.id === room(1).id)?.occupancy).not.toBe('arrival')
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
    // The Undo's status change says which assignment it took away.
    const undone = (await auditFor(t, k.orgId, 'room.status_changed', target.id)).find(
      (e) => (e.after as { source?: string }).source === 'undo',
    )
    expect((undone?.after as { assignment?: unknown } | undefined)?.assignment).toMatchObject({
      attendantId: k.gm.memberId,
      from: 'done',
      removed: true,
    })
  })

  it('sends a room an attendant has done back to them when the board marks it dirty (owner, 23 Dec)', async () => {
    const target = room(0)
    const blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    await limitTo(t, k.owner, blessing, [k.vi.id])
    ok(await setStatus(t, k.gm.cookie, k.vi.id, target.id, 'dirty'), 'dirty')
    ok(
      await rpc(t, grace.cookie, 'housekeeping/assign', {
        propertyId: k.vi.id,
        roomIds: [target.id],
        attendantId: blessing.memberId,
      }),
      'assign',
    )
    const [given] = await t.db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.roomId, target.id), eq(assignments.businessDate, D)))
    if (!given) throw new Error('no assignment')
    ok(
      await rpc(t, blessing.cookie, 'housekeeping/progress', {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        assignmentId: given.id,
        step: 'done',
        occurredAt: new Date().toISOString(),
      }),
      'done',
    )
    const inspections = async () =>
      ok(
        await rpc<Inspections>(t, grace.cookie, 'housekeeping/inspections', {
          propertyId: k.vi.id,
        }),
        'housekeeping/inspections',
      ).rooms.map((r) => r.roomId)
    expect(await inspections()).toContain(target.id)

    ok(await setStatus(t, grace.cookie, k.vi.id, target.id, 'dirty', { source: 'board' }), 'dirty')
    expect(await inspections()).not.toContain(target.id)
    const [back] = await t.db
      .select({ status: assignments.status, doneAt: assignments.doneAt })
      .from(assignments)
      .where(eq(assignments.id, given.id))
    expect(back).toEqual({ status: 'pending', doneAt: null })
    const changed = await auditFor(t, k.orgId, 'room.status_changed', target.id)
    expect(changed.map((e) => (e.after as { assignment?: unknown }).assignment)).toContainEqual(
      expect.objectContaining({
        id: given.id,
        attendantId: blessing.memberId,
        from: 'done',
        to: 'pending',
      }),
    )
  })

  it('counts dirty and to inspect from room status the same on the board, Home and Inspections (round 2, D49, N6)', async () => {
    const target = room(4)
    // Marked clean from the tape chart's room menu (not the board): no assignment this shift, as
    // a room cleaned before the D49 fix or on a shift night audit has closed.
    ok(await setStatus(t, k.gm.cookie, k.vi.id, target.id, 'clean'), 'clean')
    // Dirty and out of order tonight: still dirty everywhere.
    ok(await setStatus(t, k.gm.cookie, k.vi.id, room(5).id, 'dirty'), 'dirty')
    const read = async () =>
      ok(
        await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id }),
        'housekeeping/board',
      )
    const before = await read()
    expect(before.rooms.find((r) => r.id === target.id)).toMatchObject({
      status: 'clean',
      assignment: null,
    })
    const queue = ok(
      await rpc<Inspections>(t, grace.cookie, 'housekeeping/inspections', { propertyId: k.vi.id }),
      'housekeeping/inspections',
    )
    // On Inspections, done by whoever marked it clean, and recorded once.
    expect(queue.rooms.find((r) => r.roomId === target.id)).toMatchObject({
      status: 'done',
      attendant: { id: k.gm.memberId },
    })
    const after = await read()
    const counted = housekeepingCounts(after.rooms)
    expect(counted).toEqual(housekeepingCounts(before.rooms))
    expect(counted.toInspect).toBe(queue.rooms.filter((r) => r.status === 'done').length)
    const stored = await t.db
      .select({ status: rooms.housekeepingStatus })
      .from(rooms)
      .where(eq(rooms.propertyId, k.vi.id))
    expect(counted.dirty).toBe(stored.filter((r) => r.status === 'dirty').length)
    expect(after.rooms.find((r) => r.id === room(5).id)).toMatchObject({ status: 'dirty' })
    // A second read adds nothing.
    await rpc(t, grace.cookie, 'housekeeping/inspections', { propertyId: k.vi.id })
    const made = await t.db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.roomId, target.id), eq(assignments.businessDate, D)))
    expect(made).toHaveLength(1)
    // The inspector passes it like any other.
    ok(
      await rpc(t, grace.cookie, 'housekeeping/inspect', {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        assignmentId: made[0]?.id,
        result: 'pass',
        occurredAt: new Date().toISOString(),
      }),
      'inspect',
    )
    expect(housekeepingCounts((await read()).rooms).toInspect).toBe(counted.toInspect - 1)
  })
})
