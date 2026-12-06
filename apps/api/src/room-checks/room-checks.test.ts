// Room checks and discrepancies against the test database (spec: docs/specs/stage-2-room-checks.md):
// the checks a person can do now (their floors, rooms out of order left out); a check compared at the
// phone's time, not at sync (a check-in in between raises nothing); a skipper's room dirty; sleeper
// with its stay; idempotent resends; resolving with a reason, never your own check; the night audit
// check; the owner's report line; the late banner; check times in settings; who may do what; other
// groups and other hotels.
import type {
  Board,
  ChartRoom,
  CheckTimesView,
  DueChecks,
  NightAuditState,
  OpenDiscrepancies,
  RoomCheckResult,
} from '@vento/shared'
import { addDays, calendarDateIn, currentSlot, newId, nightAt } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { stayRoomSegments } from '../db/schema/front-desk.ts'
import { notifications } from '../db/schema/notifications.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomChecks, roomDiscrepancies } from '../db/schema/room-checks.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { exceptionsOf } from '../owner-report/exceptions.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { DAY, type KoraBooking, koraBooking } from '../reservations/testing.ts'
import { assign, roomsOf } from '../tape-chart/testing.ts'
import type { Access } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { alertLateChecks } from './late.ts'

const url = process.env.TEST_DATABASE_URL
const LAGOS = 'Africa/Lagos'
const HOUR = 60 * 60 * 1000
// The floor's check: two hours ago, in the span of the hotel's midnight check time of that day.
const CHECK_AT = new Date(Date.now() - 2 * HOUR)
const CHECK_DATE = calendarDateIn(LAGOS, CHECK_AT)

