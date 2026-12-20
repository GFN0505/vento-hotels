// Stage 5 brick 16 (docs/specs/stage-5-leave.md, "Tests"): behind Rosters & attendance; the company's
// entitlements never below the law's minimums; leave entered by a head of department or HR (never
// for themselves), approved by HR or the GM (never what they entered; the owner self-approves),
// declined and cancelled with a reason; balances and overlaps; approving takes the person off the
// roster, which then refuses a shift on those days; attendance reads On leave and days worked leave
// it out; unpaid days become a named line on the next payroll run (and Recalculate first when they
// change); the Leave balances report; another hotel and another group; audit events.
import {
  type Attendance,
  addDays,
  calendarDateIn,
  type EmployeeDetail,
  instantAt,
  type LeaveBalances,
  type LeaveEntitlements,
  type LeaveList,
  type LeaveRequest,
  newId,
  type PayrollRunDetail,
  type ReportView,
  type RosterView,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { employees } from '../db/schema/employees.ts'
import { leaveBroughtIn } from '../db/schema/leave.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import { clockEvents } from '../db/schema/rosters.ts'
import { devices } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFinance, koraFinance } from '../finance/testing.ts'
import type { Coded } from '../payables/testing.ts'
import { daysWorked } from '../rosters/work-days.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const TZ = 'Africa/Lagos'
// A past week in November: Tuesday to Thursday of the week of 23 Nov.
const WEEK = '2026-11-23'
const TUE = '2026-11-24'
const THU = '2026-11-26'

type Leave = LeaveRequest & Coded
type Run = PayrollRunDetail & Coded

