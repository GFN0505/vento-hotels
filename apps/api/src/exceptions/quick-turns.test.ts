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
import { notifications } from '../db/schema/notifications.ts'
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
  // The POS payments taken (unmatched: aged on the report after two days).
  const posPayments: string[] = []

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
    posPayments.push(paid.data.payments[0]?.id ?? '')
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

    it('4 h 00 min (with its seconds) still is: whole minutes count', async () => {
      const { after } = await shortStay(240 + 2 / 60)
      expect(after).toMatchObject({ exception: 'quick_turn', stayed: '4 h' })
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

    it('needs whole-group access, and reaches every live hotel as a setup change', async () => {
      // Kora's GMs given setup.manage: Bola still works at Ikeja only.
      await rpc(t, k.owner.cookie, 'permissions/set', {
        role: 'general_manager',
        permission: 'setup.manage',
        allowed: true,
        reason: 'Test: GMs set up their hotels',
      })
      const limited = await rpc<{ data?: { code?: string } }>(
        t,
        ikejaGm.cookie,
        'groupSettings/set',
        { quickTurnHours: 6 },
      )
      expect(limited.status).toBe(403)
      expect(limited.data.data?.code).toBe('WHOLE_GROUP_ONLY')
      const read = await rpc<GroupSettings>(t, ikejaGm.cookie, 'groupSettings/get', {})
      expect(read.data.canManage).toBe(false)
      await rpc(t, k.owner.cookie, 'permissions/set', {
        role: 'general_manager',
        permission: 'setup.manage',
        allowed: false,
        reason: 'Test over',
      })
      const changes = await events(k.orgId, 'group_settings.changed')
      expect(changes.at(-1)?.after).toMatchObject({
        quickTurnHours: 4,
        name: 'Quick turn hours 5 → 4',
        exception: 'setup_changed',
        liveProperty: true,
        liveHotelIds: [k.vi.id],
      })
    })

    it('a check-out reversed and redone is listed once', async () => {
      const { stay, after } = await shortStay(100)
      expect(after.exception).toBe('quick_turn')
      const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
        idempotencyKey: newId(),
        stayId: stay.id,
        reason: 'Guest came back for his bag and stayed',
      })
      expect(reversed.status).toBe(200)
      const [row] = await t.db.select().from(stays).where(eq(stays.id, stay.id))
      const again = await rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
        idempotencyKey: newId(),
        stayId: stay.id,
        version: row?.version,
      })
      expect(again.status).toBe(200)
      const outs = (await events(k.orgId, 'stay.checked_out')).filter(
        (e) => (e.after as { stayId?: string }).stayId === stay.id,
      )
      expect(outs).toHaveLength(2)
      expect(outs.filter((e) => (e.after as { exception?: string }).exception)).toHaveLength(1)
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

    it('a board dirty from someone who doesn’t assign rooms counts as set at the desk', async () => {
      const room = await readyRoom('inspected', 60)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'dirty', { source: 'board' })
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
      expect(await remade(room.id)).toHaveLength(1)
    })

    it('an Undo of your own mistaken clean within 8 seconds explains it; anyone else’s doesn’t', async () => {
      // Never ready since setup: a mistaken clean becomes the ready point, then Undo.
      const own = jrs[jrsIndex++]
      const other = jrs[jrsIndex++]
      if (!own || !other) throw new Error('out of rooms')
      await setStatus(t, k.frontDesk.cookie, k.vi.id, own.id, 'clean')
      expect(await remade(own.id)).toHaveLength(0)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, own.id, 'dirty', { source: 'undo' })
      await setStatus(t, k.frontDesk.cookie, k.vi.id, own.id, 'clean')
      expect(await remade(own.id)).toHaveLength(0)
      await setStatus(t, k.frontDesk.cookie, k.vi.id, other.id, 'clean')
      await setStatus(t, k.gm.cookie, k.vi.id, other.id, 'dirty', { source: 'undo' })
      await setStatus(t, k.frontDesk.cookie, k.vi.id, other.id, 'clean')
      expect(await remade(other.id)).toHaveLength(1)
    })

    it('a clean synced late is judged as of when it happened', async () => {
      const room = await readyRoom('inspected', 90)
      // Out of order after the clean (on the phone, 30 minutes ago): it doesn't explain it.
      const ooo = await outOfOrder(t, k.gm.cookie, {
        propertyId: k.vi.id,
        roomId: room.id,
        from: '2026-12-22',
        backInService: '2026-12-23',
      })
      expect(ooo.status).toBe(200)
      const synced = await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean', {
        occurredAt: new Date(Date.now() - 30 * MIN).toISOString(),
      })
      expect(synced.data.outcome).toBe('applied')
      expect(await remade(room.id)).toHaveLength(1)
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
      // Four short stays (3 h 59, 4 h 00, 4 h 01 at 5 hours, the redone one once), five re-made.
      expect(group?.items).toHaveLength(9)
      expect(group?.label).toBe('Quick turns')
      const stay = group?.items.find((i) => i.opens === 'reservation')
      expect(stay?.amount).toMatch(/^\d+\.\d\d$/)
      expect(stay?.reservationId).toBeTruthy()
      const room = group?.items.find((i) => i.opens === 'room')
      expect(room?.amount).toBeNull()
      expect(summaryOf(r)).toMatch(/9 quick turns \(Room \S+, Room \S+, /)
      // Revenue recorded, never a reduction: listed as information in the email.
      expect(textOf(r, null)).toContain('Quick turns (9) · revenue, not a reduction')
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
      // Tunde alone gets one bell alert (the resend added none). The front desk who checked the
      // guest out, named on the stay, and everyone else get nothing.
      const alerts = await t.db
        .select()
        .from(notifications)
        .where(
          and(eq(notifications.organizationId, k.orgId), eq(notifications.kind, 'exception_asked')),
        )
      expect(alerts.map((a) => a.memberId)).toEqual([k.gm.memberId])
      expect(alerts[0]?.subject).toMatchObject({
        kind: 'exception_asked',
        exceptionId: quickTurnId,
        reportDate: D,
        about: expect.stringMatching(/^Room \S+ · Quick turn$/),
        byName: 'Adaeze Okafor',
        note: 'Tunde, please confirm the guest’s ID matches the registration card. Thanks.',
      })
      expect(alerts[0]?.needsAction).toBe(true)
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

    it('refuses a key reused for another kind of write', async () => {
      const key = newId()
      const noted = await rpc(t, k.owner.cookie, 'exceptions/addNote', {
        ...ref(),
        idempotencyKey: key,
        text: 'Checking the card.',
      })
      expect(noted.status).toBe(200)
      const reused = await rpc<{ data?: { code?: string } }>(
        t,
        k.owner.cookie,
        'exceptions/markReviewed',
        { ...ref(), idempotencyKey: key },
      )
      expect(reused.status).toBe(409)
      expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    })

    it('follows up an unmatched payment by its own id', async () => {
      // Two days on, the POS payments not matched are listed by their payment ids.
      const later = { propertyId: k.vi.id, date: '2026-11-28', exceptionId: posPayments[0] ?? '' }
      const noted = await rpc<FollowUp>(t, k.owner.cookie, 'exceptions/addNote', {
        ...later,
        idempotencyKey: newId(),
        text: 'Kunle, please match this with the Moniepoint report.',
      })
      expect(noted.status).toBe(200)
      expect(noted.data.notes).toHaveLength(1)
      const read = await rpc<FollowUp>(t, k.gm.cookie, 'exceptions/followUp', later)
      expect(read.data.notes[0]?.text).toContain('Moniepoint')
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
        notes: 3,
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