describe.skipIf(!url)('room checks', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraBooking
  let dlk: ChartRoom[]
  let floor = 0
  let blessing: Person
  let peter: Person
  let grace: Person
  const room = (index: number) => {
    const found = dlk[index]
    if (!found) throw new Error(`no room ${index}`)
    return found
  }
  const today = () => calendarDateIn(LAGOS)
  // One floor's check: every DLK room as the system has it, unless `found` says otherwise.
  const submit = (
    who: Person,
    found: Record<string, 'occupied' | 'vacant'>,
    extra: Record<string, unknown> = {},
  ) =>
    rpc<RoomCheckResult>(t, who.cookie, 'roomChecks/submit', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      floor,
      date: CHECK_DATE,
      time: '00:00',
      checkedAt: CHECK_AT.toISOString(),
      marks: dlk.map((r) => ({ roomId: r.id, found: found[r.id] ?? 'vacant' })),
      ...extra,
    })
  const open = async (cookie: string) => {
    const read = await rpc<OpenDiscrepancies>(t, cookie, 'roomChecks/discrepancies', {
      propertyId: k.vi.id,
    })
    if (read.status !== 200) throw new Error(`list failed: ${read.data.message}`)
    return read.data.items
  }
  // A stay in the room, checked in at `inAt` (and out at `outAt`), written straight to the stay.
  const inRoom = async (index: number, inAt: Date, outAt: Date | null = null) => {
    const made = await bookStay(t, k.gm.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: addDays(DAY, 1),
    })
    const placed = await assign(t, k.gm.cookie, made.stay, room(index).id)
    if (placed.status !== 200) throw new Error(`assign failed: ${placed.data.message}`)
    await t.db
      .update(stays)
      .set({
        status: outAt ? 'checked_out' : 'checked_in',
        checkedInAt: inAt,
        checkedInByName: 'Chiamaka Eze',
        checkedInBusinessDate: DAY,
        ...(outAt
          ? { checkedOutAt: outAt, checkedOutByName: 'Chiamaka Eze', checkedOutBusinessDate: DAY }
          : {}),
      })
      .where(eq(stays.id, made.stay.id))
    return made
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
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'RC tests' })
    }
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    const [first] = await t.db
      .select({ floor: rooms.floor })
      .from(rooms)
      .where(eq(rooms.id, room(0).id))
    floor = first?.floor ?? 0
    blessing = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    peter = await person(t, k.orgId, 'Peter Eko', 'room_attendant')
    grace = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    for (const who of [blessing, peter, grace]) await limitTo(t, k.owner, who, [k.vi.id])
    // A live hotel: its exceptions reach the owner's report.
    await t.db
      .update(properties)
      .set({ liveSince: addDays(DAY, -1) })
      .where(eq(properties.id, k.vi.id))
    // Blessing has two DLK rooms this shift; the check time is midnight, so one is always due.
    const given = await rpc(t, grace.cookie, 'housekeeping/assign', {
      propertyId: k.vi.id,
      roomIds: [room(0).id, room(1).id],
      attendantId: blessing.memberId,
    })
    if (given.status !== 200) throw new Error('assign failed')
    const times = await rpc(t, k.gm.cookie, 'roomChecks/setTimes', {
      propertyId: k.vi.id,
      times: ['00:00'],
    })
    if (times.status !== 200) throw new Error(`times failed: ${JSON.stringify(times.data)}`)
  }, 120_000)

  it('keeps check times per hotel: the GM sets them, sorted and audited; others read them', async () => {
    const set = await rpc<CheckTimesView>(t, k.gm.cookie, 'roomChecks/setTimes', {
      propertyId: k.ikeja.id,
      times: ['22:00', '06:30'],
    })
    expect(set.status).toBe(404)
    const ikeja = await rpc<CheckTimesView>(t, k.owner.cookie, 'roomChecks/setTimes', {
      propertyId: k.ikeja.id,
      times: ['22:00', '06:30'],
    })
    expect(ikeja.data).toEqual({ times: ['06:30', '22:00'], canEdit: true })
    const events = await auditFor(t, k.orgId, 'property.room_check_times_changed', k.ikeja.id)
    expect(events[0]?.before).toEqual({ roomCheckTimes: ['10:00', '16:00', '22:00'] })
    const twice = await rpc(t, k.owner.cookie, 'roomChecks/setTimes', {
      propertyId: k.ikeja.id,
      times: ['10:00', '10:00'],
    })
    expect(twice.status).toBe(400)
    const byGrace = await rpc(t, grace.cookie, 'roomChecks/setTimes', {
      propertyId: k.vi.id,
      times: ['10:00'],
    })
    expect(byGrace.status).toBe(403)
    const read = await rpc<CheckTimesView>(t, grace.cookie, 'roomChecks/times', {
      propertyId: k.vi.id,
    })
    expect(read.data).toEqual({ times: ['00:00'], canEdit: false })
  })

  it('shows each person their floors due now, without rooms out of order', async () => {
    await t.db.insert(roomOutOfOrder).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      roomId: room(5).id,
      fromDate: DAY,
      backInService: addDays(DAY, 2),
      reason: 'ac',
      businessDate: DAY,
      byMemberId: k.gm.memberId,
      byName: 'Tunde Bello',
      idempotencyKey: newId(),
    })
    const due = await rpc<DueChecks>(t, blessing.cookie, 'roomChecks/due', { propertyId: k.vi.id })
    expect(due.status).toBe(200)
    expect(due.data.slot).toMatchObject({ date: today(), time: '00:00' })
    expect(due.data.floors.map((f) => f.floor)).toEqual([floor])
    const numbers = due.data.floors[0]?.rooms.map((r) => r.number)
    expect(numbers).toContain(room(2).number)
    expect(numbers).not.toContain(room(5).number)
    expect(due.data.floors[0]?.sent).toBeNull()
    // No system status goes to the phone.
    expect(JSON.stringify(due.data)).not.toMatch(/occupied|vacant|stay/)
    // Peter has no rooms; Grace assigns, so she sees every floor with rooms today.
    const none = await rpc<DueChecks>(t, peter.cookie, 'roomChecks/due', { propertyId: k.vi.id })
    expect(none.data.floors).toEqual([])
    const all = await rpc<DueChecks>(t, grace.cookie, 'roomChecks/due', { propertyId: k.vi.id })
    expect(all.data.floors.map((f) => f.floor)).toEqual([floor])
    // The GM and the front desk don't do room checks.
    expect((await rpc(t, k.gm.cookie, 'roomChecks/due', { propertyId: k.vi.id })).status).toBe(403)
    expect(
      (await rpc(t, k.frontDesk.cookie, 'roomChecks/due', { propertyId: k.vi.id })).status,
    ).toBe(403)
    dlk = dlk.filter((r) => r.id !== room(5).id)
  })

  it('compares at the check time: a skipper (room dirty), a sleeper (with its stay), and no false alert for a check-in since', async () => {
    const now = Date.now()
    // Room 1: in since 3 h ago, found empty 2 h ago. Room 2: clean, found used. Room 3: checked in
    // 1 h ago, after the check: vacant at the check time, so Vacant raises nothing. Room 4: checked
    // out 1 h ago, after the check: Occupied raises nothing.
    const sleeper = await inRoom(1, new Date(now - 3 * HOUR))
    await inRoom(3, new Date(now - HOUR))
    await inRoom(4, new Date(now - 5 * HOUR), new Date(now - HOUR))
    await t.db
      .update(rooms)
      .set({ housekeepingStatus: 'clean' })
      .where(eq(rooms.id, room(2).id))
    const key = newId()
    const sent = await submit(
      blessing,
      { [room(1).id]: 'vacant', [room(2).id]: 'occupied', [room(4).id]: 'occupied' },
      { idempotencyKey: key },
    )
    expect(sent.status).toBe(200)
    expect(sent.data).toMatchObject({ floor, time: '00:00', rooms: dlk.length, differences: 2 })
    // Blessing is told the count only.
    expect(JSON.stringify(sent.data)).not.toMatch(/skipper|sleeper/)

    const items = await open(k.gm.cookie)
    expect(items.map((d) => [d.kind, d.roomNumber]).sort()).toEqual([
      ['skipper', room(2).number],
      ['sleeper', room(1).number],
    ])
    const sleeperItem = items.find((d) => d.kind === 'sleeper')
    expect(sleeperItem?.stay?.reservationNumber).toBe(sleeper.number)
    expect(items.find((d) => d.kind === 'skipper')?.words).toBe(
      `Room ${room(2).number} · shown vacant, found used at 00:00 (attendant: Blessing Udo)`,
    )
    expect(items.every((d) => d.canResolve)).toBe(true)
    const [skipped] = await t.db
      .select()
      .from(rooms)
      .where(eq(rooms.id, room(2).id))
    expect(skipped?.housekeepingStatus).toBe('dirty')
    const statusEvents = await auditFor(t, k.orgId, 'room.status_changed', room(2).id)
    expect(statusEvents.at(-1)?.after).toMatchObject({ source: 'room_check' })

    const submitted = await auditFor(t, k.orgId, 'room_check.submitted', sent.data.id)
    expect(submitted[0]?.after).toMatchObject({
      floor,
      differences: [room(1).number, room(2).number].sort(),
    })
    const created = await auditFor(t, k.orgId, 'room_discrepancy.created')
    expect(created).toHaveLength(2)
    expect(created[0]?.after).toMatchObject({ exception: 'room_discrepancy' })

    // The outbox sends it again: the same answer, nothing new.
    const again = await submit(blessing, {}, { idempotencyKey: key })
    expect(again.data).toEqual(sent.data)
    const kept = await t.db.select().from(roomChecks).where(eq(roomChecks.organizationId, k.orgId))
    expect(kept).toHaveLength(1)
    // The same key for another floor is refused.
    const reused = await submit(blessing, {}, { idempotencyKey: key, floor: floor + 1 })
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
  })

  it('tells the GM and owner in the bell of each difference, at once, never the checker', async () => {
    const found = await t.db
      .select()
      .from(roomDiscrepancies)
      .where(eq(roomDiscrepancies.organizationId, k.orgId))
    expect(found.length).toBeGreaterThan(0)
    for (const d of found) {
      const told = await t.db
        .select({ memberId: notifications.memberId, subject: notifications.subject })
        .from(notifications)
        .where(and(eq(notifications.organizationId, k.orgId), eq(notifications.eventKey, d.id)))
      const who = told.map((row) => row.memberId)
      expect(who).toContain(k.gm.memberId)
      expect(who).toContain(k.owner.memberId)
      expect(who).not.toContain(blessing.memberId)
      expect(told[0]?.subject).toEqual({
        kind: 'room_discrepancy_found',
        discrepancyId: d.id,
        roomNumber: d.roomNumber,
        discrepancy: d.kind,
        time: d.slot,
        checkedByName: d.checkedByName,
      })
    }
  })

  it('keeps a second check of the same floor and time, without opening a room twice', async () => {
    const second = await submit(grace, {
      [room(1).id]: 'vacant',
      [room(2).id]: 'occupied',
      [room(4).id]: 'occupied',
    })
    expect(second.data.differences).toBe(2)
    expect(await open(k.gm.cookie)).toHaveLength(2)
    expect(await auditFor(t, k.orgId, 'room_discrepancy.created')).toHaveLength(2)
    const [event] = await auditFor(t, k.orgId, 'room_check.submitted', second.data.id)
    expect(event?.after).toMatchObject({
      alreadyOpen: [room(1).number, room(2).number].sort(),
    })
  })

  it('takes only the check time that holds the moment it was done', async () => {
    const notATime = await submit(blessing, {}, { time: '10:00' })
    expect(notATime.data.data?.code).toBe('ROOM_CHECK_TIME')
    const otherDay = await submit(blessing, {}, { date: addDays(CHECK_DATE, -1) })
    expect(otherDay.data.data?.code).toBe('ROOM_CHECK_SLOT')
    // Ten days old: compared now, so it must be today's check.
    const stale = await submit(
      blessing,
      {},
      {
        checkedAt: new Date(Date.now() - 10 * 24 * HOUR).toISOString(),
        date: CHECK_DATE,
      },
    )
    if (CHECK_DATE === today()) expect(stale.status).toBe(200)
    else expect(stale.data.data?.code).toBe('ROOM_CHECK_SLOT')
  })

  it('compares a stay moved in house against the room it held that night', async () => {
    const jrs = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id)
    const [a, b] = jrs
    if (!a || !b) throw new Error('no suites')
    const [row] = await t.db.select({ floor: rooms.floor }).from(rooms).where(eq(rooms.id, a.id))
    const made = await bookStay(t, k.gm.cookie, k.vi.id, {
      roomTypeId: k.types.jrs.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: addDays(DAY, 1),
    })
    await assign(t, k.gm.cookie, made.stay, b.id)
    await t.db
      .update(stays)
      .set({
        status: 'checked_in',
        checkedInAt: new Date(CHECK_AT.getTime() - HOUR),
        checkedInByName: 'Chiamaka Eze',
        checkedInBusinessDate: DAY,
      })
      .where(eq(stays.id, made.stay.id))
    // The night of the check was spent in a, then the stay moved to b.
    const night = nightAt(CHECK_AT, LAGOS, '12:00')
    await t.db.insert(stayRoomSegments).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      stayId: made.stay.id,
      roomId: a.id,
      roomTypeId: k.types.jrs.id,
      fromDate: night,
      toDate: addDays(night, 1),
    })
    const check = await submit(
      grace,
      {},
      {
        floor: row?.floor,
        marks: [
          { roomId: a.id, found: 'occupied' },
          { roomId: b.id, found: 'vacant' },
        ],
      },
    )
    expect(check.status).toBe(200)
    expect(check.data.differences).toBe(0)
  })

  it('compares a phone time in the future, or over 7 days old, at the server time', async () => {
    const before = Date.now()
    const ahead = await submit(
      grace,
      {},
      {
        date: today(),
        checkedAt: new Date(before + 24 * HOUR).toISOString(),
        marks: [{ roomId: room(0).id, found: 'vacant' }],
      },
    )
    expect(ahead.status).toBe(200)
    const [row] = await t.db.select().from(roomChecks).where(eq(roomChecks.id, ahead.data.id))
    expect(row?.checkedAt.getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(row?.checkedAt.getTime()).toBeLessThan(before + HOUR)
  })

  it('refuses a room on another floor, another group and another hotel', async () => {
    const [other] = await t.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.propertyId, k.vi.id), eq(rooms.floor, floor + 1)))
    const wrong = await submit(blessing, {}, { marks: [{ roomId: other?.id, found: 'vacant' }] })
    expect(wrong.data.data?.code).toBe('ROOM_CHECK_ROOM')
    expect((await submit(k.other, {})).status).toBe(404)
    const outsider = await rpc(t, k.other.cookie, 'roomChecks/discrepancies', {
      propertyId: k.vi.id,
    })
    expect(outsider.status).toBe(404)
    const ikejaGm = await person(t, k.orgId, 'Ifeoma Obi', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    const [any] = await open(k.gm.cookie)
    const elsewhere = await rpc(t, ikejaGm.cookie, 'roomChecks/resolve', {
      id: any?.id,
      reason: 'Not my hotel',
    })
    expect(elsewhere.status).toBe(404)
    const listElsewhere = await rpc(t, ikejaGm.cookie, 'roomChecks/discrepancies', {
      propertyId: k.vi.id,
    })
    expect(listElsewhere.status).toBe(404)
    const byOther = await rpc(t, k.other.cookie, 'roomChecks/resolve', {
      id: any?.id,
      reason: 'Not my group',
    })
    expect(byOther.status).toBe(404)
    const blessingAtIkeja = await submit(blessing, {}, { propertyId: k.ikeja.id })
    expect(blessingAtIkeja.status).toBe(404)
  })

  it('holds night audit, lists it in the owner report, and resolves with a reason, never by the checker', async () => {
    const state = async () =>
      (await rpc<NightAuditState>(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.vi.id })).data
    const held = (await state()).checks.find((c) => c.kind === 'room_discrepancies')
    expect(held).toMatchObject({
      tone: 'block',
      title: `${(await open(k.gm.cookie)).length} room discrepancies not resolved`,
    })

    // The owner does a check and finds a difference: someone else resolves it.
    const own = await submit(
      k.owner,
      { [room(0).id]: 'occupied' },
      {
        marks: [{ roomId: room(0).id, found: 'occupied' }],
      },
    )
    expect(own.data.differences).toBe(1)
    const mine = (await open(k.owner.cookie)).find((d) => d.roomNumber === room(0).number)
    expect(mine?.canResolve).toBe(false)
    const refused = await rpc(t, k.owner.cookie, 'roomChecks/resolve', {
      id: mine?.id,
      reason: 'Looked again',
    })
    expect(refused.data.data?.code).toBe('DISCREPANCY_OWN_CHECK')
    expect(
      (await rpc(t, blessing.cookie, 'roomChecks/resolve', { id: mine?.id, reason: 'Fine' }))
        .status,
    ).toBe(403)
    const short = await rpc(t, k.gm.cookie, 'roomChecks/resolve', { id: mine?.id, reason: 'ok' })
    expect(short.status).toBe(400)

    for (const item of await open(k.gm.cookie)) {
      const done = await rpc(t, k.gm.cookie, 'roomChecks/resolve', {
        id: item.id,
        reason: 'Guest stayed with a friend; one night charged',
      })
      expect(done.data).toEqual({ id: item.id, resolvedByName: 'Tunde Bello' })
    }
    const twice = await rpc(t, k.gm.cookie, 'roomChecks/resolve', { id: mine?.id, reason: 'Again' })
    expect(twice.data.data?.code).toBe('DISCREPANCY_RESOLVED')
    expect(await open(k.gm.cookie)).toEqual([])
    expect((await state()).checks.some((c) => c.kind === 'room_discrepancies')).toBe(false)
    const [resolved] = await t.db
      .select()
      .from(roomDiscrepancies)
      .where(eq(roomDiscrepancies.id, mine?.id ?? ''))
    expect(resolved).toMatchObject({ status: 'resolved', resolvedByName: 'Tunde Bello' })
    const events = await auditFor(t, k.orgId, 'room_discrepancy.resolved', mine?.id)
    expect(events[0]).toMatchObject({
      reason: 'Guest stayed with a friend; one night charged',
      before: { status: 'open' },
    })

    // The owner's report of the day found lists each one, with how it was resolved.
    const groups = await exceptionsOf(
      t.db,
      { organizationId: k.orgId } as Access,
      { id: k.vi.id, timeZone: LAGOS, live: false },
      DAY,
    )
    const line = groups.find((g) => g.type === 'room_discrepancy')
    expect(line?.label).toBe('Room discrepancies')
    expect(line?.items).toHaveLength(
      (await auditFor(t, k.orgId, 'room_discrepancy.created')).length,
    )
    expect(line?.items[0]?.reason).toBe(
      'Resolved by Tunde Bello: Guest stayed with a friend; one night charged',
    )
  })

  it('tells supervisors and GMs on the board when a check is late, and nobody else', async () => {
    const late = currentSlot(['00:00'], new Date(), LAGOS)?.late
    await t.db.delete(roomDiscrepancies).where(eq(roomDiscrepancies.organizationId, k.orgId))
    await t.db.delete(roomChecks).where(eq(roomChecks.organizationId, k.orgId))
    const board = async (cookie: string) =>
      (await rpc<Board>(t, cookie, 'housekeeping/board', { propertyId: k.vi.id })).data
    expect((await board(grace.cookie)).lateChecks).toEqual(late ? [{ time: '00:00', floor }] : [])
    expect((await board(k.gm.cookie)).lateChecks).toEqual(late ? [{ time: '00:00', floor }] : [])
    expect((await board(k.frontDesk.cookie)).lateChecks).toEqual([])
    // The 5-minute sweep tells supervisors and GMs once per floor and check time (at 01:00 Lagos
    // today, an hour after the hotel's 00:00 check).
    const oneAm = new Date(`${calendarDateIn(LAGOS, new Date())}T00:00:00Z`)
    await alertLateChecks(t.db, oneAm)
    await alertLateChecks(t.db, oneAm)
    const told = await t.db
      .select({ memberId: notifications.memberId, subject: notifications.subject })
      .from(notifications)
      .where(
        and(eq(notifications.organizationId, k.orgId), eq(notifications.kind, 'room_check_late')),
      )
    const who = told.map((row) => row.memberId)
    expect(who).toContain(grace.memberId)
    expect(who).toContain(k.gm.memberId)
    expect(who).not.toContain(blessing.memberId)
    expect(who).not.toContain(k.frontDesk.memberId)
    expect(new Set(who).size).toBe(who.length)
    expect(told[0]?.subject).toEqual({
      kind: 'room_check_late',
      date: calendarDateIn(LAGOS, oneAm),
      time: '00:00',
      floor,
    })
    await submit(blessing, {}, { date: today(), checkedAt: new Date().toISOString() })
    expect((await board(grace.cookie)).lateChecks).toEqual([])
    // The floor reads as sent for this check time.
    const due = await rpc<DueChecks>(t, blessing.cookie, 'roomChecks/due', { propertyId: k.vi.id })
    expect(due.data.floors[0]?.sent?.byName).toBe('Blessing Udo')
  })
})
