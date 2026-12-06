// Faults and work orders against the test database (spec: docs/specs/stage-2-work-orders.md): a
// report from the attendant numbered per hotel and idempotent on its key, with a photo kept private;
// the board and the wrench on the housekeeping board, front desk and tape chart; assign, start (the
// second person is told who started it), resolve with a note and cost, reopen and close; out of order
// from a work order through the Stage 1 rules, linked, and back in service on resolving; who may do
// what; other groups, other hotels and the housekeeping switch.
import type {
  Board,
  ChartRoom,
  ReportedWorkOrder,
  TapeChart,
  WorkOrderBoard,
  WorkOrderDetail,
} from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { workOrders } from '../db/schema/maintenance.ts'
import { notifications } from '../db/schema/notifications.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { switchFeature } from '../features/switches.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY, type KoraBooking, koraBooking } from '../reservations/testing.ts'
import { assign, roomsOf } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

// A 1×1 PNG: a real image, but not the JPEG the phone sends.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('base64')
// A minimal JPEG (a 1×1 frame) carrying EXIF, which the API strips before storing it.
const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
]
const EXIF = [...'Exif'].map((c) => c.charCodeAt(0)).concat([0, 0, 9, 9, 9])
const JPEG = Buffer.from([
  0xff,
  0xd8,
  ...segment(0xe0, [1, 2, 3]),
  ...segment(0xe1, EXIF),
  ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]),
  ...segment(0xda, [5]),
  0x11,
  0x22,
  0xff,
  0xd9,
]).toString('base64')

