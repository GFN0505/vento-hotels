// Night audit against the test database through the real HTTP flow (spec: stage-1-night-audit.md,
// "Tests"). Kora Victoria Island, live since 16 Nov 2026, taxes as brick 3's starting rules. The test
// app has no job queue, so a run is worked inline and Run answers with it completed.
import {
  addDays,
  type DayClose,
  dec,
  type NightAuditRun,
  type NightAuditState,
  newId,
  type ShiftView,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { countOf, submit, thousands } from '../cash/testing.ts'
import {
  addAccount,
  billTo,
  checkOutWith,
  type KoraCityLedger,
  koraCityLedger,
} from '../city-ledger/testing.ts'
import { folioPostings, folios, roomNightCharges } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { stayNights } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { setHotel } from '../finance/testing.ts'
import { FLOAT, inHouse, openShift, take } from '../folios/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { setStatus } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { openingOf, starterAccess } from './context.ts'
import { followedDate } from './follow-calendar.ts'
import { postPass } from './post.ts'
import { startNightAudit } from './start.ts'

const url = process.env.TEST_DATABASE_URL

describe('the opening rule and the pre-go-live date (no database)', () => {
  const hotel = { businessDate: '2026-11-25', timeZone: 'Africa/Lagos' }
  it('opens at 23:00 hotel time on the business date', () => {
    expect(openingOf(hotel, { now: new Date('2026-11-25T21:59:00Z') }).open).toBe(false)
    expect(openingOf(hotel, { now: new Date('2026-11-25T22:00:00Z') }).open).toBe(true)
    expect(openingOf(hotel, { now: new Date('2026-11-25T23:30:00Z') }).open).toBe(true)
  })
  it('opens at once when the date is behind, and any time with the switch', () => {
    const behind = openingOf(hotel, { now: new Date('2026-11-28T09:00:00Z') })
    expect(behind).toMatchObject({ open: true, daysBehind: 3 })
    expect(openingOf(hotel, { now: new Date('2026-11-25T08:00:00Z'), anyTime: true }).open).toBe(
      true,
    )
  })
  it('follows the calendar from 06:00 local, only forward', () => {
    const tz = 'Africa/Lagos'
    expect(followedDate('2026-11-25', tz, new Date('2026-11-26T04:59:00Z'))).toBe('2026-11-25')
    expect(followedDate('2026-11-25', tz, new Date('2026-11-26T05:00:00Z'))).toBe('2026-11-26')
    expect(followedDate('2026-11-27', tz, new Date('2026-11-26T12:00:00Z'))).toBe('2026-11-27')
  })
})

describe.skipIf(!url)('night audit', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraCityLedger
  const D = DAY
  const state = (who: Person, propertyId = k.vi.id) =>
    rpc<NightAuditState>(t, who.cookie, 'nightAudit/state', { propertyId })
  const start = (who: Person, businessDate: string, key = newId()) =>
    rpc<NightAuditRun>(t, who.cookie, 'nightAudit/start', {
      idempotencyKey: key,
      propertyId: k.vi.id,
      businessDate,
    })
  const chargesOf = async (stayId: string) =>
    t.db
      .select({ date: stayNights.date, folioId: folioPostings.folioId })
      .from(roomNightCharges)
      .innerJoin(stayNights, eq(stayNights.id, roomNightCharges.stayNightId))
      .innerJoin(folioPostings, eq(folioPostings.id, roomNightCharges.postingId))
      .where(and(eq(roomNightCharges.stayId, stayId), isNull(roomNightCharges.reversalPostingId)))
  const businessDateOf = async () =>
    (await t.db.select().from(properties).where(eq(properties.id, k.vi.id)))[0]?.businessDate

  let due: Awaited<ReturnType<typeof inHouse>>
  let guest: Awaited<ReturnType<typeof inHouse>>
  let company: Awaited<ReturnType<typeof inHouse>>
  let arrival: Awaited<ReturnType<typeof bookStay>>
  let shift: ShiftView

  beforeAll(async () => {
    k = await koraCityLedger(t)
    // A guest due out on D still in house (checked in on D − 1), one staying D–D+2, one billed to
    // Acme with room nights to Folio B, an arrival for D not checked in, Chiamaka's shift open.
    await setHotel(t, k.vi.id, { businessDate: addDays(D, -1) })
    due = await inHouse(t, k, addDays(D, -1), 0, 1)
    await setHotel(t, k.vi.id, { businessDate: D })
    guest = await inHouse(t, k, D, 1, 2)
    company = await inHouse(t, k, D, 2, 2)
    const acme = await addAccount(t, k.orgId)
    await billTo(t, company.stay.id, acme.id)
    arrival = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 1),
    })
    shift = await openShift(t, k, k.frontDesk)
    // Stayover rooms made up during the day: the roll turns them dirty for the morning (⚑ 4).
    for (const room of [guest.room, company.room]) {
      await setStatus(t, k.frontDesk.cookie, k.vi.id, room.id, 'clean')
    }
  }, 120_000)

  it('lists the checks: the departure and the shift block, the arrival waits for step 2', async () => {
    const read = await state(k.gm)
    expect(read.status).toBe(200)
    const kinds = Object.fromEntries(read.data.checks.map((c) => [c.kind, c.tone]))
    expect(kinds).toMatchObject({ departures: 'block', shifts: 'block', arrivals: 'note' })
    expect(kinds.taxes_in_force).toBe('done')
    expect(read.data.departures.map((d) => d.stayId)).toEqual([due.stay.id])
    expect(read.data.arrivals.map((a) => a.stayId)).toEqual([arrival.stay.id])
    // The night of D − 1 is caught up with the nights of D.
    expect(read.data.preview.nights).toBe(3)
    expect(dec(read.data.preview.toCompany).greaterThan(0)).toBe(true)
    expect(read.data.preview.companies).toHaveLength(1)
    // Chiamaka's own shift doesn't block her own audit.
    const hers = await state(k.frontDesk)
    expect(hers.data.checks.find((c) => c.kind === 'own_shift')?.tone).toBe('done')
    expect(hers.data.checks.some((c) => c.kind === 'shifts')).toBe(false)
  })

  it('refuses a Run while checks block, saving nothing', async () => {
    const refused = await start(k.gm, D)
    expect(refused.status).toBe(409)
    expect(refused.data.data?.code).toBe('NIGHT_AUDIT_BLOCKED')
    expect(
      await t.db.select().from(nightAuditRuns).where(eq(nightAuditRuns.propertyId, k.vi.id)),
    ).toEqual([])
  })

  it('refuses before 23:00 unless the date is behind', async () => {
    const before = startNightAudit(
      { db: t.db },
      await starterAccess(t.db, {
        organizationId: k.orgId,
        propertyId: k.vi.id,
        startedByUserId: k.gm.userId,
        startedByName: 'Tunde Bello',
        startedByMemberId: k.gm.memberId,
        deviceId: null,
      } as never),
      { idempotencyKey: newId(), propertyId: k.vi.id, businessDate: D },
      { now: new Date(`${D}T12:00:00Z`), anyTime: false },
    )
    await expect(before).rejects.toMatchObject({ data: { code: 'NIGHT_AUDIT_NOT_OPEN' } })
  })

  it('needs a reason, and the permission, to close someone else’s shift', async () => {
    const body = countOf(shift, thousands(20), { foreign: [{ currency: 'USD', amount: '0' }] })
    const noReason = await submit(t, k.gm, body)
    expect(noReason.data.data?.code).toBe('CLOSE_OTHER_REASON_REQUIRED')
    const cashier = await submit(t, k.cashier, { ...body, closeOtherReason: 'Went home' } as never)
    expect(cashier.status).toBe(403)
    // Front desk can't either (owner, 30 Nov 2026: GM and finance only).
    const colleague = await person(t, k.orgId, 'Ibrahim Musa', 'front_desk')
    await limitTo(t, k.owner, colleague, [k.vi.id])
    const desk = await submit(t, colleague, {
      ...body,
      closeOtherReason: 'Went home without closing',
    } as never)
    expect(desk.data.data?.code).toBe('NOT_YOUR_SHIFT')
    const own = await submit(t, k.frontDesk, {
      ...body,
      closeOtherReason: 'Went home without closing',
    } as never)
    expect(own.data.data?.code).toBe('OWN_SHIFT')
    const counted = await submit(t, k.gm, {
      ...body,
      closeOtherReason: 'Went home without closing',
    } as never)
    expect(counted.data).toMatchObject({ status: 'counted' })
    const closed = await rpc<ShiftView>(t, k.gm.cookie, 'cash/close', {
      idempotencyKey: newId(),
      shiftId: shift.id,
      version: counted.data.version,
      floatKept: '20000',
    })
    expect(closed.status).toBe(200)
    expect(closed.data).toMatchObject({
      status: 'closed',
      member: { memberId: k.frontDesk.memberId },
      closedBy: { name: 'Tunde Bello', reason: 'Went home without closing' },
    })
    const [event] = await t.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.entityId, shift.id), eq(auditEvents.action, 'cashier_shift.closed')),
      )
    expect(event?.after).toMatchObject({
      exception: 'shift_closed_for_other',
      closedFor: { memberId: k.frontDesk.memberId },
      closeOtherReason: 'Went home without closing',
    })
    expect(FLOAT['1000']).toBe(20)
  })

  it('refuses desk changes on the date while a run posts, but takes payments', async () => {
    const [run] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate: D,
        startedByMemberId: k.gm.memberId,
        startedByUserId: k.gm.userId,
        startedByName: 'Tunde Bello',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning()
    try {
      const checkedIn = await checkIn(
        t,
        k.gm.cookie,
        arrival.stay,
        (k.dlk[3] as { id: string }).id,
        {
          businessDate: D,
        },
      )
      expect(checkedIn.data.data?.code).toBe('NIGHT_AUDIT_CLOSING')
      const later = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: addDays(D, 3),
        departure: addDays(D, 4),
      })
      expect(later.id).toBeTruthy()
      await openShift(t, k, k.gm, k.desk2.id)
      const paid = await take(t, k.gm, guest.stay.id, [{ method: 'cash', amount: '1000' }], {
        businessDate: D,
      })
      expect(paid.status).toBe(200)
    } finally {
      // A test-only run: removed under the guard's own trigger exception.
      await t.db.execute(sql`alter table night_audit_runs disable trigger night_audit_runs_guard`)
      await t.db.delete(nightAuditRuns).where(eq(nightAuditRuns.id, run?.id ?? ''))
      await t.db.execute(sql`alter table night_audit_runs enable trigger night_audit_runs_guard`)
    }
  })

  it('runs the audit once the departure leaves and the arrival is decided', async () => {
    // The departure pays and checks out (its D − 1 night posts at check-out, as before).
    const prep = await rpc<{ folios: { balance: string }[] }>(t, k.gm.cookie, 'checkOut/prepare', {
      stayId: due.stay.id,
    })
    const owed = prep.data.folios[0]?.balance ?? '0'
    await take(t, k.gm, due.stay.id, [{ method: 'cash', amount: owed }], { businessDate: D })
    const out = await checkOutWith(t, k.gm, due.stay.id)
    expect(out.out.data).toMatchObject({ stayId: due.stay.id })
    // The arrival: Mark no-show from the audit.
    const read = await state(k.gm)
    const a = read.data.arrivals[0]
    const marked = await rpc<{ results: { marked: boolean; message: string | null }[] }>(
      t,
      k.gm.cookie,
      'nightAudit/markNoShows',
      {
        idempotencyKey: newId(),
        propertyId: k.vi.id,
        reservations: [{ reservationId: a?.reservationId, version: a?.version }],
      },
    )
    expect(marked.data.results).toEqual([expect.objectContaining({ marked: true })])
    // Finance can open night audit but not mark no-shows.
    const finance = await rpc(t, k.finance.cookie, 'nightAudit/markNoShows', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      reservations: [{ reservationId: a?.reservationId, version: a?.version }],
    })
    expect(finance.status).toBe(403)

    const key = newId()
    const run = await start(k.gm, D, key)
    expect(run.data).toMatchObject({ status: 'completed' })
    expect(run.data).toMatchObject({ status: 'completed', staysDone: 2, nightsPosted: 2 })
    expect(await businessDateOf()).toBe(addDays(D, 1))
    // A resend of the same Run answers with the same run.
    const again = await start(k.gm, D, key)
    expect(again.data.id).toBe(run.data.id)
  })

  it('turns rooms occupied tonight dirty at the roll, one audited change per room', async () => {
    const statusOf = async (roomId: string) =>
      (await t.db.select().from(rooms).where(eq(rooms.id, roomId)))[0]?.housekeepingStatus
    for (const stayover of [guest, company]) {
      expect(await statusOf(stayover.room.id)).toBe('dirty')
      const events = (await auditFor(t, k.orgId, 'room.status_changed', stayover.room.id)).filter(
        (event) => (event.after as { source?: string }).source === 'stayover',
      )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ propertyId: k.vi.id, businessDate: D })
      expect(events[0]?.before).toMatchObject({ housekeepingStatus: 'clean' })
      expect(events[0]?.after).toMatchObject({
        housekeepingStatus: 'dirty',
        via: 'night_audit_job',
      })
    }
    const [completed] = await auditFor(t, k.orgId, 'night_audit.completed')
    const after = completed?.after as { stayoversDirty?: string[] } | undefined
    expect([...(after?.stayoversDirty ?? [])].sort()).toEqual(
      [guest.room.number, company.room.number].sort(),
    )
  })

  it('posts exactly one charge per night, to the routed folio, and never ahead', async () => {
    const guestNights = await chargesOf(guest.stay.id)
    expect(guestNights.map((n) => n.date)).toEqual([D])
    const [folioA] = await t.db
      .select()
      .from(folios)
      .where(and(eq(folios.stayId, guest.stay.id), eq(folios.letter, 'A')))
    expect(guestNights[0]?.folioId).toBe(folioA?.id)
    const companyNights = await chargesOf(company.stay.id)
    const [folioB] = await t.db
      .select()
      .from(folios)
      .where(and(eq(folios.stayId, company.stay.id), eq(folios.letter, 'B')))
    expect(folioB?.corporateAccountId).toBeTruthy()
    expect(companyNights).toEqual([{ date: D, folioId: folioB?.id }])
    // A posting pass run again (a retry, a second worker) posts nothing more.
    const [row] = await t.db
      .select()
      .from(nightAuditRuns)
      .where(eq(nightAuditRuns.propertyId, k.vi.id))
    if (!row) throw new Error('no run')
    await postPass(t.db, await starterAccess(t.db, row), { ...row, businessDate: D })
    expect(await chargesOf(guest.stay.id)).toHaveLength(1)
  })

  it('freezes a balanced day close that can’t be changed', async () => {
    const [close] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    if (!close) throw new Error('no close')
    const got = await rpc<DayClose>(t, k.gm.cookie, 'nightAudit/closes/get', { id: close.id })
    expect(got.data.figures.balanced).toBe(true)
    expect(got.data.figures.rooms.occupied).toBe(2)
    expect(got.data.figures.noShows.count).toBe(1)
    expect(got.data.figures.shifts[0]).toMatchObject({ closedByName: 'Tunde Bello' })
    expect(JSON.stringify(got.data.figures)).not.toContain(guest.detail.guest.lastName)
    await expect(
      t.db.update(dayCloses).set({ closedByName: 'x' }).where(eq(dayCloses.id, close.id)),
    ).rejects.toThrow()
    await expect(t.db.delete(dayCloses).where(eq(dayCloses.id, close.id))).rejects.toThrow()
    const list = await rpc<{ total: number }>(t, k.gm.cookie, 'nightAudit/closes/list', {
      propertyId: k.vi.id,
    })
    expect(list.data.total).toBe(1)
    const printed = await rpc<{ printedBy: string }>(t, k.gm.cookie, 'nightAudit/closes/print', {
      id: close.id,
    })
    expect(printed.data.printedBy).toBe('Tunde Bello')
  })

  it('says a closed date was closed, and the next date opens', async () => {
    const twice = await start(k.owner, D)
    expect(twice.data.data?.code).toBe('NIGHT_AUDIT_ALREADY_CLOSED')
    const read = await state(k.gm)
    expect(read.data.hotel.businessDate).toBe(addDays(D, 1))
    expect(read.data.lastClose?.businessDate).toBe(D)
    expect(read.data.run?.status).toBe('completed')
  })

  it('keeps other groups and other hotels out', async () => {
    const [close] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    const outsider = await rpc(t, k.other.cookie, 'nightAudit/closes/get', { id: close?.id })
    expect(outsider.status).toBe(404)
    const theirHotel = await rpc(t, k.other.cookie, 'nightAudit/state', { propertyId: k.vi.id })
    expect(theirHotel.status).toBe(404)
    const ikeja = await rpc(t, k.gm.cookie, 'nightAudit/state', { propertyId: k.ikeja.id })
    expect(ikeja.status).toBe(404)
    const revenue = await rpc(t, k.sade.cookie, 'nightAudit/state', { propertyId: k.vi.id })
    expect(revenue.status).toBe(403)
  })

  it('two posting passes at once charge each night once (a second worker, a retry)', async () => {
    const D1 = addDays(D, 1)
    const late = await inHouse(t, k, D1, 4, 2)
    const [row] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate: D1,
        startedByMemberId: k.gm.memberId,
        startedByUserId: k.gm.userId,
        startedByName: 'Tunde Bello',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning()
    if (!row) throw new Error('no run')
    const pass = row
    await Promise.all([
      postPass(t.db, await starterAccess(t.db, row), pass),
      postPass(t.db, await starterAccess(t.db, row), pass),
      postPass(t.db, await starterAccess(t.db, row), pass),
    ])
    expect((await chargesOf(late.stay.id)).map((n) => n.date)).toEqual([D1])
    // Never ahead: the second night (D + 2) waits for its own audit.
    expect(await chargesOf(guest.stay.id)).toHaveLength(2)
  })
})
