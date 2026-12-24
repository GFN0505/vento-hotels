// Inspections against the test database (spec: stage-2-inspections.md): the list of rooms done (an
// arrival first), pass (room and assignment inspected) and fail (room dirty, assignment reclean, on
// top of the attendant's list with the notes), failures per attendant on the board, once per key,
// a later status change kept over an older result, audit events, nobody inspecting their own room,
// who may, property scoping, other groups and the housekeeping switch.
import type { AssignRoomsResult, Board, Inspections, InspectResult, MyRooms } from '@vento/shared'
import { addDays, newId, STANDARD_CHECKLISTS } from '@vento/shared'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignmentCommands } from '../db/schema/housekeeping.ts'
import { notifications } from '../db/schema/notifications.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { assign as assignStay, setStatus } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('inspections', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const D = DAY
  let k: KoraFolios
  let grace: Person
  let blessing: Person
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const list = async (who: Person = grace) => {
    const read = await rpc<Inspections>(t, who.cookie, 'housekeeping/inspections', {
      propertyId: k.vi.id,
    })
    if (read.status !== 200) throw new Error(`inspections failed: ${read.data.message}`)
    return read.data
  }
  const myRooms = async () => {
    const read = await rpc<MyRooms>(t, blessing.cookie, 'housekeeping/myRooms', {
      propertyId: k.vi.id,
    })
    if (read.status !== 200) throw new Error(`myRooms failed: ${read.data.message}`)
    return read.data
  }
  const board = async () => {
    const read = await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id })
    if (read.status !== 200) throw new Error(`board failed: ${read.data.message}`)
    return read.data
  }
  const ids = new Map<number, string>()
  const idOf = (index: number) => {
    const id = ids.get(index)
    if (!id) throw new Error(`no assignment for room ${index}`)
    return id
  }
  const progress = (who: Person, index: number, step: string, extra = {}) =>
    rpc(t, who.cookie, 'housekeeping/progress', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      assignmentId: idOf(index),
      step,
      occurredAt: new Date().toISOString(),
      ...extra,
    })
  const inspect = (who: Person, index: number, result: 'pass' | 'fail', extra = {}) =>
    rpc<InspectResult>(t, who.cookie, 'housekeeping/inspect', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      assignmentId: idOf(index),
      result,
      occurredAt: new Date().toISOString(),
      ...extra,
    })
  const giveTo = (who: Person, indexes: number[]) =>
    rpc<AssignRoomsResult>(t, grace.cookie, 'housekeeping/assign', {
      propertyId: k.vi.id,
      roomIds: indexes.map((i) => room(i).id),
      attendantId: who.memberId,
    })

  beforeAll(async () => {
    k = await koraFolios(t)
    const other = await rpc<{ organization: { id: string } }>(
      t,
      k.other.cookie,
      'organization/current',
      {},
    )
    for (const org of [k.orgId, other.data.organization.id]) {
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'Inspections' })
    }
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    for (const who of [grace, blessing]) await limitTo(t, k.owner, who, [k.vi.id])
    // Room 1: a stayover. Room 2: an arrival today. Rooms 3, 4, 5: vacant. All dirty.
    await setHotel(t, k.vi.id, { businessDate: D })
    await inHouse(t, k, D, 1, 2)
    const arrival = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 2),
    })
    const assigned = await assignStay(t, k.frontDesk.cookie, arrival.stay, room(2).id)
    if (assigned.status !== 200) throw new Error(`assign failed: ${assigned.data.message}`)
    for (const i of [1, 2, 3, 4, 5]) {
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room(i).id, 'dirty')
    }
    const given = await giveTo(blessing, [1, 2, 3, 4, 5])
    if (given.status !== 200) throw new Error(`assign failed: ${given.data.message}`)
    for (const r of (await myRooms()).rooms) {
      const index = [1, 2, 3, 4, 5].find((i) => room(i).id === r.roomId)
      if (index) ids.set(index, r.assignmentId)
    }
    // Done in this order: 4, 1, 2 (each straight from pending, as the phone allows).
    for (const i of [4, 1, 2]) {
      const done = await progress(blessing, i, 'done')
      if (done.status !== 200) throw new Error(`done failed: ${JSON.stringify(done.data)}`)
    }
  }, 180_000)

  it('lists rooms done to inspect, an arrival first, each with its checklist', async () => {
    const data = await list()
    expect(data.hotel).toMatchObject({ id: k.vi.id, businessDate: D })
    expect(data.rooms.map((r) => r.number)).toEqual(
      [room(2), room(4), room(1)].map((r) => r.number),
    )
    expect(data.rooms[0]).toMatchObject({
      status: 'done',
      arrivalToday: true,
      attendant: { id: blessing.memberId, name: 'Blessing Udo' },
      checklist: { kind: 'departure', items: [...STANDARD_CHECKLISTS.departure] },
      fails: 0,
      last: null,
      own: false,
    })
    expect(data.rooms[2]?.checklist.kind).toBe('stayover')
    // Rooms not done aren't on it, and no guest names leave the server.
    expect(data.rooms.some((r) => r.roomId === room(3).id)).toBe(false)
    expect(JSON.stringify(data)).not.toMatch(/guestName|firstName/)
  })

  it('passes a room once per key: room and assignment inspected, audited, the desk sees it', async () => {
    const key = newId()
    const passed = await inspect(grace, 2, 'pass', { idempotencyKey: key })
    expect(passed.status).toBe(200)
    expect(passed.data).toMatchObject({ outcome: 'applied', status: 'inspected', message: null })
    // A resend returns the first answer; the key can't be reused for something else.
    expect((await inspect(grace, 2, 'pass', { idempotencyKey: key })).data.outcome).toBe('applied')
    const reused = await inspect(grace, 2, 'fail', { idempotencyKey: key, note: 'x' })
    expect(reused.status).toBe(409)
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    // Pass again with a new key: nothing changes. Sending it back now is refused in words.
    expect((await inspect(grace, 2, 'pass')).data.outcome).toBe('unchanged')
    const late = await inspect(grace, 2, 'fail', { failedItems: ['Final look'] })
    expect(late.status).toBe(409)
    expect(late.data.message).toBe(`${room(2).number} is already inspected.`)

    const tile = (await board()).rooms.find((r) => r.id === room(2).id)
    expect(tile).toMatchObject({ status: 'inspected', statusBy: 'Grace Akpan' })
    expect(tile?.assignment?.status).toBe('inspected')
    expect(await auditFor(t, k.orgId, 'room.inspection_passed', room(2).id)).toHaveLength(1)
    const changed = await auditFor(t, k.orgId, 'room.status_changed', room(2).id)
    expect(changed.some((e) => (e.after as { source?: string }).source === 'inspection')).toBe(true)
    const shown = (await list()).rooms.find((r) => r.roomId === room(2).id)
    expect(shown).toMatchObject({ status: 'inspected', last: { by: 'Grace Akpan', items: [] } })
    expect((await myRooms()).rooms.find((r) => r.roomId === room(2).id)?.status).toBe('inspected')
  })

  it('sends a room back twice: dirty, on top of her list with the notes, counted on the board', async () => {
    const items = ['Bathroom: clean and restock']
    const failed = await inspect(grace, 4, 'fail', {
      failedItems: items,
      note: 'Hair in shower drain. Bath mat missing.',
    })
    expect(failed.data).toMatchObject({ outcome: 'applied', status: 'reclean' })
    let mine = await myRooms()
    const sent = mine.rooms.find((r) => r.roomId === room(4).id)
    expect(sent).toMatchObject({
      status: 'reclean',
      group: 'reclean',
      housekeepingStatus: 'dirty',
      sentBack: {
        items,
        note: 'Hair in shower drain. Bath mat missing.',
        by: 'Grace Akpan',
        times: 1,
      },
    })
    // On top: above the vacant room still to turn.
    expect(mine.rooms[0]?.roomId).toBe(room(4).id)
    const [event] = await auditFor(t, k.orgId, 'room.inspection_failed', room(4).id)
    expect(event?.after).toMatchObject({
      failedItems: items,
      fails: 1,
      attendantName: 'Blessing Udo',
    })
    // A room sent back can't pass until it is done again.
    const early = await inspect(grace, 4, 'pass')
    expect(early.status).toBe(409)
    expect(early.data.data?.code).toBe('SENT_BACK')

    // Blessing starts again (the notes stay while she cleans), then Done.
    expect((await progress(blessing, 4, 'start')).status).toBe(200)
    mine = await myRooms()
    expect(mine.rooms.find((r) => r.roomId === room(4).id)).toMatchObject({
      group: 'cleaning',
      sentBack: { times: 1 },
    })
    expect((await progress(blessing, 4, 'done')).status).toBe(200)
    expect((await myRooms()).rooms.find((r) => r.roomId === room(4).id)?.sentBack).toBeNull()
    // A pass from before this Done, still in a phone's outbox, isn't applied to the new clean.
    const stale = await inspect(grace, 4, 'pass', {
      occurredAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    })
    expect(stale.data).toMatchObject({ outcome: 'superseded', status: 'done' })
    expect(stale.data.message).toMatch(/cleaned again at \d\d:\d\d, after your inspection/)
    // Fails twice: the board counts both.
    await inspect(grace, 4, 'fail', { note: 'Still hair in the drain.' })
    // A second send-back from someone else says their notes weren't added.
    const twice = await inspect(k.gm as Person, 4, 'fail', { note: 'Mirror smeared.' })
    expect(twice.data).toMatchObject({ outcome: 'superseded', status: 'reclean' })
    expect(twice.data.message).toBe(
      `${room(4).number} was already sent back. Your notes weren't added.`,
    )
    const data = await board()
    expect(data.attendants.find((a) => a.id === blessing.memberId)?.fails).toBe(2)
    expect(data.rooms.find((r) => r.id === room(4).id)?.assignment).toMatchObject({
      status: 'reclean',
      fails: 2,
    })
    expect(data.can.inspect).toBe(true)
    const shown = (await list()).rooms.find((r) => r.roomId === room(4).id)
    expect(shown).toMatchObject({ fails: 2, last: { items: [], note: 'Still hair in the drain.' } })
    // Third time lucky: passed, and the notes are cleared.
    await progress(blessing, 4, 'done')
    expect((await inspect(grace, 4, 'pass')).data.status).toBe('inspected')
    expect((await list()).rooms.find((r) => r.roomId === room(4).id)?.last?.note).toBeNull()
  })

  it("tells the attendant in her bell each time a room is sent back, never a second sender's", async () => {
    const rows = await t.db
      .select({ memberId: notifications.memberId, subject: notifications.subject })
      .from(notifications)
      .where(eq(notifications.kind, 'room_sent_back'))
    const forRoom4 = rows.filter((row) => (row.subject as { roomId: string }).roomId === room(4).id)
    // Grace's two send-backs; the GM's superseded one sends nothing.
    expect(forRoom4.map((row) => row.memberId)).toEqual([blessing.memberId, blessing.memberId])
    expect(forRoom4.map((row) => row.subject)).toEqual([
      {
        kind: 'room_sent_back',
        roomId: room(4).id,
        roomNumber: room(4).number,
        byName: 'Grace Akpan',
        note: 'Hair in shower drain. Bath mat missing.',
      },
      {
        kind: 'room_sent_back',
        roomId: room(4).id,
        roomNumber: room(4).number,
        byName: 'Grace Akpan',
        note: 'Still hair in the drain.',
      },
    ])
  })

  it('needs something failed to send back, and refuses a room not done', async () => {
    expect((await inspect(grace, 1, 'fail')).status).toBe(400)
    expect((await inspect(grace, 1, 'pass', { failedItems: ['Make bed'] })).status).toBe(400)
    const notDone = await inspect(grace, 3, 'pass')
    expect(notDone.status).toBe(409)
    expect(notDone.data.message).toBe(
      `${room(3).number} isn't done yet. Inspect it once the attendant taps Done.`,
    )
  })

  it('applies one key sent twice at once only once, and keeps a later status change', async () => {
    const key = newId()
    // Done 20 minutes ago on the phone; the desk marked it dirty since; the pass from 10 minutes
    // ago arrives now from the outbox.
    await t.db.execute(
      sql`update assignments set done_at = now() - interval '20 minutes' where id = ${idOf(1)}::uuid`,
    )
    await setStatus(t, k.frontDesk.cookie, k.vi.id, room(1).id, 'dirty')
    const at = new Date(Date.now() - 10 * 60_000).toISOString()
    const both = await Promise.all([
      inspect(grace, 1, 'pass', { idempotencyKey: key, occurredAt: at }),
      inspect(grace, 1, 'pass', { idempotencyKey: key, occurredAt: at }),
    ])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0]?.data).toMatchObject({ outcome: 'superseded', status: 'inspected' })
    expect(both[0]?.data.message).toMatch(/Kept as dirty/)
    const receipts = await t.db
      .select()
      .from(assignmentCommands)
      .where(eq(assignmentCommands.idempotencyKey, key))
    expect(receipts).toHaveLength(1)
    expect(receipts[0]).toMatchObject({ step: 'pass', byMemberId: grace.memberId })
    expect((await board()).rooms.find((r) => r.id === room(1).id)?.status).toBe('dirty')
    const [event] = await auditFor(t, k.orgId, 'room.inspection_passed', room(1).id)
    expect((event?.after as { syncedAt?: string } | undefined)?.syncedAt).toBeTruthy()
  })

  it('never lets anyone pass a room they cleaned; the GM can', async () => {
    // Grace cleans room 5 herself.
    await rpc(t, grace.cookie, 'housekeeping/assign', {
      propertyId: k.vi.id,
      roomIds: [room(5).id],
      attendantId: grace.memberId,
    })
    await progress(grace, 5, 'done')
    expect((await list()).rooms.find((r) => r.roomId === room(5).id)?.own).toBe(true)
    const own = await inspect(grace, 5, 'pass')
    expect(own.status).toBe(403)
    expect(own.data.message).toBe(
      `You cleaned ${room(5).number}. Another supervisor or the GM inspects it.`,
    )
    expect((await inspect(k.gm as Person, 5, 'pass')).data.status).toBe('inspected')
  })

  it('lets the owner pass a room they marked clean, marked self-approved (D41)', async () => {
    const owner = k.owner as Person
    // Owners aren't attendants: their own work is a room they marked clean from the board.
    expect((await setStatus(t, owner.cookie, k.vi.id, room(0).id, 'clean')).status).toBe(200)
    const theirs = (await list(owner)).rooms.find((r) => r.roomId === room(0).id)
    expect(theirs?.own).toBe(false)
    const passed = await rpc<InspectResult>(t, owner.cookie, 'housekeeping/inspect', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      assignmentId: theirs?.assignmentId,
      result: 'pass',
      occurredAt: new Date().toISOString(),
    })
    expect(passed.data.status).toBe('inspected')
    const [event] = await auditFor(t, k.orgId, 'room.inspection_passed', room(0).id)
    expect(event?.after).toMatchObject({ selfApproved: true })
    expect(await auditFor(t, k.orgId, 'approval.self_approved', room(0).id)).toHaveLength(1)
  })

  it('is for supervisors and GMs, at their hotel, in their group, behind the switch', async () => {
    await progress(blessing, 3, 'done')
    const before = await t.db
      .select()
      .from(assignmentCommands)
      .where(inArray(assignmentCommands.step, ['pass', 'fail']))
    // Attendants and the front desk don't inspect (plan ⚑ 10).
    for (const who of [blessing, k.frontDesk as Person]) {
      expect((await inspect(who, 3, 'pass')).status).toBe(403)
      const read = await rpc(t, who.cookie, 'housekeeping/inspections', { propertyId: k.vi.id })
      expect(read.status).toBe(403)
    }
    // Another group: not found. Another hotel: not found from there.
    expect((await inspect(k.other as Person, 3, 'pass')).status).toBe(404)
    const elsewhere = await rpc(t, k.owner.cookie, 'housekeeping/inspect', {
      idempotencyKey: newId(),
      propertyId: k.ikeja.id,
      assignmentId: idOf(3),
      result: 'pass',
      occurredAt: new Date().toISOString(),
    })
    expect(elsewhere.status).toBe(404)
    // Grace works at Victoria Island only.
    const ikeja = await rpc(t, grace.cookie, 'housekeeping/inspections', { propertyId: k.ikeja.id })
    expect(ikeja.status).toBe(404)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Test' })
    try {
      expect((await inspect(grace, 3, 'pass')).data.data?.code).toBe('FEATURE_OFF')
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Test' })
    }
    const after = await t.db
      .select()
      .from(assignmentCommands)
      .where(inArray(assignmentCommands.step, ['pass', 'fail']))
    expect(after).toHaveLength(before.length)
    expect((await inspect(grace, 3, 'pass')).data.status).toBe('inspected')
  })
})