describe.skipIf(!url)('work orders', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraBooking
  let dlk: ChartRoom[]
  let sani: Person
  let blessing: Person
  // A storekeeper the owner let work the board, without room.out_of_order.
  let store: Person
  const room = (index: number) => {
    const found = dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const report = (cookie: string, patch: Record<string, unknown> = {}) =>
    rpc<ReportedWorkOrder>(t, cookie, 'workOrders/report', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      area: 'room',
      roomId: room(0).id,
      category: 'ac',
      title: 'Not cooling',
      occurredAt: new Date().toISOString(),
      ...patch,
    })
  const act = (cookie: string, path: string, input: Record<string, unknown>) =>
    rpc<WorkOrderDetail>(t, cookie, `workOrders/${path}`, input)
  const board = async (cookie: string) => {
    const read = await rpc<WorkOrderBoard>(t, cookie, 'workOrders/board', { propertyId: k.vi.id })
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
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'WO tests' })
    }
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    sani = await person(t, k.orgId, 'Sani Bello', 'maintenance')
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    store = await person(t, k.orgId, 'Musa Store', 'storekeeper')
    await t.rpc(k.owner.cookie, 'permissions/set', {
      role: 'storekeeper',
      permission: 'work_order.manage',
      allowed: true,
      reason: 'The storekeeper helps maintenance',
    })
    for (const who of [sani, blessing, store]) await limitTo(t, k.owner, who, [k.vi.id])
  }, 120_000)

  it('reports a fault numbered per hotel, once per key, with its photo kept private', async () => {
    const key = newId()
    const first = await report(blessing.cookie, {
      idempotencyKey: key,
      urgent: true,
      photo: { contentType: 'image/jpeg', data: JPEG },
    })
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({
      number: 'WO-0001',
      roomNumber: room(0).number,
      title: 'Not cooling',
    })
    // The outbox sends it again: the same work order, nothing new.
    const again = await report(blessing.cookie, { idempotencyKey: key })
    expect(again.data).toMatchObject({ id: first.data.id, number: 'WO-0001' })
    const second = await report(blessing.cookie, { roomId: room(1).id, title: 'Leaking' })
    expect(second.data.number).toBe('WO-0002')
    // The same key for another room is refused.
    const reused = await report(blessing.cookie, { idempotencyKey: key, roomId: room(2).id })
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')

    const [stored] = await t.db.select().from(workOrders).where(eq(workOrders.id, first.data.id))
    expect(stored).toMatchObject({
      status: 'open',
      priority: 'urgent',
      reportedByName: 'Blessing Udo',
      reportedBusinessDate: DAY,
      photoContentType: 'image/jpeg',
    })
    expect(stored?.photoKey).toBe(`work-orders/${k.orgId}/${k.vi.id}/${key}.jpg`)
    const file = t.privateStorage.files.get(stored?.photoKey ?? '')
    expect(file).toBeDefined()
    expect(Buffer.from(file ?? []).toString('latin1')).not.toContain('Exif')
    const events = await auditFor(t, k.orgId, 'work_order.reported', first.data.id)
    expect(events).toHaveLength(1)
    expect(events[0]?.after).toMatchObject({ number: 'WO-0001', photo: true, priority: 'urgent' })

    // A 60-second link for the reporter and maintenance; not for the front desk.
    const mine = await rpc<{ expiresInSeconds: number }>(t, blessing.cookie, 'workOrders/photo', {
      id: first.data.id,
    })
    expect(mine.status).toBe(200)
    expect(mine.data.expiresInSeconds).toBe(60)
    expect((await rpc(t, sani.cookie, 'workOrders/photo', { id: first.data.id })).status).toBe(200)
    expect(
      (await rpc(t, k.frontDesk.cookie, 'workOrders/photo', { id: first.data.id })).status,
    ).toBe(403)
  })

  it('refuses a report without a room or place, for an unknown room, and a non-image photo', async () => {
    const noPlace = await report(blessing.cookie, { area: 'public', roomId: undefined })
    expect(noPlace.status).toBe(400)
    const elsewhere = await report(k.other.cookie, {})
    expect(elsewhere.status).toBe(404)
    const notImage = await report(blessing.cookie, {
      photo: {
        contentType: 'image/jpeg',
        data: Buffer.from('not an image at all').toString('base64'),
      },
    })
    expect(notImage.data.data?.code).toBe('WORK_ORDER_PHOTO_INVALID')
    // JPEG only: a PNG is refused by the schema, and one declared as a JPEG by its bytes.
    const png = await report(blessing.cookie, { photo: { contentType: 'image/png', data: PNG } })
    expect(png.status).toBe(400)
    const posing = await report(blessing.cookie, {
      photo: { contentType: 'image/jpeg', data: PNG },
    })
    expect(posing.data.data?.code).toBe('WORK_ORDER_PHOTO_INVALID')
  })

  it('dates a report from a phone clock far behind (or ahead) at the server time', async () => {
    const before = Date.now()
    const old = await report(blessing.cookie, {
      roomId: room(4).id,
      title: 'Old clock',
      occurredAt: new Date(before - 10 * 24 * 60 * 60 * 1000).toISOString(),
    })
    const [stored] = await t.db.select().from(workOrders).where(eq(workOrders.id, old.data.id))
    expect(stored?.reportedAt.getTime()).toBeGreaterThanOrEqual(before - 1000)
    await t.db.delete(workOrders).where(eq(workOrders.id, old.data.id))
  })

  it('refuses a report for a room archived meanwhile (an outbox report syncing late)', async () => {
    const archived = room(5)
    await t.db.update(rooms).set({ archivedAt: new Date() }).where(eq(rooms.id, archived.id))
    const refused = await report(blessing.cookie, { roomId: archived.id })
    expect(refused.data.data?.code).toBe('WORK_ORDER_ROOM_REMOVED')
    expect(refused.data.message).toBe(
      `Room ${archived.number} was removed from the hotel. Report the fault again for the right room.`,
    )
    await t.db.update(rooms).set({ archivedAt: null }).where(eq(rooms.id, archived.id))
  })

  it('shows the board to maintenance and GMs, urgent first, and the wrench everywhere', async () => {
    const data = await board(sani.cookie)
    expect(data.items.map((i) => i.number)).toEqual(['WO-0001', 'WO-0002'])
    expect(data.counts).toEqual({ open: 2, urgent: 1, outOfOrder: 0 })
    expect(data.items[0]).toMatchObject({
      status: 'open',
      priority: 'urgent',
      room: { number: room(0).number, occupancy: 'vacant' },
      reportedByName: 'Blessing Udo',
      hasPhoto: true,
    })
    expect(
      (await rpc(t, blessing.cookie, 'workOrders/board', { propertyId: k.vi.id })).status,
    ).toBe(403)

    const hk = await rpc<Board>(t, k.gm.cookie, 'housekeeping/board', { propertyId: k.vi.id })
    expect(hk.data.rooms.find((r) => r.id === room(0).id)?.fault).toEqual({
      number: 'WO-0001',
      title: 'Not cooling',
      more: 0,
    })
    expect(hk.data.rooms.find((r) => r.id === room(3).id)?.fault).toBeNull()
    const chart = await rpc<TapeChart>(t, k.frontDesk.cookie, 'tapeChart/get', {
      propertyId: k.vi.id,
      days: 7,
    })
    expect(chart.data.rooms.find((r) => r.id === room(1).id)?.fault?.number).toBe('WO-0002')
  })

  it('assigns, starts (the second person is told who), resolves, reopens and closes', async () => {
    const id = (await board(sani.cookie)).items[1]?.id ?? ''
    const toCashier = await act(k.gm.cookie, 'assign', { id, assigneeId: k.cashier.memberId })
    expect(toCashier.data.data?.code).toBe('WORK_ORDER_ASSIGNEE')
    const assigned = await act(k.gm.cookie, 'assign', { id, assigneeId: sani.memberId })
    expect(assigned.data).toMatchObject({
      status: 'assigned',
      assignee: { id: sani.memberId, name: 'Sani Bello' },
    })
    // Whoever holds work_order.manage at the hotel: the owner, the GM and maintenance, by name.
    const names = assigned.data.people.map((p) => p.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    expect(names).toEqual(expect.arrayContaining(['Adaeze Okafor', 'Sani Bello', 'Tunde Bello']))
    expect(names).not.toContain('Blessing Udo')
    expect(names).not.toContain('Halima Yusuf')

    const started = await act(sani.cookie, 'start', { id })
    expect(started.data.status).toBe('in_progress')
    expect((await act(sani.cookie, 'start', { id })).status).toBe(200)
    const second = await act(k.gm.cookie, 'start', { id })
    expect(second.status).toBe(409)
    expect(second.data.message).toBe('Sani B. already started this.')

    const noNote = await act(sani.cookie, 'resolve', { id, note: '' })
    expect(noNote.status).toBe(400)
    const resolved = await act(sani.cookie, 'resolve', {
      id,
      note: 'Replaced the washer',
      cost: '15000',
    })
    expect(resolved.data).toMatchObject({
      status: 'resolved',
      resolutionNote: 'Replaced the washer',
      cost: '15000.00',
      currency: 'NGN',
      resolvedBusinessDate: DAY,
    })
    expect(resolved.data.history.map((h) => h.text)).toEqual([
      'Reported',
      'Assigned to Sani Bello',
      'Started',
      'Resolved: Replaced the washer · ₦15,000.00',
    ])
    // Resolved: on the board today, no wrench.
    const after = await board(sani.cookie)
    expect(after.items.find((i) => i.id === id)?.status).toBe('resolved')
    expect(after.counts.open).toBe(1)
    const chart = await rpc<TapeChart>(t, k.frontDesk.cookie, 'tapeChart/get', {
      propertyId: k.vi.id,
      days: 7,
    })
    expect(chart.data.rooms.find((r) => r.id === room(1).id)?.fault).toBeNull()

    const reopened = await act(sani.cookie, 'reopen', { id, note: 'Still dripping' })
    expect(reopened.data).toMatchObject({ status: 'in_progress', assignee: { id: sani.memberId } })
    expect((await act(sani.cookie, 'close', { id })).data.data?.code).toBe('WORK_ORDER_CHANGED')
    await act(sani.cookie, 'resolve', { id, note: 'New tap fitted' })
    const closed = await act(k.gm.cookie, 'close', { id })
    expect(closed.data.status).toBe('closed')
    expect((await board(sani.cookie)).items.find((i) => i.id === id)).toBeUndefined()

    const actions = ['assigned', 'started', 'resolved', 'reopened', 'closed']
    for (const action of actions) {
      const events = await auditFor(t, k.orgId, `work_order.${action}`, id)
      expect(events.length, action).toBeGreaterThan(0)
      expect(events[0]?.after).toMatchObject({ number: 'WO-0002' })
    }
    const reopenedEvent = (await auditFor(t, k.orgId, 'work_order.reopened', id))[0]
    expect(reopenedEvent).toMatchObject({ reason: 'Still dripping', businessDate: DAY })
    expect(reopenedEvent?.before).toMatchObject({ status: 'resolved' })
  })

  it('puts the room out of order through the Stage 1 rules, linked, and back on resolving', async () => {
    // A room with a booking: Stage 1's refusal, word for word.
    const busy = room(2)
    const stay = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: addDays(DAY, 2),
    })
    await assign(t, k.frontDesk.cookie, stay.stay, busy.id)
    const blocked = (await report(blessing.cookie, { roomId: busy.id, title: 'No hot water' })).data
    const refused = await act(sani.cookie, 'outOfOrder', {
      idempotencyKey: newId(),
      id: blocked.id,
      from: DAY,
      backInService: addDays(DAY, 2),
    })
    expect(refused.data.data?.code).toBe('OOO_ROOM_HAS_BOOKINGS')
    expect(refused.data.message).toMatch(
      /^Room \S+ has Sarah Collins on .+\. Move the booking first\.$/,
    )

    // A vacant room: out of order to D+2, the period names the work order.
    const id = (await board(sani.cookie)).items.find((i) => i.number === 'WO-0001')?.id ?? ''
    const key = newId()
    const ask = { idempotencyKey: key, id, from: DAY, backInService: addDays(DAY, 2) }
    const off = await act(sani.cookie, 'outOfOrder', ask)
    expect(off.status).toBe(200)
    expect(off.data.outOfOrder).toMatchObject({
      from: DAY,
      backInService: addDays(DAY, 2),
      reason: 'ac',
      note: 'Not cooling',
    })
    expect(off.data.outOfOrderTo).toBe(addDays(DAY, 2))
    // Sent again with its key: the same, once.
    expect((await act(sani.cookie, 'outOfOrder', ask)).status).toBe(200)
    const periods = await t.db
      .select()
      .from(roomOutOfOrder)
      .where(eq(roomOutOfOrder.workOrderId, id))
    expect(periods).toHaveLength(1)
    const event = (await auditFor(t, k.orgId, 'room.out_of_order', room(0).id))[0]
    expect(event?.after).toMatchObject({ workOrderId: id, workOrderNumber: 'WO-0001' })
    expect((await board(sani.cookie)).counts.outOfOrder).toBe(1)
    // Again with a new key: already out of order from it.
    const twice = await act(sani.cookie, 'outOfOrder', { ...ask, idempotencyKey: newId() })
    expect(twice.data.data?.code).toBe('WORK_ORDER_OUT_OF_ORDER')
    // Out of order needs room.out_of_order as well: refused without manage, and with manage only.
    const viewer = await act(k.frontDesk.cookie, 'outOfOrder', { ...ask, idempotencyKey: newId() })
    expect(viewer.status).toBe(403)
    const onlyManage = await act(store.cookie, 'outOfOrder', { ...ask, idempotencyKey: newId() })
    expect(onlyManage.status).toBe(403)

    await act(sani.cookie, 'start', { id })
    // Back in service needs room.out_of_order too: refused before anything is written.
    const noBack = await act(store.cookie, 'resolve', { id, note: 'Fixed', backInService: true })
    expect(noBack.data.data?.code).toBe('WORK_ORDER_BACK_IN_SERVICE')
    const still = await act(sani.cookie, 'get', { id })
    expect(still.data).toMatchObject({ status: 'in_progress' })
    expect(still.data.outOfOrder).not.toBeNull()
    expect(await auditFor(t, k.orgId, 'work_order.resolved', id)).toHaveLength(0)
    const resolved = await act(sani.cookie, 'resolve', {
      id,
      note: 'Capacitor replaced',
      backInService: true,
    })
    expect(resolved.data.status).toBe('resolved')
    expect(resolved.data.outOfOrder).toBeNull()
    const back = (await auditFor(t, k.orgId, 'room.back_in_service', room(0).id))[0]
    expect(back?.after).toMatchObject({ workOrderNumber: 'WO-0001' })
    expect(resolved.data.history.map((h) => h.text)).toContain('Out of order removed')
  })

  it('keeps work orders to their group and hotels, and to their permissions', async () => {
    const id = (await board(sani.cookie)).items[0]?.id ?? ''
    expect((await act(k.other.cookie, 'get', { id })).status).toBe(404)
    // A work order at Ikeja: Sani works at Victoria Island only.
    const ikeja = await rpc<ReportedWorkOrder>(t, k.owner.cookie, 'workOrders/report', {
      idempotencyKey: newId(),
      propertyId: k.ikeja.id,
      area: 'kitchen',
      location: 'Main kitchen',
      category: 'electrical',
      title: 'Extractor fan noisy',
      occurredAt: new Date().toISOString(),
    })
    expect(ikeja.data.number).toBe('WO-0001')
    expect((await act(sani.cookie, 'get', { id: ikeja.data.id })).status).toBe(404)
    expect((await act(sani.cookie, 'start', { id: ikeja.data.id })).status).toBe(404)
    const ikejaReport = await report(sani.cookie, { propertyId: k.ikeja.id })
    expect(ikejaReport.status).toBe(404)
    // The attendant reports but doesn't work the board.
    expect((await act(blessing.cookie, 'start', { id })).status).toBe(403)
    expect((await act(blessing.cookie, 'get', { id })).status).toBe(403)
    // The photo link and the room list: not across groups or hotels.
    const photo = (await board(sani.cookie)).items.find((i) => i.hasPhoto)?.id ?? ''
    expect((await rpc(t, k.other.cookie, 'workOrders/photo', { id: photo })).status).toBe(404)
    expect((await rpc(t, sani.cookie, 'workOrders/photo', { id: ikeja.data.id })).status).toBe(404)
    const otherRooms = await rpc(t, k.other.cookie, 'workOrders/rooms', { propertyId: k.vi.id })
    expect(otherRooms.status).toBe(404)
    const ikejaRooms = await rpc(t, sani.cookie, 'workOrders/rooms', { propertyId: k.ikeja.id })
    expect(ikejaRooms.status).toBe(404)
    const viRooms = await rpc<{ id: string }[]>(t, blessing.cookie, 'workOrders/rooms', {
      propertyId: k.vi.id,
    })
    expect(viRooms.data.length).toBeGreaterThan(0)
  })

  it('numbers reports at once without gaps, and stores one work order for a key sent twice at once', async () => {
    const numbers = async () =>
      (
        await t.db
          .select({ n: workOrders.number })
          .from(workOrders)
          .where(eq(workOrders.propertyId, k.vi.id))
      )
        .map((r) => r.n)
        .sort((a, b) => a - b)
    const before = await numbers()
    const made = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((i) =>
        report(blessing.cookie, { roomId: room(i).id, title: `At once ${i}` }),
      ),
    )
    expect(made.every((r) => r.status === 200)).toBe(true)
    const after = await numbers()
    const added = after.slice(before.length)
    const top = before.at(-1) ?? 0
    expect(added).toEqual([1, 2, 3, 4, 5, 6].map((n) => top + n))

    const key = newId()
    const twice = await Promise.all([
      report(blessing.cookie, { idempotencyKey: key, roomId: room(3).id, title: 'Twice' }),
      report(blessing.cookie, { idempotencyKey: key, roomId: room(3).id, title: 'Twice' }),
    ])
    expect(twice.map((r) => r.status)).toEqual([200, 200])
    expect(twice[0]?.data.id).toBe(twice[1]?.data.id)
    const rows = await t.db.select().from(workOrders).where(eq(workOrders.idempotencyKey, key))
    expect(rows).toHaveLength(1)
  })

  it('lets one of two people starting at once have it, and tells the other who did', async () => {
    const made = await report(blessing.cookie, { roomId: room(3).id, title: 'Race' })
    const [a, b] = await Promise.all([
      act(sani.cookie, 'start', { id: made.data.id }),
      act(k.gm.cookie, 'start', { id: made.data.id }),
    ])
    const statuses = [a?.status, b?.status].sort()
    expect(statuses).toEqual([200, 409])
    const lost = a?.status === 409 ? a : b
    expect(lost?.data.message).toMatch(/^(Sani B\.|Tunde B\.) already started this\.$/)
    expect(await auditFor(t, k.orgId, 'work_order.started', made.data.id)).toHaveLength(1)
  })

  it('refuses a negative cost and one too large for money', async () => {
    const id = (await board(sani.cookie)).items[0]?.id ?? ''
    const negative = await act(sani.cookie, 'resolve', { id, note: 'Fixed', cost: '-5' })
    expect(negative.status).toBe(400)
    const huge = await act(sani.cookie, 'resolve', { id, note: 'Fixed', cost: '10000000000000' })
    expect(huge.status).toBe(400)
  })

  it('tells whoever works the maintenance board at the hotel, once, never the reporter', async () => {
    const key = newId()
    const made = await report(blessing.cookie, { idempotencyKey: key, urgent: true })
    expect(made.status).toBe(200)
    // A resend from the outbox finds the first work order and tells nobody again.
    expect((await report(blessing.cookie, { idempotencyKey: key, urgent: true })).status).toBe(200)
    const told = async (workOrderId: string) =>
      (
        await t.db
          .select({ memberId: notifications.memberId, subject: notifications.subject })
          .from(notifications)
          .where(eq(notifications.eventKey, workOrderId))
      ).sort((a, b) => a.memberId.localeCompare(b.memberId))
    const rows = await told(made.data.id)
    const who = rows.map((row) => row.memberId)
    // Maintenance and the storekeeper given the board; not the attendant who reported it.
    expect(who).toContain(sani.memberId)
    expect(who).toContain(store.memberId)
    expect(who).not.toContain(blessing.memberId)
    // Owners aren't told of every fault.
    expect(who).not.toContain(k.owner.memberId)
    expect(new Set(who).size).toBe(who.length)
    expect(rows[0]?.subject).toEqual({
      kind: 'work_order_reported',
      workOrderId: made.data.id,
      number: made.data.number,
      where: room(0).number,
      title: 'Not cooling',
      urgent: true,
      byName: 'Blessing Udo',
    })
    // Sani reporting one himself isn't told about it.
    const own = await report(sani.cookie, {
      area: 'kitchen',
      roomId: undefined,
      location: 'Cold room',
    })
    expect(own.status).toBe(200)
    const ownRows = await told(own.data.id)
    expect(ownRows.map((row) => row.memberId)).not.toContain(sani.memberId)
    expect(ownRows[0]?.subject).toMatchObject({ where: 'Cold room', urgent: false })
  })

  it('answers FEATURE_OFF when housekeeping is off', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'WO tests' })
    const off = await report(blessing.cookie, {})
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'WO tests' })
  })
})
