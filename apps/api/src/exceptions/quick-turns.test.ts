// Quick turns and notes on exceptions (spec: docs/specs/stage-2-quick-turns.md). Kora Victoria
// Island, live since 16 Nov 2026, business date 25 Nov: short stays at the threshold, the group's
// threshold changed, rooms re-made with no check-out and the dust and maintenance negatives, the
// quick turns in the closed day's report (for information, its summary line), then notes, Ask the
// GM, Mark reviewed and Reopen with their audit events, idempotent, refused to the front desk and to
// anyone outside the hotel or the group.
import {
  type ChartRoom,
  dec,
  type FollowUp,
  type GroupSettings,
  type NightAuditRun,
  newId,
  type OwnerReport,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { close, countOf, submit } from '../cash/testing.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import {
  FLOAT,
  inHouse,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  take,
} from '../folios/testing.ts'
import { summaryOf, textOf } from '../owner-report/send.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { outOfOrder, roomsOf, setStatus } from '../tape-chart/testing.ts'
import { koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const MIN = 60_000

describe.skipIf(!url)('quick turns and notes on exceptions', () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  const D = DAY
  let roomIndex = 0
  let jrs: ChartRoom[] = []
  let jrsIndex = 0
  let shift: Awaited<ReturnType<typeof openShift>>
  let pos = dec('0')

  const events = (organizationId: string, action: string) =>
    t.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.action, action)))
      .orderBy(asc(auditEvents.createdAt))

  // A one-night stay checked in `minutesAgo` before now, paid by POS and checked out.
  async function shortStay(minutesAgo: number) {
    const g = await inHouse(t, k, D, roomIndex++, 1)
    await t.db
      .update(stays)
      .set({ checkedInAt: new Date(Date.now() - minutesAgo * MIN) })
      .where(eq(stays.id, g.stay.id))
    const prep = await rpc<{ nightsTotal: string }>(t, k.frontDesk.cookie, 'checkOut/prepare', {
      stayId: g.stay.id,
    })
    const paid = await take(t, k.frontDesk, g.stay.id, [
      {
        method: 'pos_terminal',
        amount: prep.data.nightsTotal,
        posTerminalId: k.terminal.id,
        reference: nextRrn(),
      },
    ])
    expect(paid.status).toBe(200)
    pos = pos.plus(prep.data.nightsTotal)
    const [row] = await t.db.select().from(stays).where(eq(stays.id, g.stay.id))
    const out = await rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
      idempotencyKey: newId(),
      stayId: g.stay.id,
      version: row?.version,
    })
    expect(out.status).toBe(200)
    const [event] = (await events(k.orgId, 'stay.checked_out')).filter(
      (e) => (e.after as { stayId?: string }).stayId === g.stay.id,
    )
    return { ...g, after: (event?.after ?? {}) as Record<string, unknown> }
  }

  // A vacant room shown `status` since `minutesAgo`, by Grace.
  async function readyRoom(status: 'clean' | 'inspected', minutesAgo: number) {
    const room = jrs[jrsIndex++]
    if (!room) throw new Error('out of rooms')
    await t.db
      .update(rooms)
      .set({
        housekeepingStatus: status,
        housekeepingStatusAt: new Date(Date.now() - minutesAgo * MIN),
        housekeepingStatusByName: 'Grace Adeyemi',
      })
      .where(eq(rooms.id, room.id))
    // As an inspection records it.
    await t.db.insert(auditEvents).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      actorName: 'Grace Adeyemi',
      action: 'room.status_changed',
      entityType: 'room',
      entityId: room.id,
      businessDate: D,
      after: { number: room.number, housekeepingStatus: status, applied: true },
      createdAt: new Date(Date.now() - minutesAgo * MIN),
    })
    return room
  }

  const remade = async (roomId: string) =>
    (await events(k.orgId, 'room.quick_turn')).filter((e) => e.entityId === roomId)

  beforeAll(async () => {
    k = await koraFolios(t)
    ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    shift = await openShift(t, k, k.frontDesk)
    jrs = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id)
  }, 180_000)

  describe('short stays', () => {
    it('3 h 59 min is a quick turn, with the facts on the check-out', async () => {
      const { after } = await shortStay(239)
      expect(after).toMatchObject({
        exception: 'quick_turn',
        cause: 'short_stay',
        thresholdHours: 4,
        nightsCharged: 1,
        refunded: '0.00',
        liveProperty: true,
      })
      expect(after.words).toMatch(
        /^Room \S+ checked out 3 h 59 min after check-in\. Charged ₦[\d,]+\.\d\d \(full night\), taxes included\. No refund\.$/,
      )
    })

    it('4 h 01 min is not', async () => {
      const { after } = await shortStay(241)
      expect(after.exception).toBeUndefined()
    })

    it('follows the group threshold, changed by people who manage the group, audited', async () => {
      const refused = await rpc(t, k.frontDesk.cookie, 'groupSettings/set', { quickTurnHours: 5 })
      expect(refused.status).toBe(403)
      const wrong = await rpc(t, k.owner.cookie, 'groupSettings/set', { quickTurnHours: 13 })
      expect(wrong.status).toBe(400)
      const set = await rpc<GroupSettings>(t, k.owner.cookie, 'groupSettings/set', {
        quickTurnHours: 5,
      })
      expect(set.data).toEqual({ quickTurnHours: 5, canManage: true })
      const read = await rpc<GroupSettings>(t, k.frontDesk.cookie, 'groupSettings/get', {})
      expect(read.data).toEqual({ quickTurnHours: 5, canManage: false })
      const [changed] = await events(k.orgId, 'group_settings.changed')
      expect(changed).toMatchObject({
        before: { quickTurnHours: 4 },
        after: { quickTurnHours: 5 },
      })
      const { after } = await shortStay(241)
      expect(after).toMatchObject({ exception: 'quick_turn', thresholdHours: 5 })
      await rpc(t, k.owner.cookie, 'groupSettings/set', { quickTurnHours: 4 })
    })
  })

  describe('re-made with no check-out', () => {
    it('a vacant inspected room cleaned again is a quick turn, in facts', async () => {
      const room = await readyRoom('inspected', 90)
      const cleaned = await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
      expect(cleaned.status).toBe(200)
      const [event] = await remade(room.id)
      expect(event?.after).toMatchObject({
        exception: 'quick_turn',
        cause: 'remade',
        readyStatus: 'inspected',
        readyByName: 'Grace Adeyemi',
        liveProperty: true,
      })
      expect((event?.after as { words?: string } | undefined)?.words).toMatch(
        new RegExp(
          `^Room ${room.number} cleaned at \\d\\d:\\d\\d by .+\\. It showed vacant and inspected since \\d+ \\w+ \\d\\d:\\d\\d \\(Grace\\) with no check-out\\.$`,
        ),
      )
    })

    it('so is one set dirty at the desk with no stay, then cleaned', async () => {
      const room = await readyRoom('clean', 60)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'dirty')
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
      expect(await remade(room.id)).toHaveLength(1)
    })

    it('a supervisor’s re-clean from the board (dust) is not', async () => {
      const room = await readyRoom('inspected', 60)
      await setStatus(t, k.gm.cookie, k.vi.id, room.id, 'dirty', { source: 'board' })
      await setStatus(t, k.gm.cookie, k.vi.id, room.id, 'clean', { source: 'board' })
      expect(await remade(room.id)).toHaveLength(0)
    })

    it('a room out of order since it was ready (maintenance) is not', async () => {
      const room = await readyRoom('inspected', 60)
      const ooo = await outOfOrder(t, k.gm.cookie, {
        propertyId: k.vi.id,
        roomId: room.id,
        from: '2026-12-20',
        backInService: '2026-12-21',
      })
      expect(ooo.status).toBe(200)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
      expect(await remade(room.id)).toHaveLength(0)
    })

    it('a departure room cleaned after its check-out is not', async () => {
      const { room } = await shortStay(600)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
      expect(await remade(room.id)).toHaveLength(0)
    })
  })

  describe("in the owner's report, then followed up", () => {
    let quickTurnId: string
    const report = (who: Person, propertyId = k.vi.id) =>
      rpc<OwnerReport>(t, who.cookie, 'ownerReport/get', { propertyId, date: D })
    const ref = () => ({ propertyId: k.vi.id, date: D, exceptionId: quickTurnId })

    beforeAll(async () => {
      // The desk's shift counted and closed first (night audit waits for it).
      const counted = await submit(
        t,
        k.frontDesk,
        countOf(shift, FLOAT, {
          pos: toAmount(pos),
          foreign: [{ currency: 'USD', amount: '0' }],
        }),
      )
      expect(counted.data.status, counted.data.message).toBe('counted')
      const shut = await close(t, k.frontDesk, counted.data, {
        floatKept: '0',
        bagNumber: 'SB-0042',
      })
      expect(shut.status, shut.data.message).toBe(200)
      const closed = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        businessDate: D,
      })
      expect(closed.data, JSON.stringify(closed.data)).toMatchObject({ status: 'completed' })
    }, 120_000)

    it('lists quick turns for information, with the summary line', async () => {
      const r = (await report(k.owner)).data
      const group = r.groups.find((g) => g.type === 'quick_turn')
      // Two short stays, two re-made rooms.
      expect(group?.items).toHaveLength(4)
      expect(group?.label).toBe('Quick turns')
      const stay = group?.items.find((i) => i.opens === 'reservation')
      expect(stay?.amount).toMatch(/^\d+\.\d\d$/)
      expect(stay?.reservationId).toBeTruthy()
      const room = group?.items.find((i) => i.opens === 'room')
      expect(room?.amount).toBeNull()
      expect(summaryOf(r)).toMatch(/4 quick turns \(Room \S+, Room \S+, Room \S+, Room \S+, /)
      // Revenue recorded, never a reduction: listed as information in the email.
      expect(textOf(r, null)).toContain('Quick turns (4) · revenue, not a reduction')
      quickTurnId = stay?.id ?? ''
      expect(r.followUps).toEqual([])
    })

    it('asks the GM with a note, which the report shows until reviewed', async () => {
      const key = newId()
      const asked = await rpc<FollowUp>(t, k.owner.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: key,
        text: 'Tunde, please confirm the guest’s ID matches the registration card. Thanks.',
        ask: true,
      })
      expect(asked.status).toBe(200)
      expect(asked.data.notes).toHaveLength(1)
      expect(asked.data.notes[0]).toMatchObject({ byName: 'Adaeze Okafor', toName: 'Tunde Bello' })
      expect(asked.data.gm).toEqual({ name: 'Tunde Bello' })
      // A resend applies nothing again.
      const again = await rpc<FollowUp>(t, k.owner.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: key,
        text: 'Tunde, please confirm the guest’s ID matches the registration card. Thanks.',
        ask: true,
      })
      expect(again.data.notes).toHaveLength(1)
      const [added] = await events(k.orgId, 'exception.note_added')
      expect(added).toMatchObject({
        entityId: quickTurnId,
        after: { askedName: 'Tunde Bello', reportDate: D },
      })
      const row = (await report(k.owner)).data.followUps[0]
      expect(row).toMatchObject({ exceptionId: quickTurnId, state: 'asked', name: 'Tunde Bello' })
    })

    it('lets the GM reply, and refuses the front desk and other hotels and groups', async () => {
      const gm = await rpc<FollowUp>(t, k.gm.cookie, 'exceptions/followUp', ref())
      expect(gm.data.gm).toBeNull()
      expect(gm.data.canReview).toBe(true)
      const reply = await rpc<FollowUp>(t, k.gm.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: newId(),
        text: 'ID checked, matches. Guest is a regular.',
      })
      expect(reply.data.notes.map((n) => n.byName)).toEqual(['Adaeze Okafor', 'Tunde Bello'])
      const desk = await rpc(t, k.frontDesk.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: newId(),
        text: 'Hello',
      })
      expect(desk.status).toBe(403)
      expect((await rpc(t, k.frontDesk.cookie, 'exceptions/followUp', ref())).status).toBe(403)
      expect((await rpc(t, ikejaGm.cookie, 'exceptions/followUp', ref())).status).toBe(404)
      const other = await koraGroup(t)
      // Another group's owner never reaches it (refused before or at the hotel).
      const outsider = await rpc(t, other.owner.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: newId(),
        text: 'Hello',
      })
      expect([403, 404]).toContain(outsider.status)
      const unknown = await rpc(t, k.owner.cookie, 'exceptions/followUp', {
        ...ref(),
        exceptionId: newId(),
      })
      expect(unknown.status).toBe(404)
    })

    it('marks it reviewed, then reopens it, each audited once', async () => {
      const key = newId()
      const reviewed = await rpc<FollowUp>(t, k.owner.cookie, 'exceptions/markReviewed', {
        ...ref(),
        idempotencyKey: key,
      })
      expect(reviewed.data.reviewed?.byName).toBe('Adaeze Okafor')
      await rpc(t, k.owner.cookie, 'exceptions/markReviewed', { ...ref(), idempotencyKey: key })
      expect(await events(k.orgId, 'exception.reviewed')).toHaveLength(1)
      expect((await report(k.owner)).data.followUps[0]).toMatchObject({
        state: 'reviewed',
        name: 'Adaeze Okafor',
        notes: 2,
      })
      const reopened = await rpc<FollowUp>(t, k.gm.cookie, 'exceptions/reopen', {
        ...ref(),
        idempotencyKey: newId(),
      })
      expect(reopened.data.reviewed).toBeNull()
      const [event] = await events(k.orgId, 'exception.reopened')
      expect(event).toMatchObject({ before: { reviewed: true, reviewedByName: 'Adaeze Okafor' } })
      expect((await report(k.owner)).data.followUps[0]?.state).toBe('asked')
      // Notes stay: the table refuses changes.
      await expect(
        t.db.execute(sql`delete from exception_notes where organization_id = ${k.orgId}::uuid`),
      ).rejects.toThrow()
    })
  })
})