describe.skipIf(!url)('leave', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraFinance
  let hr: Person
  let supervisor: Person
  const staff: Record<string, EmployeeDetail> = {}
  const month = calendarDateIn(TZ).slice(0, 7)

  async function hire(
    name: string,
    memberId: string | null = null,
    propertyId = k.vi.id,
    department = 'rooms',
  ) {
    const options = await t.rpc<{ components: { id: string; name: string }[] }>(
      hr.cookie,
      'employees/options',
      {},
    )
    const basic = options.data.components.find((c) => c.name === 'Basic')?.id
    const made = await t.rpc<EmployeeDetail & Coded>(hr.cookie, 'employees/create', {
      staffNumber: `LV-${String(Object.keys(staff).length + 1).padStart(4, '0')}`,
      fullName: name,
      phone: '0803 555 0142',
      entityId: k.hospitality.id,
      propertyIds: [propertyId],
      department,
      jobTitle: 'Room attendant',
      startDate: '2024-01-01',
      engagement: 'salaried',
      stateOfResidence: 'Lagos',
      components: [{ componentId: basic, amount: '150000' }],
      memberId,
      idempotencyKey: newId(),
    })
    if (made.status !== 200) throw new Error(`hire: ${JSON.stringify(made.data)}`)
    staff[name] = made.data
    return made.data
  }
  const id = (name: string) => staff[name]?.id ?? ''
  const enter = (who: Person, name: string, type: string, firstDay: string, lastDay = firstDay) =>
    t.rpc<Leave>(who.cookie, 'leave/enter', {
      propertyId: k.vi.id,
      employeeId: id(name),
      type,
      firstDay,
      lastDay,
      note: '',
      idempotencyKey: newId(),
    })
  const approve = (who: Person, r: LeaveRequest) =>
    t.rpc<Leave>(who.cookie, 'leave/approve', { requestId: r.id, version: r.version })

  beforeAll(async () => {
    k = await koraFinance(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'hr_payroll', to: 'on', reason: 'Leave tests' })
    }
    await switchFeature(t.db, k.otherOrgId, {
      feature: 'rosters_attendance',
      to: 'on',
      reason: 'Leave tests',
    })
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
      memberId: hr.memberId,
      allProperties: true,
    })
    supervisor = await person(t, k.orgId, 'Grace Akpan', 'housekeeping_supervisor')
    await limitTo(t, k.owner, supervisor, [k.vi.id])
    await hire('Peter Eko')
    await hire('Mary Okon')
    await hire('Tunde Bello', k.gm.memberId)
    await hire('Ngozi Ikeja', null, k.ikeja.id)
    await hire('Emeka Nwosu', null, k.vi.id, 'food')
  })

  it('stays off until Rosters & attendance is on', async () => {
    const off = await t.rpc<Coded>(hr.cookie, 'leave/list', { propertyId: k.vi.id })
    expect(off.status).toBe(403)
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, {
      feature: 'rosters_attendance',
      to: 'on',
      reason: 'Leave tests',
    })
    const on = await t.rpc<LeaveList>(hr.cookie, 'leave/list', { propertyId: k.vi.id })
    expect(on.status).toBe(200)
    expect(on.data).toMatchObject({ total: 0, canEnter: true, canApprove: true })
    // A front desk agent neither enters nor approves leave.
    const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'leave/list', { propertyId: k.vi.id })
    expect(desk.status).toBe(403)
  })

  it("keeps the company's entitlements, never below the law's minimums", async () => {
    const shown = await t.rpc<LeaveEntitlements>(supervisor.cookie, 'leave/entitlements', {
      propertyId: k.vi.id,
    })
    expect(shown.status).toBe(200)
    expect(shown.data.companyName).toBe(k.hospitality.name)
    expect(shown.data.canEdit).toBe(false)
    const annual = shown.data.types.find((x) => x.type === 'annual')
    expect(annual).toMatchObject({ days: 15, minimum: 6, minimumVerified: false })
    const days = { annual: 5, sick: 12, maternity: 84, paternity: 10, compassionate: 5 }
    const refused = await t.rpc<Coded>(supervisor.cookie, 'leave/saveEntitlements', {
      propertyId: k.vi.id,
      days,
    })
    expect(refused.status).toBe(403)
    const low = await t.rpc<Coded>(k.gm.cookie, 'leave/saveEntitlements', {
      propertyId: k.vi.id,
      days,
    })
    expect(low.data.data?.code).toBe('BELOW_MINIMUM')
    const saved = await t.rpc<LeaveEntitlements>(k.gm.cookie, 'leave/saveEntitlements', {
      propertyId: k.vi.id,
      days: { ...days, annual: 10 },
    })
    expect(saved.status).toBe(200)
    expect(saved.data.types.find((x) => x.type === 'annual')?.days).toBe(10)
    const events = await auditFor(t, k.orgId, 'leave.entitlements_changed', k.hospitality.id)
    expect(events[0]?.before).toMatchObject({ annual: 15 })
    expect(events[0]?.after).toMatchObject({ annual: 10 })
  })

  describe('requests', () => {
    let annual: LeaveRequest

    it('is entered by a head of department, never for themselves', async () => {
      const made = await enter(supervisor, 'Peter Eko', 'annual', TUE, THU)
      expect(made.status).toBe(200)
      expect(made.data).toMatchObject({ status: 'pending', days: 3, enteredByName: 'Grace Akpan' })
      // The head of department can withdraw, not approve, what they entered.
      expect(made.data).toMatchObject({ canApprove: false, canCancel: true })
      annual = made.data
      const twice = await enter(hr, 'Peter Eko', 'sick', THU)
      expect(twice.data.data?.code).toBe('LEAVE_OVERLAPS')
      const own = await enter(k.gm, 'Tunde Bello', 'annual', '2026-12-01')
      expect(own.status).toBe(403)
      expect(own.data.data?.code).toBe('OWN_LEAVE')
      // Too much annual leave: 3 waiting of 10, so 8 more is refused.
      const tooMuch = await enter(hr, 'Peter Eko', 'annual', '2026-12-01', '2026-12-08')
      expect(tooMuch.data.data?.code).toBe('NOT_ENOUGH_LEFT')
      expect(tooMuch.data.message).toContain('7 days of annual leave left')
      const balances = await t.rpc<LeaveBalances>(hr.cookie, 'leave/balances', {
        employeeId: id('Peter Eko'),
        year: 2026,
      })
      expect(balances.data.balances.find((b) => b.type === 'annual')).toMatchObject({
        entitled: 10,
        taken: 0,
        pending: 3,
        left: 7,
      })
      const audit = await auditFor(t, k.orgId, 'leave.entered', annual.id)
      expect(audit[0]?.after).toMatchObject({ employeeName: 'Peter Eko', days: 3 })
    })

    it('replays an entry with the same key, only to someone who reaches the person', async () => {
      const key = newId()
      const input = {
        propertyId: k.vi.id,
        employeeId: id('Mary Okon'),
        type: 'sick',
        firstDay: '2026-12-14',
        lastDay: '2026-12-14',
        note: '',
        idempotencyKey: key,
      }
      const [one, two] = await Promise.all([
        t.rpc<Leave>(hr.cookie, 'leave/enter', input),
        t.rpc<Leave>(hr.cookie, 'leave/enter', input),
      ])
      expect(one.status).toBe(200)
      expect(two.data, JSON.stringify(two.data)).toMatchObject({ id: one.data.id })
      expect(await auditFor(t, k.orgId, 'leave.entered', one.data.id)).toHaveLength(1)
      // An F&B manager at Ikeja replaying the key learns nothing about Victoria Island's leave.
      const ikejaFnb = await person(t, k.orgId, 'Bayo Ikeja', 'fnb_manager')
      await limitTo(t, k.owner, ikejaFnb, [k.ikeja.id])
      const stranger = await t.rpc<Coded>(ikejaFnb.cookie, 'leave/enter', {
        ...input,
        propertyId: k.ikeja.id,
      })
      expect(stranger.status).toBe(404)
      await t.rpc(hr.cookie, 'leave/cancel', {
        requestId: one.data.id,
        version: one.data.version,
        reason: 'Entered to test',
      })
    })

    it("keeps a head of department to their own departments' staff", async () => {
      // Grace (housekeeping) neither enters nor sees leave for Emeka in the kitchen; HR does both.
      const refused = await enter(supervisor, 'Emeka Nwosu', 'annual', '2026-12-07')
      expect(refused.status).toBe(404)
      const staffList = await t.rpc<{ items: { fullName: string }[] }>(
        supervisor.cookie,
        'leave/staff',
        { propertyId: k.vi.id },
      )
      expect(staffList.data.items.map((p) => p.fullName)).not.toContain('Emeka Nwosu')
      expect(staffList.data.items.map((p) => p.fullName)).toContain('Peter Eko')
      const emeka = await enter(hr, 'Emeka Nwosu', 'annual', '2026-12-07')
      expect(emeka.status).toBe(200)
      const graceSees = await t.rpc<LeaveList>(supervisor.cookie, 'leave/list', {
        propertyId: k.vi.id,
      })
      expect(graceSees.data.items.map((r) => r.fullName)).not.toContain('Emeka Nwosu')
      const hrSees = await t.rpc<LeaveList>(hr.cookie, 'leave/list', { propertyId: k.vi.id })
      expect(hrSees.data.items.map((r) => r.fullName)).toContain('Emeka Nwosu')
      const balance = await t.rpc<Coded>(supervisor.cookie, 'leave/balances', {
        employeeId: id('Emeka Nwosu'),
        year: 2026,
      })
      expect(balance.status).toBe(404)
      await t.rpc(hr.cookie, 'leave/cancel', {
        requestId: emeka.data.id,
        version: emeka.data.version,
        reason: 'Entered to test',
      })
    })

    it('is approved by HR or the GM, never by who entered it, and comes off the roster', async () => {
      // Peter is rostered Monday to Friday of that week.
      const cells = [0, 1, 2, 3, 4].map((d) => ({
        employeeId: id('Peter Eko'),
        date: addDays(WEEK, d),
        shift: 'morning',
      }))
      const roster = await t.rpc<RosterView>(hr.cookie, 'rosters/save', {
        propertyId: k.vi.id,
        department: 'rooms',
        weekStart: WEEK,
        version: null,
        cells,
      })
      expect(roster.status).toBe(200)
      const published = await t.rpc<RosterView>(hr.cookie, 'rosters/publish', {
        rosterId: roster.data.roster?.id,
        version: roster.data.roster?.version,
      })
      expect(published.status).toBe(200)

      const notTheirs = await approve(supervisor, annual)
      expect(notTheirs.status).toBe(403)
      const mine = await enter(hr, 'Mary Okon', 'compassionate', TUE)
      expect((await approve(hr, mine.data)).data.data?.code).toBe('OWN_ENTRY')

      const done = await approve(hr, annual)
      expect(done.status).toBe(200)
      expect(done.data).toMatchObject({ status: 'approved', decidedByName: 'Yetunde Ogunleye' })
      const stale = await approve(k.gm, annual)
      expect(stale.data.data?.code).toBe('LEAVE_CHANGED')
      const event = (await auditFor(t, k.orgId, 'leave.approved', annual.id))[0]
      expect(event?.after).toMatchObject({ shiftsRemoved: 3, enteredByName: 'Grace Akpan' })
      const approvedAfter = event?.after as { removedShifts?: { date: string; shift: string }[] }
      const removed = approvedAfter?.removedShifts ?? []
      expect(removed.map((r) => [r.date, r.shift])).toEqual([
        [TUE, 'morning'],
        [addDays(TUE, 1), 'morning'],
        [THU, 'morning'],
      ])

      const after = await t.rpc<RosterView>(hr.cookie, 'rosters/get', {
        propertyId: k.vi.id,
        department: 'rooms',
        weekStart: WEEK,
      })
      expect(after.data.cells.map((c) => c.date)).toEqual([WEEK, addDays(WEEK, 4)])
      expect(after.data.leave.filter((l) => l.employeeId === id('Peter Eko'))).toHaveLength(3)
      expect(after.data.roster?.changesAfterPublish).toBe(1)
      const blocked = await t.rpc<Coded>(hr.cookie, 'rosters/save', {
        propertyId: k.vi.id,
        department: 'rooms',
        weekStart: WEEK,
        version: after.data.roster?.version,
        cells,
      })
      expect(blocked.data.data?.code).toBe('ON_LEAVE')
      expect(blocked.data.message).toContain('Peter Eko is on leave on')
    })

    it('reads On leave on attendance and leaves it out of days worked', async () => {
      const shown = await t.rpc<Attendance>(hr.cookie, 'attendance/day', {
        propertyId: k.vi.id,
        date: TUE,
      })
      const peter = shown.data.items.find((r) => r.employeeId === id('Peter Eko'))
      expect(peter).toMatchObject({ status: 'on_leave', leaveType: 'annual' })
      expect(shown.data.summary.onLeave).toBe(1)
      // A clock-in on a day of leave still isn't a day worked; Monday's is.
      const device = await t.db
        .insert(devices)
        .values({
          organizationId: k.orgId,
          propertyId: k.vi.id,
          name: 'HR-LV-01',
          kind: 'housekeeping',
          tokenHash: newId(),
        })
        .returning({ id: devices.id })
      for (const date of [WEEK, TUE]) {
        const at = instantAt(date, '07:00', TZ)
        await t.db.insert(clockEvents).values({
          organizationId: k.orgId,
          propertyId: k.vi.id,
          employeeId: id('Peter Eko'),
          kind: 'in',
          at,
          deviceAt: at,
          deviceId: device[0]?.id ?? '',
          idempotencyKey: newId(),
        })
      }
      const worked = await daysWorked(t.db, k.orgId, '2026-11', [id('Peter Eko')])
      expect(worked.get(id('Peter Eko'))).toBe(1)
    })

    it('is declined and cancelled with a reason', async () => {
      const list = await t.rpc<LeaveList>(k.gm.cookie, 'leave/list', {
        propertyId: k.vi.id,
        show: 'pending',
      })
      const mary = list.data.items.find((r) => r.fullName === 'Mary Okon')
      if (!mary) throw new Error('no pending leave for Mary')
      expect(mary.canApprove).toBe(true)
      const noReason = await t.rpc<Coded>(k.gm.cookie, 'leave/decline', {
        requestId: mary.id,
        version: mary.version,
        reason: '',
      })
      expect(noReason.status).toBe(400)
      const declined = await t.rpc<Leave>(k.gm.cookie, 'leave/decline', {
        requestId: mary.id,
        version: mary.version,
        reason: 'No cover that day',
      })
      expect(declined.data).toMatchObject({
        status: 'declined',
        decisionReason: 'No cover that day',
      })
      // The head of department can't cancel approved leave; the GM can.
      const peter = (
        await t.rpc<LeaveList>(supervisor.cookie, 'leave/list', { propertyId: k.vi.id })
      ).data.items.find((r) => r.fullName === 'Peter Eko')
      expect(peter?.canCancel).toBe(false)
      const refused = await t.rpc<Coded>(supervisor.cookie, 'leave/cancel', {
        requestId: peter?.id,
        version: peter?.version,
        reason: 'Changed plans',
      })
      expect(refused.status).toBe(403)
      const owner = await enter(k.owner, 'Mary Okon', 'sick', '2026-11-30')
      const self = await approve(k.owner, owner.data)
      expect(self.data).toMatchObject({ status: 'approved', selfApproved: true })
      const line = await auditFor(t, k.orgId, 'approval.self_approved', owner.data.id)
      expect(line[0]?.after).toMatchObject({ kind: 'leave', exception: 'owner_self_approved' })
      // Declined or cancelled leave is never approved, the owner's included.
      const again = await approve(k.owner, declined.data)
      expect(again.data.data?.code).toBe('LEAVE_DECIDED')
    })

    it('rechecks the balance when approving', async () => {
      // Peter has 3 days taken of 10; 4 more wait. The company then drops annual leave to 6.
      const more = await enter(hr, 'Peter Eko', 'annual', '2026-12-08', '2026-12-11')
      expect(more.status).toBe(200)
      const days = { sick: 12, maternity: 84, paternity: 10, compassionate: 5 }
      await t.rpc(k.gm.cookie, 'leave/saveEntitlements', {
        propertyId: k.vi.id,
        days: { ...days, annual: 6 },
      })
      const over = await approve(k.gm, more.data)
      expect(over.data.data?.code).toBe('NOT_ENOUGH_LEFT')
      await t.rpc(k.gm.cookie, 'leave/saveEntitlements', {
        propertyId: k.vi.id,
        days: { ...days, annual: 10 },
      })
      const cancelled = await t.rpc<Leave>(hr.cookie, 'leave/cancel', {
        requestId: more.data.id,
        version: more.data.version,
        reason: 'Plans changed',
      })
      expect(cancelled.data.status).toBe('cancelled')
      const late = await approve(k.owner, cancelled.data)
      expect(late.data.data?.code).toBe('LEAVE_DECIDED')
    })
  })

  it('takes unpaid days off the next payroll run, by name, and never twice', async () => {
    const prev = addDays(`${month}-01`, -1).slice(0, 7)
    const earlier = await enter(hr, 'Mary Okon', 'unpaid', `${prev}-03`)
    expect((await approve(k.gm, earlier.data)).status).toBe(200)
    const unpaid = await enter(hr, 'Mary Okon', 'unpaid', `${month}-01`)
    expect((await approve(k.gm, unpaid.data)).status).toBe(200)
    const prepare = (m: string) =>
      t.rpc<Run>(hr.cookie, 'payrollRuns/prepare', {
        entityId: k.hospitality.id,
        month: m,
        idempotencyKey: newId(),
      })
    // Last month's run takes last month's day only, and is approved (set directly here).
    const last = await prepare(prev)
    expect(last.status).toBe(200)
    expect(last.data.lines.find((l) => l.fullName === 'Mary Okon')?.unpaidLeave?.days).toBe(1)
    await t.db
      .update(payrollRuns)
      .set({ status: 'approved', approvedAt: new Date(), approverName: 'Kunle Ade' })
      .where(eq(payrollRuns.id, last.data.id))

    const run = await prepare(month)
    expect(run.status).toBe(200)
    const line = run.data.lines.find((l) => l.fullName === 'Mary Okon')
    const inMonth = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
    ).getUTCDate()
    const pay = (150000 * (inMonth - 1)) / inMonth
    // Only this month's day: last month's was taken by last month's approved run.
    expect(line?.unpaidLeave).toEqual({
      days: 1,
      amount: (150000 - Number(pay.toFixed(2))).toFixed(2),
    })
    expect(line?.gross).toBe(pay.toFixed(2))
    expect(line?.earnings.map((e) => e.name)).toEqual(['Basic', 'Unpaid leave · 1 day'])
    expect(line?.earnings[1]?.amount.startsWith('-')).toBe(true)
    // Peter has no unpaid leave: his line is the whole month.
    expect(run.data.lines.find((l) => l.fullName === 'Peter Eko')?.unpaidLeave).toBeNull()

    // A second unpaid day approved after preparing: Recalculate first.
    const second = await enter(hr, 'Mary Okon', 'unpaid', `${month}-02`)
    await approve(k.gm, second.data)
    const sent = await t.rpc<Coded>(hr.cookie, 'payrollRuns/submit', {
      runId: run.data.id,
      version: run.data.version,
      idempotencyKey: newId(),
    })
    expect(sent.data.data?.code).toBe('RECALCULATE_FIRST')
    expect(sent.data.message).toContain('unpaid leave for Mary Okon')
    const again = await t.rpc<Run>(hr.cookie, 'payrollRuns/recalculate', {
      runId: run.data.id,
      version: run.data.version,
    })
    expect(again.data.lines.find((l) => l.fullName === 'Mary Okon')?.unpaidLeave?.days).toBe(2)

    // Last month's day is paid: its leave can't be cancelled any more.
    const approved = (
      await t.rpc<LeaveList>(hr.cookie, 'leave/list', { propertyId: k.vi.id, show: 'approved' })
    ).data.items.find((r) => r.id === earlier.data.id)
    const paid = await t.rpc<Coded>(k.gm.cookie, 'leave/cancel', {
      requestId: earlier.data.id,
      version: approved?.version,
      reason: 'Came to work after all',
    })
    expect(paid.data.data?.code).toBe('LEAVE_PAID')
  })

  it('brings in leave taken with the employees import, and keeps them on undo once they have leave', async () => {
    const header =
      'Staff number,Full name,Phone,Company,Hotels,Department,Job,Start date,Engagement,Daily rate,Basic,Annual leave taken,Sick leave taken'
    const content = Buffer.from(
      [
        header,
        'LV-IMP-1,Halima Sule,0803 555 0111,,,Rooms,Housekeeper,10/10/2025,Salaried,,"90,000",4,1',
      ].join('\n'),
    ).toString('base64')
    const job = await t.rpc<{ id: string } & Coded>(hr.cookie, 'dataImport/create', {
      propertyId: k.vi.id,
      kind: 'employees',
      fileName: 'employees.csv',
      content,
    })
    expect(job.status).toBe(200)
    await t.rpc(hr.cookie, 'dataImport/apply', {
      idempotencyKey: newId(),
      jobId: job.data.id,
      skipProblems: true,
    })
    const [halima] = await t.db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.organizationId, k.orgId), eq(employees.staffNumber, 'LV-IMP-1')))
    const hid = halima?.id ?? ''
    const brought = await t.db
      .select()
      .from(leaveBroughtIn)
      .where(eq(leaveBroughtIn.employeeId, hid))
    expect(brought.map((b) => [b.type, b.daysTaken]).sort()).toEqual([
      ['annual', 4],
      ['sick', 1],
    ])
    const audit = await auditFor(t, k.orgId, 'leave.brought_in', hid)
    expect(audit[0]?.after).toMatchObject({ employeeName: 'Halima Sule', annual: 4, sick: 1 })
    const balances = await t.rpc<LeaveBalances>(hr.cookie, 'leave/balances', {
      employeeId: hid,
      year: brought[0]?.year,
    })
    expect(balances.data.balances.find((b) => b.type === 'annual')).toMatchObject({
      broughtIn: 4,
      left: 6,
    })
    staff['Halima Sule'] = { id: hid } as EmployeeDetail
    const leave = await enter(hr, 'Halima Sule', 'sick', `${month}-15`)
    expect(leave.status).toBe(200)
    const undone = await t.rpc<{ status: string } & Coded>(hr.cookie, 'dataImport/undo', {
      idempotencyKey: newId(),
      jobId: job.data.id,
      reason: 'Wrong file',
    })
    expect(undone.data.status).toBe('undone')
    const [kept] = await t.db
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.id, hid))
    expect(kept?.id).toBe(hid)
  })

  it('reads the Leave balances report', async () => {
    const report = await t.rpc<ReportView>(supervisor.cookie, 'reports/get', {
      report: 'leave_balance',
      propertyId: k.vi.id,
      date: TUE,
    })
    expect(report.status).toBe(200)
    expect(report.data.figures[0]).toMatchObject({ label: 'On leave', value: '1' })
    const peter = report.data.tables[0]?.rows.find((r) => r.cells.staff === 'Peter Eko')
    expect(peter?.cells).toMatchObject({ annualEntitled: '10', annualTaken: '3', annualLeft: '7' })
    const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'reports/get', {
      report: 'leave_balance',
      propertyId: k.vi.id,
    })
    expect(desk.status).toBe(403)
  })

  it('keeps another hotel and another group out', async () => {
    // Grace works at Victoria Island only: Ikeja's staff are not found.
    const ikeja = await t.rpc<Coded>(supervisor.cookie, 'leave/enter', {
      propertyId: k.ikeja.id,
      employeeId: id('Ngozi Ikeja'),
      type: 'annual',
      firstDay: '2026-12-01',
      lastDay: '2026-12-01',
      idempotencyKey: newId(),
    })
    expect(ikeja.status).toBe(404)
    const wrongHotel = await enter(supervisor, 'Ngozi Ikeja', 'annual', '2026-12-01')
    expect(wrongHotel.status).toBe(404)
    const peter = (
      await t.rpc<LeaveList>(hr.cookie, 'leave/list', { propertyId: k.vi.id })
    ).data.items.find((r) => r.fullName === 'Peter Eko')
    const outsider = await t.rpc<Coded>(k.other.cookie, 'leave/approve', {
      requestId: peter?.id,
      version: peter?.version,
    })
    expect(outsider.status).toBe(404)
    const theirs = await t.rpc<Coded>(k.other.cookie, 'leave/balances', {
      employeeId: id('Peter Eko'),
      year: 2026,
    })
    expect(theirs.status).toBe(404)
  })
})
