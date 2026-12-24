// Night audit's risky paths (spec: "Tests"): a run stopped after posting and resumed, a check-out
// racing the audit, two Starts at once, a replayed Start, a member limited to another hotel, the
// day's figures not reconciling, and the run's audit events. Kora Victoria Island, live since 16
// Nov 2026, with no other check blocking (no open shift; every guest stays past the date).
import { addDays, type NightAuditRun, newId } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkOutWith, type KoraCityLedger, koraCityLedger } from '../city-ledger/testing.ts'
import { folioPostings, roomNightCharges } from '../db/schema/folios.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'
import { setHotel } from '../finance/testing.ts'
import { charge, inHouse } from '../folios/testing.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { markInterrupted, runNightAudit } from './job.ts'
import { startNightAudit } from './start.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('night audit runs', () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let ikejaOnly: Person
  let D = DAY
  const start = (who: Person, businessDate: string, key = newId(), propertyId = k.vi.id) =>
    rpc<NightAuditRun>(t, who.cookie, 'nightAudit/start', {
      idempotencyKey: key,
      propertyId,
      businessDate,
    })
  const runOf = async (date: string) =>
    (
      await t.db
        .select()
        .from(nightAuditRuns)
        .where(and(eq(nightAuditRuns.propertyId, k.vi.id), eq(nightAuditRuns.businessDate, date)))
    )[0]
  const businessDate = async () =>
    (await t.db.select().from(properties).where(eq(properties.id, k.vi.id)))[0]?.businessDate
  const charges = async (stayId: string) =>
    t.db
      .select({ id: roomNightCharges.id })
      .from(roomNightCharges)
      .where(and(eq(roomNightCharges.stayId, stayId), isNull(roomNightCharges.reversalPostingId)))
  const actions = async (runId: string) =>
    (
      await t.db
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.entityId, runId))
    ).map((e) => e.action)

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await setHotel(t, k.vi.id, { businessDate: D })
    ikejaOnly = await person(t, k.orgId, 'Bola Ojo', 'front_desk')
    await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
  }, 120_000)

  it('refuses a member limited to another hotel on Start, Resume and no-shows, and never replays another hotel’s run', async () => {
    await inHouse(t, k, D, 0, 3)
    const key = newId()
    const queued: string[] = []
    const queue: JobQueue = { send: async (_name, data) => void queued.push(String(data)) }
    // A run left posting (its job queued, not worked yet).
    const run = await startNightAudit({ db: t.db, queue, anyTime: true }, await accessOf(k.gm), {
      idempotencyKey: key,
      propertyId: k.vi.id,
      businessDate: D,
    })
    expect(run.status).toBe('posting')
    expect((await start(ikejaOnly, D)).status).toBe(404)
    const replay = await start(ikejaOnly, D, key, k.ikeja.id)
    expect(replay.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    const resume = await rpc(t, ikejaOnly.cookie, 'nightAudit/resume', {
      runId: run.id,
      version: run.version,
    })
    expect(resume.status).toBe(404)
    const noShows = await rpc(t, ikejaOnly.cookie, 'nightAudit/markNoShows', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      reservations: [{ reservationId: newId(), version: 1 }],
    })
    expect(noShows.status).toBe(404)
    // The same key from the GM again: the same run, not "already running".
    const again = await start(k.gm, D, key)
    expect(again.data.id).toBe(run.id)

    // The worker dies after posting, before the roll: the run is stopped.
    const row = await runOf(D)
    if (!row) throw new Error('no run')
    await markInterrupted(t.db, row, 'JOB_FAILED')
    // A stopped run doesn't hold the desk; a new Start is told to resume it.
    const walkIn = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: D,
      departure: addDays(D, 2),
    })
    const checked = await checkIn(t, k.gm.cookie, walkIn.stay, (k.dlk[1] as { id: string }).id, {
      businessDate: D,
    })
    expect(checked.status).toBe(200)
    expect((await start(k.owner, D)).data.data?.code).toBe('NIGHT_AUDIT_STOPPED')
    // Resume on an older version is refused; on the current one it re-scans and closes the day.
    const stale = await rpc(t, k.gm.cookie, 'nightAudit/resume', {
      runId: run.id,
      version: run.version,
    })
    expect(stale.data.data?.code).toBe('NIGHT_AUDIT_CHANGED')
    const stopped = await runOf(D)
    const resumed = await rpc<NightAuditRun>(t, k.owner.cookie, 'nightAudit/resume', {
      runId: run.id,
      version: stopped?.version,
    })
    expect(resumed.data).toMatchObject({ status: 'completed' })
    expect(await businessDate()).toBe(addDays(D, 1))
    // The walk-in checked in while it was stopped is charged once, like everyone.
    expect(await charges(walkIn.stay.id)).toHaveLength(1)
    expect(await actions(run.id)).toEqual(
      expect.arrayContaining([
        'night_audit.started',
        'night_audit.interrupted',
        'night_audit.resumed',
        'night_audit.completed',
      ]),
    )
    // Stage 2 brick 6: the GM and owner are told it stopped, then that it finished; the front
    // desk isn't, and a GM's alert never reaches another member.
    const alerts = async (who: Person) =>
      (
        await rpc<{ items: { subject: { kind: string; businessDate: string } }[] }>(
          t,
          who.cookie,
          'notifications/list',
          { propertyId: k.vi.id },
        )
      ).data.items
        .filter((n) => n.subject.businessDate === D)
        .map((n) => n.subject.kind)
    for (const who of [k.gm, k.owner]) {
      expect(await alerts(who)).toEqual(['night_audit_finished', 'night_audit_stopped'])
    }
    expect(await alerts(k.frontDesk)).toEqual([])
    // Resumed and finished: the stopped alert no longer needs action.
    const open = await rpc<{ total: number }>(t, k.gm.cookie, 'notifications/list', {
      propertyId: k.vi.id,
      needsAction: true,
    })
    expect(open.data.total).toBe(0)
    D = addDays(D, 1)
  })

  it('charges a night once when a check-out races the audit', async () => {
    // Guests due out tomorrow, checked out by the desk while the audit for today runs.
    const leaving = await Promise.all([inHouse(t, k, D, 2, 1), inHouse(t, k, D, 3, 1)])
    await setHotel(t, k.vi.id, { businessDate: D })
    const row = await insertRun(D)
    const [audit] = await Promise.all([
      runNightAudit({ db: t.db }, row.id).then(
        () => 'ran',
        () => 'failed',
      ),
      ...leaving.map((g) => checkOutWith(t, k.owner, g.stay.id).catch(() => null)),
    ])
    expect(audit).toBe('ran')
    for (const g of leaving) expect((await charges(g.stay.id)).length).toBeLessThanOrEqual(1)
    D = addDays(D, 1)
  })

  it('makes one run when two people press Run at once', async () => {
    await setHotel(t, k.vi.id, { businessDate: D })
    await clearDepartures()
    const [a, b] = await Promise.all([start(k.gm, D), start(k.owner, D)])
    const ok = [a, b].filter((r) => r.status === 200)
    expect(ok).toHaveLength(1)
    const other = [a, b].find((r) => r.status !== 200)
    expect([
      'NIGHT_AUDIT_RUNNING',
      'NIGHT_AUDIT_ALREADY_CLOSED',
      'NIGHT_AUDIT_WRONG_DATE',
    ]).toContain(other?.data.data?.code)
    const runs = await t.db
      .select()
      .from(nightAuditRuns)
      .where(and(eq(nightAuditRuns.propertyId, k.vi.id), eq(nightAuditRuns.businessDate, D)))
    expect(runs).toHaveLength(1)
    D = addDays(D, 1)
  })

  it('stops without moving the date when the day’s figures don’t reconcile', async () => {
    await setHotel(t, k.vi.id, { businessDate: D })
    await clearDepartures()
    const guest = await inHouse(t, k, D, 5, 3)
    const posted = await charge(t, k.gm, guest.stay.id)
    expect(posted.status).toBe(200)
    // A defect: a posting dated into a day already closed (D − 1).
    await t.db.execute(sql`insert into folio_postings
      select (jsonb_populate_record(null::folio_postings, to_jsonb(p)
        || jsonb_build_object('id', uuidv7(), 'business_date', ${addDays(D, -1)}::text))).*
      from folio_postings p where p.id = ${posted.data.id}::uuid`)
    const run = await start(k.gm, D)
    expect(run.data).toMatchObject({ status: 'interrupted', errorCode: 'DAY_CLOSE_NOT_BALANCED' })
    expect(await businessDate()).toBe(D)
    const told = await rpc<{
      items: { subject: { kind: string; reason?: string; businessDate: string } }[]
    }>(t, k.gm.cookie, 'notifications/list', { propertyId: k.vi.id, needsAction: true })
    expect(told.data.items[0]?.subject).toEqual({
      kind: 'night_audit_stopped',
      businessDate: D,
      reason: 'not_balanced',
    })
    // The owner's email is about this hotel, so it comes from its name and own address.
    const mail = t.email.lastTo(k.owner.email)
    expect(mail?.subject).toContain('at Kora Victoria Island stopped')
    expect(mail).toMatchObject({
      fromName: 'Kora Victoria Island',
      fromLocalPart: expect.stringMatching(/^kora-victoria-island(-\d+)?$/),
    })
    const [defect] = await t.db
      .select({ id: folioPostings.id })
      .from(folioPostings)
      .where(eq(folioPostings.businessDate, addDays(D, -1)))
    expect(defect).toBeTruthy()
  })

  // Guests due out leave (outside the desk flow: these tests are about the audit, not check-out).
  async function clearDepartures() {
    await t.db.execute(sql`update stays set status = 'checked_out', checked_out_at = now(),
      checked_out_by_name = 'Test', checked_out_business_date = ${D}::date
      where property_id = ${k.vi.id}::uuid and status = 'checked_in' and departure <= ${D}::date`)
  }

  async function insertRun(date: string) {
    const [row] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate: date,
        startedByMemberId: k.gm.memberId,
        startedByUserId: k.gm.userId,
        startedByName: 'Tunde Bello',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning()
    if (!row) throw new Error('no run')
    return row
  }

  async function accessOf(who: Person) {
    const { loadAccess } = await import('../tenancy/access.ts')
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: who.userId, name: who === k.gm ? 'Tunde Bello' : 'Someone' } as never,
      { allFeatures: true, deviceId: null },
    )
    if (!access) throw new Error('no access')
    return access
  }
})
