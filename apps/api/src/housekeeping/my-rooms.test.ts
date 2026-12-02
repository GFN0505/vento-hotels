// The attendant's rooms against the test database (spec: stage-2-attendant-rooms.md): her list in
// order with each room's kind of clean and checklist; Start, Done and DND with their receipts (a
// resend changes nothing), the room clean through the status service and the board's words; an
// older Done kept out by a later change; the assign lock; checklists in settings; audit events; who
// may, property scoping, other groups and the housekeeping switch.
import type {
  AssignRoomsResult,
  Board,
  ChartRoom,
  MyRooms,
  ProgressResult,
  RoomCredits,
} from '@vento/shared'
import { addDays, compareRoomNumbers, newId, STANDARD_CHECKLISTS } from '@vento/shared'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assignmentCommands } from '../db/schema/housekeeping.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { assign as assignStay, outOfOrder, roomsOf, setStatus } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("the attendant's rooms", () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const D = DAY
  let k: KoraFolios
  let grace: Person
  let blessing: Person
  let peter: Person
  let peterRoom: ChartRoom
  const room = (index: number) => {
    const found = k.dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const myRooms = (who: Person, propertyId = k.vi.id) =>
    rpc<MyRooms>(t, who.cookie, 'housekeeping/myRooms', { propertyId })
  const mine = async (who: Person = blessing) => {
    const read = await myRooms(who)
    if (read.status !== 200) throw new Error(`myRooms failed: ${read.data.message}`)
    return read.data
  }
  const onList = (data: MyRooms, of: ChartRoom) => data.rooms.find((r) => r.roomId === of.id)
  const assignmentOf = async (of: ChartRoom) => {
    const found = onList(await mine(), of)
    if (!found) throw new Error(`${of.number} isn't on Blessing's list`)
    return found.assignmentId
  }
  const progress = (
    who: Person,
    assignmentId: string,
    step: 'start' | 'done' | 'dnd',
    extra: Record<string, unknown> = {},
  ) =>
    rpc<ProgressResult>(t, who.cookie, 'housekeeping/progress', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      assignmentId,
      step,
      occurredAt: new Date().toISOString(),
      ...extra,
    })
  const giveTo = (who: Person | null, rooms: ChartRoom[]) =>
    rpc<AssignRoomsResult>(t, grace.cookie, 'housekeeping/assign', {
      propertyId: k.vi.id,
      roomIds: rooms.map((r) => r.id),
      attendantId: who?.memberId ?? null,
    })
  const board = async () => {
    const read = await rpc<Board>(t, grace.cookie, 'housekeeping/board', { propertyId: k.vi.id })
    if (read.status !== 200) throw new Error(`board failed: ${read.data.message}`)
    return read.data
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    const other = await rpc<{ organization: { id: string } }>(
      t,
      k.other.cookie,
      'organization/current',
      {},
    )
    for (const org of [k.orgId, other.data.organization.id]) {
      await switchFeature(t.db, org, {
        feature: 'housekeeping',
        to: 'on',
        reason: 'My rooms tests',
      })
    }
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    peter = await person(t, k.orgId, 'Peter Eko', 'room_attendant')
    for (const who of [grace, blessing, peter]) await limitTo(t, k.owner, who, [k.vi.id])
    // Room 0: due out today. Room 1: a stayover, its guest a VIP. Room 2: an arrival today. Room 3:
    // out of order. Room 4: vacant, dirty. Room 5: vacant, clean already. Peter has an Executive King.
    await setHotel(t, k.vi.id, { businessDate: addDays(D, -1) })
    await inHouse(t, k, addDays(D, -1), 0, 1)
    await setHotel(t, k.vi.id, { businessDate: D })
    const staying = await inHouse(t, k, D, 1, 2)
    await t.db.execute(
      sql`update guests set vip = true where id = (select guest_id from stays where id = ${staying.stay.id}::uuid)`,
    )
    const arrival = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 2),
    })
    const assigned = await assignStay(t, k.frontDesk.cookie, arrival.stay, room(2).id)
    if (assigned.status !== 200) throw new Error(`assign failed: ${assigned.data.message}`)
    const ooo = await outOfOrder(t, k.gm.cookie, {
      propertyId: k.vi.id,
      roomId: room(3).id,
      from: D,
      backInService: addDays(D, 2),
    })
    if (ooo.status !== 200) throw new Error(`out of order failed: ${ooo.data.message}`)
    for (const i of [0, 1, 2, 3, 4]) {
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room(i).id, 'dirty')
    }
    await setStatus(t, k.frontDesk.cookie, k.vi.id, room(5).id, 'clean')
    const given = await giveTo(blessing, [0, 1, 2, 3, 4, 5].map(room))
    if (given.status !== 200) throw new Error(`assign failed: ${given.data.message}`)
    peterRoom = (await roomsOf(t, k.owner.cookie, k.vi.id, k.types.exk.id))[0] as ChartRoom
    await giveTo(peter, [peterRoom])
  }, 180_000)

  it('lists her rooms in the order to work them, each with its kind of clean', async () => {
    const data = await mine()
    expect(data.hotel).toMatchObject({ id: k.vi.id, businessDate: D })
    expect(data.attendant).toEqual({ id: blessing.memberId, name: 'Blessing Udo' })
    // Peter's room isn't hers.
    expect(onList(data, peterRoom)).toBeUndefined()
    const byNumber = (indexes: number[]) =>
      indexes.map((i) => room(i).number).sort(compareRoomNumbers)
    // Vacant to turn (the arrival first), the guest still in, the VIP stayover, then clean already.
    expect(data.rooms.map((r) => r.number)).toEqual([
      room(2).number,
      ...byNumber([3, 4]),
      room(0).number,
      room(1).number,
      room(5).number,
    ])
    expect(onList(data, room(2))).toMatchObject({
      group: 'turn',
      arrivalToday: true,
      occupancy: 'arrival',
      housekeepingStatus: 'dirty',
      status: 'pending',
      checklist: { kind: 'departure', items: [...STANDARD_CHECKLISTS.departure] },
    })
    expect(onList(data, room(3))).toMatchObject({ outOfOrder: true, group: 'turn' })
    expect(onList(data, room(0))).toMatchObject({ group: 'guest_in', occupancy: 'due_out' })
    expect(onList(data, room(1))).toMatchObject({
      group: 'stayover',
      vip: true,
      checklist: { kind: 'stayover' },
    })
    expect(onList(data, room(5))).toMatchObject({ group: 'ready', housekeepingStatus: 'clean' })
    // Only flags about guests: no names leave the server.
    expect(JSON.stringify(data)).not.toMatch(/Collins|guestName|firstName/)
  })

  it('starts, finishes and marks DND, once per key, audited, and the board says so', async () => {
    const id = await assignmentOf(room(4))
    const key = newId()
    const started = await progress(blessing, id, 'start', { idempotencyKey: key })
    expect(started.status).toBe(200)
    expect(started.data).toMatchObject({ outcome: 'applied', status: 'in_progress' })
    // A resend from the outbox returns the first answer and records nothing more.
    const again = await progress(blessing, id, 'start', { idempotencyKey: key })
    expect(again.data).toMatchObject({ outcome: 'applied', status: 'in_progress' })
    const reused = await progress(blessing, id, 'done', { idempotencyKey: key })
    expect(reused.status).toBe(409)
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    // Start again with a new key: nothing changes.
    expect((await progress(blessing, id, 'start')).data.outcome).toBe('unchanged')
    expect(await auditFor(t, k.orgId, 'room.cleaning_started', room(4).id)).toHaveLength(1)

    let tile = (await board()).rooms.find((r) => r.id === room(4).id)
    expect(tile?.assignment).toMatchObject({ status: 'in_progress', attendantName: 'Blessing Udo' })
    expect(tile?.assignment?.startedAt).not.toBeNull()
    expect(onList(await mine(), room(4))).toMatchObject({ group: 'cleaning' })
    expect((await mine()).rooms[0]?.roomId).toBe(room(4).id)

    const done = await progress(blessing, id, 'done', { checklist: { ticked: 7, total: 8 } })
    expect(done.data).toMatchObject({ outcome: 'applied', status: 'done', message: null })
    tile = (await board()).rooms.find((r) => r.id === room(4).id)
    expect(tile).toMatchObject({ status: 'clean', statusBy: 'Blessing Udo' })
    expect(tile?.assignment?.status).toBe('done')
    expect((await board()).attendants.find((a) => a.id === blessing.memberId)?.done).toBe(1)
    const events = await auditFor(t, k.orgId, 'room.cleaning_done', room(4).id)
    expect(events[0]).toMatchObject({
      actorMemberId: blessing.memberId,
      propertyId: k.vi.id,
      before: { assignmentStatus: 'in_progress' },
      after: { assignmentStatus: 'done', checklist: { ticked: 7, total: 8 }, minutes: 0 },
    })
    const status = await auditFor(t, k.orgId, 'room.status_changed', room(4).id)
    expect(status[0]).toMatchObject({ after: { housekeepingStatus: 'clean', source: 'attendant' } })
    expect((await progress(blessing, id, 'start')).status).toBe(409)
    const last = await mine()
    expect(onList(last, room(4))).toMatchObject({ group: 'done' })
    expect(last.rooms.at(-1)?.roomId).toBe(room(4).id)

    // DND on the stayover: to the end of the list (before done); Start clears it.
    const stay = await assignmentOf(room(1))
    expect((await progress(blessing, stay, 'dnd')).data.outcome).toBe('applied')
    const list = await mine()
    expect(onList(list, room(1))).toMatchObject({ group: 'dnd' })
    expect(list.rooms.at(-2)?.roomId).toBe(room(1).id)
    expect(await auditFor(t, k.orgId, 'room.do_not_disturb', room(1).id)).toHaveLength(1)
    expect((await board()).rooms.find((r) => r.id === room(1).id)?.assignment?.dndAt).not.toBeNull()
    const restart = await progress(blessing, stay, 'start')
    expect(restart.data.status).toBe('in_progress')
    expect(onList(await mine(), room(1))).toMatchObject({ dndAt: null, group: 'cleaning' })
    const dndStarted = await progress(blessing, stay, 'dnd')
    expect(dndStarted.status).toBe(409)
  })

  it('applies the same key sent twice at once only once, and refuses ticks beyond the list', async () => {
    const id = await assignmentOf(room(5))
    const key = newId()
    const both = await Promise.all([
      progress(blessing, id, 'start', { idempotencyKey: key }),
      progress(blessing, id, 'start', { idempotencyKey: key }),
    ])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both.map((r) => r.data.outcome)).toEqual(['applied', 'applied'])
    const receipts = await t.db
      .select()
      .from(assignmentCommands)
      .where(eq(assignmentCommands.idempotencyKey, key))
    expect(receipts).toHaveLength(1)
    expect(await auditFor(t, k.orgId, 'room.cleaning_started', room(5).id)).toHaveLength(1)
    const bad = await progress(blessing, id, 'done', { checklist: { ticked: 9, total: 2 } })
    expect(bad.status).toBe(400)
  })

  it('records the guest-may-be-in answer and keeps a later status change over an older Done', async () => {
    const id = await assignmentOf(room(0))
    // Assigned at 06:45; a phone time before that would be moved up to it.
    await t.db.execute(
      sql`update assignments set assigned_at = now() - interval '1 hour' where id = ${id}::uuid`,
    )
    await progress(blessing, id, 'start', {
      guestMayBeIn: true,
      occurredAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    })
    const [started] = await auditFor(t, k.orgId, 'room.cleaning_started', room(0).id)
    expect(started?.after).toMatchObject({ guestMayBeIn: true })
    expect((started?.after as { syncedAt?: string } | undefined)?.syncedAt).toBeTruthy()
    // The desk marked it dirty after the Done that's still on the phone.
    await setStatus(t, k.frontDesk.cookie, k.vi.id, room(0).id, 'dirty')
    const late = await progress(blessing, id, 'done', {
      occurredAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    })
    expect(late.data).toMatchObject({ outcome: 'superseded', status: 'done' })
    expect(late.data.message).toMatch(/Kept as dirty/)
    expect((await board()).rooms.find((r) => r.id === room(0).id)?.status).toBe('dirty')
    const [receipt] = await t.db
      .select()
      .from(assignmentCommands)
      .where(eq(assignmentCommands.assignmentId, id))
      .orderBy(sql`${assignmentCommands.appliedAt} desc`)
      .limit(1)
    expect(receipt).toMatchObject({ outcome: 'superseded', byMemberId: blessing.memberId })
  })

  it("is only for the room's own attendant; a supervisor can't move a room once started", async () => {
    const id = await assignmentOf(room(3))
    const notHers = await progress(peter, id, 'start')
    expect(notHers.status).toBe(403)
    expect(notHers.data.message).toBe(
      `${room(3).number} is Blessing U.'s room today. Ask your supervisor.`,
    )
    // Start and a move to Peter at the same moment: one wins, never both.
    const [start, move] = await Promise.all([
      progress(blessing, id, 'start'),
      giveTo(peter, [room(3)]),
    ])
    if (start.status === 200) {
      expect(move.status).toBe(409)
      expect(onList(await mine(), room(3))?.status).toBe('in_progress')
    } else {
      expect(start.status).toBe(403)
      expect(move.status).toBe(200)
    }
  })

  it('edits checklists in Housekeeping settings, used on the list from then on', async () => {
    const items = ['Make bed', 'Fresh towels', 'Final look']
    const denied = await rpc(t, blessing.cookie, 'housekeeping/setChecklist', {
      propertyId: k.vi.id,
      roomTypeId: k.types.dlk.id,
      kind: 'stayover',
      items,
    })
    expect(denied.status).toBe(403)
    const tooMany = await rpc(t, grace.cookie, 'housekeeping/setChecklist', {
      propertyId: k.vi.id,
      roomTypeId: k.types.dlk.id,
      kind: 'stayover',
      items: Array.from({ length: 21 }, (_, i) => `Item ${i}`),
    })
    expect(tooMany.status).toBe(400)
    const saved = await rpc(t, k.gm.cookie, 'housekeeping/setChecklist', {
      propertyId: k.vi.id,
      roomTypeId: k.types.dlk.id,
      kind: 'stayover',
      items,
    })
    expect(saved.status).toBe(200)
    const read = await rpc<RoomCredits>(t, grace.cookie, 'housekeeping/credits', {
      propertyId: k.vi.id,
    })
    expect(read.data.roomTypes.find((r) => r.id === k.types.dlk.id)?.checklists).toMatchObject({
      stayover: items,
      departure: [...STANDARD_CHECKLISTS.departure],
      standard: { stayover: false, departure: true },
    })
    expect(onList(await mine(), room(1))?.checklist.items).toEqual(items)
    const events = await auditFor(t, k.orgId, 'room_type.checklist_changed', k.types.dlk.id)
    expect(events[0]).toMatchObject({
      before: { kind: 'stayover', items: [...STANDARD_CHECKLISTS.stayover] },
      after: { kind: 'stayover', items },
    })
    // Another group can't touch it.
    const other = await rpc(t, k.other.cookie, 'housekeeping/setChecklist', {
      propertyId: k.vi.id,
      roomTypeId: k.types.dlk.id,
      kind: 'stayover',
      items,
    })
    expect(other.status).toBe(404)
  })

  it('is for attendants and supervisors, at their hotel, in their group, behind the switch', async () => {
    const id = await assignmentOf(room(2))
    // The front desk and the GM don't clean rooms (plan ⚑ 10).
    expect((await myRooms(k.frontDesk as Person)).status).toBe(403)
    expect((await progress(k.gm as Person, id, 'start')).status).toBe(403)
    // A supervisor has a list too (empty here).
    expect((await mine(grace)).rooms).toEqual([])
    // Blessing works at Victoria Island only; another group sees nothing.
    expect((await myRooms(blessing, k.ikeja.id)).status).toBe(404)
    expect((await myRooms(k.other as Person)).status).toBe(404)
    const otherGroup = await rpc(t, k.other.cookie, 'housekeeping/progress', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      assignmentId: id,
      step: 'start',
      occurredAt: new Date().toISOString(),
    })
    expect(otherGroup.status).toBe(404)
    // An assignment at another hotel isn't found from here.
    const elsewhere = await rpc(t, k.owner.cookie, 'housekeeping/progress', {
      idempotencyKey: newId(),
      propertyId: k.ikeja.id,
      assignmentId: id,
      step: 'start',
      occurredAt: new Date().toISOString(),
    })
    expect(elsewhere.status).toBe(404)
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Test' })
    try {
      const off = await progress(blessing, id, 'start')
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Test' })
    }
    // Nothing was written by the refused calls.
    const receipts = await t.db
      .select()
      .from(assignmentCommands)
      .where(inArray(assignmentCommands.assignmentId, [id]))
    expect(receipts).toHaveLength(0)
  })
})
