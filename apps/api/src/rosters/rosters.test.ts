// Stage 5 brick 14 (docs/specs/stage-5-rosters.md, "Tests"): the switch inside HR & payroll; shift
// times and grace; a roster drafted, published and changed after publishing (audited cell by cell),
// with its version, copy last week, another hotel and another group; clock-in PINs set by HR; the
// clock-in screen on a registered device (not a kitchen display), the PIN's lockout, a punch with
// the device's PIN proof, a resend, a reused key and a device clock ahead of Vento's; attendance
// (late, not rostered, absent) and a correction by the GM (never their own, never a head of
// department) as attendance_corrected; days worked for brick 15.
import { createHmac, scryptSync } from 'node:crypto'
import {
  type Attendance,
  addDays,
  type ClockPinStatus,
  type ClockScreen,
  calendarDateIn,
  clockBinding,
  type EmployeeDetail,
  instantAt,
  newId,
  type RosterSettings,
  type RosterView,
  weekStartOf,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import { clockEvents } from '../db/schema/rosters.ts'
import { devices } from '../db/schema/tenancy.ts'
import { hashSecret } from '../devices/service.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFinance, koraFinance } from '../finance/testing.ts'
import type { Coded } from '../payables/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { daysWorked } from './work-days.ts'

const url = process.env.TEST_DATABASE_URL
const TZ = 'Africa/Lagos'

type Ready = Extract<ClockScreen, { status: 'ready' }>

describe.skipIf(!url)('rosters and attendance', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraFinance
  let hr: Person
  let fnb: Person
  let device = ''
  let kds = ''
  const staff: Record<string, EmployeeDetail> = {}
  const today = calendarDateIn(TZ)
  const yesterday = addDays(today, -1)
  const week = weekStartOf(yesterday)

  async function addEmployee(
    name: string,
    department: string,
    memberId: string | null = null,
    propertyId = k.vi.id,
  ) {
    const made = await t.rpc<EmployeeDetail & Coded>(hr.cookie, 'employees/create', {
      staffNumber: `RT-${String(Object.keys(staff).length + 1).padStart(4, '0')}`,
      fullName: name,
      phone: '0803 555 0142',
      entityId: k.hospitality.id,
      propertyIds: [propertyId],
      department,
      jobTitle: 'Staff',
      startDate: '2025-01-06',
      engagement: 'casual',
      dailyRate: '8000',
      components: [],
      memberId,
      idempotencyKey: newId(),
    })
    if (made.status !== 200) throw new Error(`employee: ${made.data.message}`)
    staff[name] = made.data
    return made.data
  }
  const id = (name: string) => staff[name]?.id ?? ''

  async function register(kind: string) {
    const response = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: { json: { name: `${kind}-${newId().slice(-4)}`, kind, propertyId: k.vi.id } },
    })
    if (response.status !== 200) throw new Error(`register ${response.status}`)
    return (
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith('vento_device='))
        ?.split(';')[0] ?? ''
    )
  }

  const screen = async (cookie = device) => (await t.rpc<ClockScreen>(cookie, 'clock/screen')).data
  // Online the PIN travels; offline, the device's proof of it for this clock time.
  async function punch(
    name: string,
    pin: string,
    kind: 'in' | 'out',
    at: Date,
    options: { key?: string; offline?: boolean; cookie?: string } = {},
  ) {
    const input = {
      employeeId: id(name),
      kind,
      occurredAt: at.toISOString(),
      idempotencyKey: options.key ?? newId(),
      offline: Boolean(options.offline),
    }
    let extra: { pin: string } | { proof: string } = { pin }
    if (options.offline) {
      const shown = (await screen()) as Ready
      const who = shown.people.find((p) => p.id === id(name))
      if (!who) throw new Error(`${name} not on the clock screen`)
      const keyBytes = scryptSync(pin.normalize('NFKC'), who.offlineSalt, 32, {
        N: 16384,
        r: 16,
        p: 1,
        maxmem: 256 * 16384 * 16,
      })
      extra = { proof: createHmac('sha256', keyBytes).update(clockBinding(input)).digest('hex') }
    }
    return t.rpc<{ at: string; timeReplaced: boolean } & Coded>(
      options.cookie ?? device,
      'clock/punch',
      { ...input, ...extra },
    )
  }
  const deviceId = async (cookie: string) => {
    const [row] = await t.db
      .select({ id: devices.id })
      .from(devices)
      .where(eq(devices.tokenHash, hashSecret(decodeURIComponent(cookie.split('=')[1] ?? ''))))
    return row?.id ?? ''
  }
  // Yesterday's clock times, as a device sent them then (the API refuses times over 24 hours old).
  async function clockedYesterday(
    name: string,
    kind: 'in' | 'out',
    time: string,
    sent: { offline?: boolean; afterMinutes?: number } = {},
  ) {
    const at = instantAt(yesterday, time, TZ)
    await t.db.insert(clockEvents).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      employeeId: id(name),
      kind,
      at,
      deviceAt: at,
      deviceId: await deviceId(device),
      idempotencyKey: newId(),
      offline: Boolean(sent.offline),
      createdAt: new Date(at.getTime() + (sent.afterMinutes ?? 0) * 60_000),
    })
  }
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)

  beforeAll(async () => {
    k = await koraFinance(t)
    await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'on', reason: 'HR tests' })
    for (const feature of ['hr_payroll', 'rosters_attendance']) {
      await switchFeature(t.db, k.otherOrgId, { feature, to: 'on', reason: 'HR tests' })
    }
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
      memberId: hr.memberId,
      allProperties: true,
    })
    fnb = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    await limitTo(t, k.owner, fnb, [k.vi.id])
    await addEmployee('Grace Akpan', 'rooms')
    await addEmployee('Chioma Obi', 'rooms')
    await addEmployee('Peter Eko', 'rooms')
    await addEmployee('Tunde Bello', 'admin', k.gm.memberId)
    await addEmployee('Emeka Nwosu', 'food')
    await addEmployee('Ngozi Ikeja', 'rooms', null, k.ikeja.id)
    device = await register('housekeeping')
    // A kitchen display needs stations to register; one is made from a POS tablet here.
    kds = await register('pos')
    await t.db
      .update(devices)
      .set({ kind: 'kitchen_display' })
      .where(eq(devices.id, await deviceId(kds)))
  })

  it('stays off until Rosters & attendance is on, inside HR & payroll', async () => {
    const off = await t.rpc<Coded>(hr.cookie, 'rosters/settings', { propertyId: k.vi.id })
    expect(off.status).toBe(403)
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    expect(await screen()).toEqual({ status: 'off' })
    await switchFeature(t.db, k.orgId, {
      feature: 'rosters_attendance',
      to: 'on',
      reason: 'Roster tests',
    })
    expect((await t.rpc(hr.cookie, 'rosters/settings', { propertyId: k.vi.id })).status).toBe(200)
  })

  it('keeps shift times and grace per hotel, set by HR or the GM', async () => {
    const shown = await t.rpc<RosterSettings>(fnb.cookie, 'rosters/settings', {
      propertyId: k.vi.id,
    })
    expect(shown.data.shifts.morning).toEqual({ start: '07:00', end: '15:00' })
    expect(shown.data.graceMinutes).toBe(15)
    expect(shown.data.canEdit).toBe(false)
    const refused = await t.rpc<Coded>(fnb.cookie, 'rosters/saveSettings', {
      propertyId: k.vi.id,
      shifts: shown.data.shifts,
      graceMinutes: 10,
    })
    expect(refused.status).toBe(403)
    const saved = await t.rpc<RosterSettings>(k.gm.cookie, 'rosters/saveSettings', {
      propertyId: k.vi.id,
      shifts: shown.data.shifts,
      graceMinutes: 15,
    })
    expect(saved.status).toBe(200)
    // Nothing changed: no event.
    expect(await auditFor(t, k.orgId, 'roster.shift_times_changed', k.vi.id)).toHaveLength(0)
  })

  describe('rosters', () => {
    let roster: RosterView
    const input = () => ({ propertyId: k.vi.id, department: 'rooms', weekStart: week })

    it('drafts and publishes a department week, audited after publishing', async () => {
      const empty = await t.rpc<RosterView>(hr.cookie, 'rosters/get', input())
      expect(empty.data.roster).toBeNull()
      expect(empty.data.employees.map((e) => e.fullName)).toEqual([
        'Chioma Obi',
        'Grace Akpan',
        'Peter Eko',
      ])
      const cells = [
        { employeeId: id('Grace Akpan'), date: yesterday, shift: 'morning' },
        { employeeId: id('Chioma Obi'), date: yesterday, shift: 'morning' },
        { employeeId: id('Peter Eko'), date: yesterday, shift: 'morning' },
      ]
      const saved = await t.rpc<RosterView>(fnb.cookie, 'rosters/save', {
        ...input(),
        version: null,
        cells,
      })
      expect(saved.status).toBe(200)
      expect(saved.data.roster?.status).toBe('draft')
      // Somebody from another department can't be on it.
      const wrong = await t.rpc<Coded>(fnb.cookie, 'rosters/save', {
        ...input(),
        version: saved.data.roster?.version,
        cells: [{ employeeId: id('Emeka Nwosu'), date: yesterday, shift: 'morning' }],
      })
      expect(wrong.data.data?.code).toBe('ROSTER_EMPLOYEE')
      // A stale version is refused.
      const stale = await t.rpc<Coded>(hr.cookie, 'rosters/save', {
        ...input(),
        version: null,
        cells,
      })
      expect(stale.data.data?.code).toBe('ROSTER_CHANGED')
      const published = await t.rpc<RosterView>(hr.cookie, 'rosters/publish', {
        rosterId: saved.data.roster?.id,
        version: saved.data.roster?.version,
      })
      expect(published.data.roster?.status).toBe('published')
      expect(published.data.roster?.publishedByName).toBe('Yetunde Ogunleye')
      roster = published.data
      // A change after publishing names who and what.
      const changed = await t.rpc<RosterView>(hr.cookie, 'rosters/save', {
        ...input(),
        version: roster.roster?.version,
        cells: [
          ...cells,
          {
            employeeId: id('Grace Akpan'),
            date: yesterday === week ? addDays(week, 1) : week,
            shift: 'afternoon',
          },
        ],
      })
      expect(changed.data.roster?.changesAfterPublish).toBe(1)
      const [event] = await auditFor(t, k.orgId, 'roster.changed_after_publish', roster.roster?.id)
      expect(JSON.stringify(event?.after)).toContain('Grace Akpan')
      roster = changed.data
    })

    it('copies last week into an empty week only', async () => {
      const next = { ...input(), weekStart: addDays(week, 7) }
      const copied = await t.rpc<RosterView>(fnb.cookie, 'rosters/copyLastWeek', next)
      expect(copied.status).toBe(200)
      expect(copied.data.cells.length).toBe(roster.cells.length)
      expect(copied.data.roster?.status).toBe('draft')
      const again = await t.rpc<Coded>(fnb.cookie, 'rosters/copyLastWeek', next)
      expect(again.data.data?.code).toBe('ROSTER_NOT_EMPTY')
    })

    it('keeps other hotels and other groups out', async () => {
      const viOnly = await person(t, k.orgId, 'Ada Ikeja', 'general_manager')
      await limitTo(t, k.owner, viOnly, [k.ikeja.id])
      const read = await t.rpc<Coded>(viOnly.cookie, 'rosters/get', input())
      expect(read.status).toBe(404)
      const publish = await t.rpc<Coded>(viOnly.cookie, 'rosters/publish', {
        rosterId: roster.roster?.id,
        version: roster.roster?.version,
      })
      expect(publish.status).toBe(404)
      const other = await t.rpc<Coded>(k.other.cookie, 'rosters/publish', {
        rosterId: roster.roster?.id,
        version: roster.roster?.version,
      })
      expect(other.status).toBe(404)
      // A front desk member doesn't roster.
      const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'rosters/get', input())
      expect(desk.status).toBe(403)
    })
  })

  describe('clocking in', () => {
    it('lets HR set a clock-in PIN, refusing easy ones', async () => {
      const easy = await t.rpc<Coded>(hr.cookie, 'clockPins/set', {
        employeeId: id('Grace Akpan'),
        pin: '1234',
      })
      expect(easy.status).toBe(400)
      for (const [name, pin] of [
        ['Grace Akpan', '4826'],
        ['Chioma Obi', '7391'],
        ['Peter Eko', '6052'],
        ['Tunde Bello', '9173'],
        ['Ngozi Ikeja', '5308'],
      ] as const) {
        const set = await t.rpc<ClockPinStatus>(hr.cookie, 'clockPins/set', {
          employeeId: id(name),
          pin,
        })
        expect(set.data.set).toBe(true)
      }
      const [event] = await auditFor(t, k.orgId, 'employee.clock_pin_set', id('Grace Akpan'))
      expect(JSON.stringify(event)).not.toContain('4826')
      expect(
        (await t.rpc(fnb.cookie, 'clockPins/set', { employeeId: id('Grace Akpan'), pin: '4826' }))
          .status,
      ).toBe(403)
    })

    it('shows the hotel staff with a PIN on a registered device, never on a kitchen display', async () => {
      const shown = (await screen()) as Ready
      expect(shown.status).toBe('ready')
      expect(shown.people.map((p) => p.fullName)).toEqual([
        'Chioma Obi',
        'Grace Akpan',
        'Peter Eko',
        'Tunde Bello',
      ])
      expect(JSON.stringify(shown)).not.toContain('4826')
      expect((await screen(kds)).status).toBe('kitchen_display')
      expect((await screen('vento_device=nonsense')).status).toBe('unregistered')
    })

    it('counts wrong PINs like a sign-in PIN', async () => {
      for (let i = 4; i >= 1; i -= 1) {
        const wrong = await t.rpc<Coded & { data?: { triesLeft?: number } }>(
          device,
          'clock/checkPin',
          {
            employeeId: id('Peter Eko'),
            pin: '0000',
          },
        )
        expect(wrong.status).toBe(401)
        expect(wrong.data.data?.triesLeft).toBe(i)
      }
      const locked = await t.rpc<Coded>(device, 'clock/checkPin', {
        employeeId: id('Peter Eko'),
        pin: '0000',
      })
      expect(locked.data.data?.code).toBe('PIN_LOCKED')
      const right = await t.rpc<Coded>(device, 'clock/checkPin', {
        employeeId: id('Peter Eko'),
        pin: '6052',
      })
      expect(right.data.data?.code).toBe('PIN_LOCKED')
      expect(await auditFor(t, k.orgId, 'clock_pin.locked', id('Peter Eko'))).toHaveLength(1)
      const ok = await t.rpc<{ ok: boolean }>(device, 'clock/checkPin', {
        employeeId: id('Grace Akpan'),
        pin: '4826',
      })
      expect(ok.data.ok).toBe(true)
    })

    it('records an online punch once per key, checking the PIN under the lockout', async () => {
      const at = minutesAgo(30)
      const key = newId()
      const [first, again] = await Promise.all([
        punch('Tunde Bello', '9173', 'in', at, { key }),
        punch('Tunde Bello', '9173', 'in', at, { key }),
      ])
      expect(first.status).toBe(200)
      expect(again.data.at).toBe(first.data.at)
      expect(new Date(first.data.at).getTime()).toBe(at.getTime())
      const reused = await punch('Tunde Bello', '9173', 'out', at, { key })
      expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
      const [event] = await auditFor(t, k.orgId, 'attendance.clocked_in', id('Tunde Bello'))
      expect(event?.businessDate).toBeTruthy()
      // A wrong PIN online counts a try.
      const wrong = await punch('Chioma Obi', '1111', 'in', at)
      expect(wrong.status).toBe(401)
      expect(wrong.data.data?.code).toBe('WRONG_PIN')
      expect((wrong.data.data as { triesLeft?: number } | undefined)?.triesLeft).toBe(4)
    })

    it('accepts an offline proof only for an unlocked PIN, marked offline', async () => {
      const at = minutesAgo(20)
      const ok = await punch('Tunde Bello', '9173', 'out', at, { offline: true })
      expect(ok.status).toBe(200)
      const [row] = await t.db
        .select({ offline: clockEvents.offline })
        .from(clockEvents)
        .where(eq(clockEvents.deviceAt, at))
      expect(row?.offline).toBe(true)
      const wrongProof = await punch('Chioma Obi', '1111', 'in', at, { offline: true })
      expect(wrongProof.data.data?.code).toBe('WRONG_PIN')
      // Peter's PIN is locked (above): neither the PIN nor a proof made with it gets in.
      const online = await punch('Peter Eko', '6052', 'in', at)
      expect(online.data.data?.code).toBe('PIN_LOCKED')
      const offline = await punch('Peter Eko', '6052', 'in', at, { offline: true })
      expect(offline.data.data?.code).toBe('PIN_LOCKED')
    })

    it('replaces a time ahead of Vento and refuses one over 24 hours old', async () => {
      const ahead = await punch('Tunde Bello', '9173', 'in', new Date(Date.now() + 3 * 3_600_000))
      expect(ahead.data.timeReplaced).toBe(true)
      const old = await punch('Tunde Bello', '9173', 'in', minutesAgo(25 * 60), { offline: true })
      expect(old.data.data?.code).toBe('CLOCK_TIME_TOO_OLD')
    })

    it("refuses another hotel's or a guessed employee, a removed device and a switched-off group", async () => {
      const elsewhere = await punch('Ngozi Ikeja', '5308', 'in', minutesAgo(5))
      expect(elsewhere.data.data?.code).toBe('EMPLOYEE_NOT_FOUND')
      const guessed = await t.rpc<Coded>(device, 'clock/checkPin', {
        employeeId: newId(),
        pin: '5308',
      })
      expect(guessed.data.data?.code).toBe('EMPLOYEE_NOT_FOUND')
      // The screen shows this hotel's staff only, and nothing of another group's.
      const shown = JSON.stringify(await screen())
      expect(shown).not.toContain('Ngozi')
      expect(shown).not.toContain(k.otherOrgId)
      const removed = await register('housekeeping')
      await t.db
        .update(devices)
        .set({ revokedAt: new Date() })
        .where(eq(devices.id, await deviceId(removed)))
      const revoked = await punch('Grace Akpan', '4826', 'in', minutesAgo(5), { cookie: removed })
      expect(revoked.data.data?.code).toBe('NOT_A_CLOCK_DEVICE')
      await switchFeature(t.db, k.orgId, {
        feature: 'rosters_attendance',
        to: 'off',
        reason: 'Roster tests',
      })
      const off = await punch('Grace Akpan', '4826', 'in', minutesAgo(5))
      expect(off.data.data?.code).toBe('NOT_A_CLOCK_DEVICE')
      await switchFeature(t.db, k.orgId, {
        feature: 'rosters_attendance',
        to: 'on',
        reason: 'Roster tests',
      })
    })

    it('never updates or deletes a clock time', async () => {
      await expect(t.db.execute(sql`update clock_events set kind = 'out'`)).rejects.toThrow()
      await expect(t.db.execute(sql`delete from clock_events`)).rejects.toThrow()
    })
  })

  describe('attendance', () => {
    const day = (who: Person, show?: string) =>
      t.rpc<Attendance & Coded>(who.cookie, 'attendance/day', {
        propertyId: k.vi.id,
        date: yesterday,
        ...(show ? { show } : {}),
      })

    it('shows on time, late and absent against the published roster', async () => {
      await clockedYesterday('Grace Akpan', 'in', '06:54')
      await clockedYesterday('Chioma Obi', 'in', '07:22', { offline: true, afterMinutes: 40 })
      await clockedYesterday('Grace Akpan', 'out', '15:03')
      const shown = await day(fnb)
      const row = (name: string) => shown.data.items.find((r) => r.fullName === name)
      expect(row('Grace Akpan')).toMatchObject({
        status: 'on_time',
        clockIn: '06:54',
        clockOut: '15:03',
      })
      expect(row('Chioma Obi')).toMatchObject({
        status: 'late',
        lateMinutes: 22,
        clockOut: null,
        offline: true,
        syncedLate: true,
      })
      expect(row('Grace Akpan')).toMatchObject({ offline: false, syncedLate: false })
      expect(row('Peter Eko')?.status).toBe('absent')
      expect(shown.data.summary).toMatchObject({ rostered: 3, late: 1, absent: 1 })
      expect((await day(fnb, 'late')).data.items.map((r) => r.fullName)).toEqual(['Chioma Obi'])
      expect(row('Chioma Obi')?.canCorrect).toBe(false)
    })

    it('lets the GM correct someone else with a reason, as attendance_corrected', async () => {
      const correct = (who: Person, employee: string) =>
        t.rpc<Coded>(who.cookie, 'attendance/correct', {
          propertyId: k.vi.id,
          employeeId: id(employee),
          date: yesterday,
          clockIn: '07:05',
          clockOut: '15:00',
          reason: 'Gate device was down; signed the book at 07:05',
        })
      expect((await correct(fnb, 'Chioma Obi')).status).toBe(403)
      const own = await correct(k.gm, 'Tunde Bello')
      expect(own.data.data?.code).toBe('OWN_ATTENDANCE')
      const noReason = await t.rpc<Coded>(k.gm.cookie, 'attendance/correct', {
        propertyId: k.vi.id,
        employeeId: id('Chioma Obi'),
        date: yesterday,
        clockIn: '07:05',
        clockOut: '',
        reason: '',
      })
      expect(noReason.status).toBe(400)
      expect((await correct(k.gm, 'Chioma Obi')).status).toBe(200)
      const row = (await day(hr)).data.items.find((r) => r.fullName === 'Chioma Obi')
      expect(row).toMatchObject({ status: 'on_time', clockIn: '07:05', clockOut: '15:00' })
      expect(row?.corrected?.byName).toBe('Tunde Bello')
      const [event] = await auditFor(t, k.orgId, 'attendance.corrected', id('Chioma Obi'))
      expect(event?.after).toMatchObject({
        exception: 'attendance_corrected',
        wasClockIn: '07:22',
        clockIn: '07:05',
      })
      // Corrections are append-only too.
      await expect(
        t.db.execute(sql`update attendance_corrections set reason = 'Changed later'`),
      ).rejects.toThrow()
      await expect(t.db.execute(sql`delete from attendance_corrections`)).rejects.toThrow()
    })

    it('refuses a correction in a month whose payroll is approved', async () => {
      await t.db.insert(payrollRuns).values({
        organizationId: k.orgId,
        entityId: k.hospitality.id,
        month: '2025-03',
        periodEnd: '2025-03-31',
        status: 'approved',
        preparedByMemberId: hr.memberId,
        preparedByName: 'Yetunde Ogunleye',
        changedByMemberId: hr.memberId,
        changedByName: 'Yetunde Ogunleye',
        approverName: 'Kunle Ade',
        approvedAt: new Date(),
        idempotencyKey: newId(),
      })
      const closed = await t.rpc<Coded>(k.gm.cookie, 'attendance/correct', {
        propertyId: k.vi.id,
        employeeId: id('Grace Akpan'),
        date: '2025-03-10',
        clockIn: '07:00',
        clockOut: '15:00',
        reason: 'Forgot to clock in',
      })
      expect(closed.data.data?.code).toBe('PAYROLL_CLOSED')
      expect(closed.data.message).toBe("March's payroll is approved; correct it in April's run.")
    })

    it('counts days worked per month for payroll', async () => {
      const month = yesterday.slice(0, 7)
      const worked = await daysWorked(t.db, k.orgId, month, [id('Grace Akpan'), id('Peter Eko')])
      expect(worked.get(id('Grace Akpan'))).toBe(1)
      // Peter never got in: his PIN was locked.
      expect(worked.get(id('Peter Eko')) ?? 0).toBe(0)
    })
  })
})
