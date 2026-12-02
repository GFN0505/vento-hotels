// Assigning rooms against the test database (spec: stage-2-assign-rooms.md): rooms given to an
// attendant for the shift (the business date), moved, taken off, refused once started; the board's
// names and load; room credits copied when assigned; audit events; who may assign; property
// scoping, other groups and the housekeeping switch.
import type { AssignRoomsResult, Board, ChartRoom, RoomCredits } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY, koraBooking } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('assign rooms', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Awaited<ReturnType<typeof koraBooking>>
  let dlk: ChartRoom[]
  let exk: ChartRoom[]
  let grace: Person
  let blessing: Person
  let peter: Person
  const at = (rooms: ChartRoom[], index: number) => {
    const found = rooms[index]
    if (!found) throw new Error(`no room ${index}`)
    return found.id
  }
  const assign = (
    cookie: string,
    roomIds: string[],
    attendantId: string | null,
    propertyId?: string,
  ) =>
    rpc<AssignRoomsResult>(t, cookie, 'housekeeping/assign', {
      propertyId: propertyId ?? k.vi.id,
      roomIds,
      attendantId,
    })
  const board = async (cookie: string) => {
    const read = await rpc<Board>(t, cookie, 'housekeeping/board', { propertyId: k.vi.id })
    if (read.status !== 200) throw new Error(`board failed: ${read.data.message}`)
    return read.data
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    const other = await rpc<{ organization: { id: string } }>(
      t,
      k.other.cookie,
      'organization/current',
      {},
    )
    for (const org of [k.orgId, other.data.organization.id]) {
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'Assign tests' })
    }
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    exk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.exk.id)
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    peter = await person(t, k.orgId, 'Peter Eko', 'room_attendant')
    for (const who of [grace, blessing, peter]) await limitTo(t, k.owner, who, [k.vi.id])
  }, 120_000)

  it('gives rooms to an attendant for the shift, shown on the board with their load', async () => {
    const rooms = [at(dlk, 0), at(dlk, 1), at(exk, 0)]
    const done = await assign(grace.cookie, rooms, blessing.memberId)
    expect(done.status).toBe(200)
    expect(done.data).toMatchObject({ changed: 3, attendantName: 'Blessing Udo' })
    expect(done.data.previous.every((p) => p.attendantId === null)).toBe(true)

    const data = await board(k.frontDesk.cookie)
    expect(data.can.assign).toBe(false)
    const tile = data.rooms.find((r) => r.id === at(dlk, 0))
    expect(tile?.assignment).toMatchObject({
      attendantId: blessing.memberId,
      attendantName: 'Blessing Udo',
      status: 'pending',
      credits: '1.0',
    })
    const row = data.attendants.find((a) => a.id === blessing.memberId)
    expect(row).toMatchObject({ rooms: 3, done: 0, credits: '3.0', works: true })
    // People with rooms first, then the rest by name; a cashier is never an attendant.
    expect(data.attendants.map((a) => a.name)).toEqual(['Blessing Udo', 'Grace Akpan', 'Peter Eko'])

    const [stored] = await t.db
      .select()
      .from(assignments)
      .where(and(eq(assignments.roomId, at(dlk, 0)), eq(assignments.businessDate, DAY)))
    expect(stored).toMatchObject({ assignedByMemberId: grace.memberId, status: 'pending' })

    const events = await auditFor(t, k.orgId, 'room.assigned', at(dlk, 0))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      actorMemberId: grace.memberId,
      propertyId: k.vi.id,
      businessDate: DAY,
      after: { attendantId: blessing.memberId, attendantName: 'Blessing Udo', credits: '1.0' },
    })
    expect(events[0]?.before).toMatchObject({ attendantId: null, attendantName: null })

    // The same again changes and records nothing.
    const again = await assign(grace.cookie, rooms, blessing.memberId)
    expect(again.data).toMatchObject({ changed: 0, previous: [] })
    expect(await auditFor(t, k.orgId, 'room.assigned', at(dlk, 0))).toHaveLength(1)
  })

  it('moves pending rooms to someone else and takes them off, with who had them', async () => {
    const moved = await assign(k.gm.cookie, [at(dlk, 1), at(dlk, 2)], peter.memberId)
    expect(moved.data.changed).toBe(2)
    expect(moved.data.previous).toEqual(
      expect.arrayContaining([
        { roomId: at(dlk, 1), attendantId: blessing.memberId },
        { roomId: at(dlk, 2), attendantId: null },
      ]),
    )
    const off = await assign(grace.cookie, [at(dlk, 2), at(dlk, 3)], null)
    expect(off.data).toMatchObject({ changed: 1, attendantName: null })
    const events = await auditFor(t, k.orgId, 'room.unassigned', at(dlk, 2))
    expect(events[0]).toMatchObject({
      before: { attendantId: peter.memberId, attendantName: 'Peter Eko' },
      after: { attendantId: null },
    })
    const data = await board(grace.cookie)
    expect(data.can.assign).toBe(true)
    expect(data.rooms.find((r) => r.id === at(dlk, 2))?.assignment).toBeNull()
    expect(data.attendants.find((a) => a.id === peter.memberId)).toMatchObject({ rooms: 1 })
  })

  it('refuses to move a room once its attendant has started, saving nothing', async () => {
    await t.db
      .update(assignments)
      .set({ status: 'in_progress' })
      .where(eq(assignments.roomId, at(dlk, 0)))
    try {
      const refused = await assign(grace.cookie, [at(dlk, 0), at(dlk, 4)], peter.memberId)
      expect(refused.status).toBe(409)
      expect(refused.data.data?.code).toBe('ASSIGNMENT_STARTED')
      expect(refused.data.message).toMatch(/already being cleaned by Blessing U\./)
      const data = await board(grace.cookie)
      expect(data.rooms.find((r) => r.id === at(dlk, 4))?.assignment).toBeNull()
      expect((await assign(grace.cookie, [at(dlk, 0)], null)).status).toBe(409)
      // Assigning it to the same attendant again is no change, so it's fine.
      expect((await assign(grace.cookie, [at(dlk, 0)], blessing.memberId)).data.changed).toBe(0)
    } finally {
      await t.db
        .update(assignments)
        .set({ status: 'pending' })
        .where(eq(assignments.roomId, at(dlk, 0)))
    }
  })

  it('copies room credits when assigned; a change applies to rooms assigned from then on', async () => {
    const read = await rpc<RoomCredits>(t, grace.cookie, 'housekeeping/credits', {
      propertyId: k.vi.id,
    })
    expect(read.status).toBe(200)
    expect(read.data.roomTypes.find((r) => r.id === k.types.exk.id)).toMatchObject({
      credits: '1.0',
      rooms: 3,
    })
    const set = await rpc(t, grace.cookie, 'housekeeping/setCredits', {
      propertyId: k.vi.id,
      roomTypeId: k.types.exk.id,
      credits: '1.5',
    })
    expect(set.status).toBe(200)
    const events = await auditFor(t, k.orgId, 'room_type.credits_changed', k.types.exk.id)
    expect(events[0]).toMatchObject({ before: { credits: '1.0' }, after: { credits: '1.5' } })
    await assign(grace.cookie, [at(exk, 1)], blessing.memberId)
    const data = await board(grace.cookie)
    // The room assigned earlier keeps 1.0; the new one is 1.5.
    expect(data.rooms.find((r) => r.id === at(exk, 0))?.assignment?.credits).toBe('1.0')
    expect(data.rooms.find((r) => r.id === at(exk, 1))?.assignment?.credits).toBe('1.5')
    expect(data.rooms.find((r) => r.id === at(exk, 1))?.credits).toBe('1.5')
    expect(data.attendants.find((a) => a.id === blessing.memberId)?.credits).toBe('3.5')
    const bad = await rpc(t, grace.cookie, 'housekeeping/setCredits', {
      propertyId: k.vi.id,
      roomTypeId: k.types.exk.id,
      credits: '1.2',
    })
    expect(bad.status).toBe(400)
    expect(
      (
        await rpc(t, k.frontDesk.cookie, 'housekeeping/setCredits', {
          propertyId: k.vi.id,
          roomTypeId: k.types.exk.id,
          credits: '2.0',
        })
      ).status,
    ).toBe(403)
  })

  it('is for supervisors and GMs, at their hotels, with attendants who work there', async () => {
    expect((await assign(k.frontDesk.cookie, [at(dlk, 5)], blessing.memberId)).status).toBe(403)
    expect((await assign(blessing.cookie, [at(dlk, 5)], blessing.memberId)).status).toBe(403)
    // A cashier isn't an attendant; an attendant at Ikeja doesn't work at Victoria Island.
    const cashier = await person(t, k.orgId, 'Halima Yusuf', 'cashier')
    await limitTo(t, k.owner, cashier, [k.vi.id])
    const notOne = await assign(grace.cookie, [at(dlk, 5)], cashier.memberId)
    expect(notOne.status).toBe(404)
    expect(notOne.data.message).toBe("Halima Yusuf isn't a room attendant at Kora Victoria Island.")
    const ikeja = await person(t, k.orgId, 'Ngozi Ike', 'room_attendant')
    await limitTo(t, k.owner, ikeja, [k.ikeja.id])
    expect((await assign(grace.cookie, [at(dlk, 5)], ikeja.memberId)).status).toBe(404)
    // Grace works at Victoria Island only; a room id from another hotel isn't found.
    expect((await assign(grace.cookie, [at(dlk, 5)], null, k.ikeja.id)).status).toBe(404)
    // Another group sees neither the hotel nor the rooms.
    expect((await assign(k.other.cookie, [at(dlk, 5)], null)).status).toBe(404)
    const otherCredits = await rpc(t, k.other.cookie, 'housekeeping/credits', {
      propertyId: k.vi.id,
    })
    expect(otherCredits.status).toBe(404)
  })

  it('is behind the housekeeping switch', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Test' })
    try {
      const off = await assign(grace.cookie, [at(dlk, 5)], blessing.memberId)
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Test' })
    }
  })
})
