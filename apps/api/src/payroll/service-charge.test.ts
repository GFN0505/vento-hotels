// Stage 5 brick 15 (docs/specs/stage-5-service-charge.md, "Tests"): November's Victoria Island pool
// read from the ledger with corrections counted (golden thread hop 11's ₦47,393.88), shared by
// points × days, the retained %, casuals paid by the day without pension or NHF, days typed while
// Rosters & attendance is off and read from attendance when on, Recalculate first when the pool moved,
// the journal paying the share out of service charge payable, the approved run locked (service and
// database), eligibility and points on the employee, scoping and another group's 404s, audit events.
import {
  type EmployeeDetail,
  type JournalDetail,
  newId,
  type PayrollRulesView,
  type PayrollRunDetail,
  type ServiceChargeSettings,
  type TaxSetup,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { payrollRules } from '../db/schema/employees.ts'
import { payrollRunLines, payrollRunPools, payrollRuns } from '../db/schema/payroll.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { accountsOf, PINS, post } from '../ledger/testing.ts'
import { companyExceptionsOf } from '../owner-report/exceptions.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const NOV = '2026-11'
const HOP_11 = '47393.88'

type Run = PayrollRunDetail & Coded

describe.skipIf(!url)('service charge and casual staff', { timeout: 300_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraPayables
  let hr: Person
  let viHr: Person
  let run: Run
  let december: PayrollRunDetail
  const staff: Record<string, EmployeeDetail> = {}

  async function hire(key: string, fields: Record<string, unknown>) {
    const options = await t.rpc<{ components: { id: string; name: string }[] }>(
      hr.cookie,
      'employees/options',
      {},
    )
    const basic = options.data.components.find((c) => c.name === 'Basic')?.id
    const made = await t.rpc<EmployeeDetail & Coded>(hr.cookie, 'employees/create', {
      staffNumber: `KH-000${key}`,
      phone: '0803 555 0142',
      entityId: k.hospitality.id,
      propertyIds: [k.vi.id],
      department: 'rooms',
      jobTitle: 'Room attendant',
      startDate: '2024-01-01',
      engagement: 'salaried',
      stateOfResidence: 'Lagos',
      bankName: 'GTBank',
      accountNumber: `01234${key.padStart(5, '0')}`,
      accountName: fields.fullName,
      components: fields.engagement === 'casual' ? [] : [{ componentId: basic, amount: '150000' }],
      idempotencyKey: newId(),
      ...fields,
    })
    if (made.status !== 200) throw new Error(`hire failed: ${JSON.stringify(made.data)}`)
    staff[key] = made.data
    return made.data
  }

  const shareTerms = (who: Person, e: EmployeeDetail, eligible: boolean, points = '1') =>
    t.rpc<EmployeeDetail & Coded>(who.cookie, 'employees/setShareTerms', {
      employeeId: e.id,
      version: e.version,
      serviceChargeEligible: eligible,
      serviceChargePoints: points,
      pensionAndNhf: e.shareTerms.pensionAndNhf,
    })
  const get = async (runId: string) =>
    (await t.rpc<Run>(hr.cookie, 'payrollRuns/get', { runId })).data
  const lineOf = (r: PayrollRunDetail, name: string) => {
    const found = r.lines.find((l) => l.fullName === name)
    if (!found) throw new Error(`no line ${name}`)
    return found
  }
  const setDays = (who: Person, r: PayrollRunDetail, name: string, days: number) =>
    t.rpc<Run>(who.cookie, 'payrollRuns/setDays', {
      runId: r.id,
      version: r.version,
      employeeId: lineOf(r, name).employeeId,
      days,
    })
  const recalculate = async (r: PayrollRunDetail) =>
    (await t.rpc<Run>(hr.cookie, 'payrollRuns/recalculate', { runId: r.id, version: r.version }))
      .data
  // A posted journal at a hotel: Dr cash, Cr service charge payable (or the other way round).
  const serviceCharge = (hotel: string, amount: string, correction = false) =>
    post(t, k, k.hospitality.id, '2026-11-25', correction ? 'Correction' : 'Service charge', [
      { account: '1010', propertyId: hotel, [correction ? 'credit' : 'debit']: amount },
      { account: '2310', propertyId: hotel, [correction ? 'debit' : 'credit']: amount },
    ])

  async function chargeServiceAt(hotelId: string) {
    const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
    const setup = await t.rpc<TaxSetup>(k.finance.cookie, 'taxes/setUp', { propertyId: hotelId })
    const tax = setup.data.taxes.find((x) => x.name === 'Service charge')
    const mapped = await t.rpc<Coded>(k.finance.cookie, 'ledger/setMapping', {
      entityId: k.hospitality.id,
      kind: 'tax',
      key: tax?.id,
      accountId: byNumber('2310').id,
    })
    expect(mapped.status).toBe(200)
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'hr_payroll', to: 'on', reason: 'Payroll tests' })
    }
    const today = new Date().toISOString().slice(0, 10)
    for (const hotel of [k.vi, k.ikeja, k.ph]) await setHotel(t, hotel.id, { businessDate: today })
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
      memberId: hr.memberId,
      allProperties: true,
    })
    viHr = await person(t, k.orgId, 'Bisi Lawal', 'hr')
    await limitTo(t, k.owner, viHr, [k.vi.id])
    // Victoria Island's service charge, mapped to 2310 Service charge payable (Ikeja's comes later).
    await chargeServiceAt(k.vi.id)
    // The stay's service charge, then a correction made and undone: corrections count.
    await serviceCharge(k.vi.id, HOP_11)
    await serviceCharge(k.vi.id, '2000.00')
    await serviceCharge(k.vi.id, '2000.00', true)

    const chiamaka = await hire('1', { fullName: 'Chiamaka Eze', jobTitle: 'Front desk agent' })
    const grace = await hire('2', { fullName: 'Grace Akpan', jobTitle: 'Supervisor' })
    const mary = await hire('3', {
      fullName: 'Mary Okon',
      jobTitle: 'Cleaner',
      engagement: 'casual',
      dailyRate: '6000',
    })
    await hire('4', { fullName: 'Tunde Bello', jobTitle: 'General manager', department: 'admin' })
    // At Ikeja only, which has no service charge yet: no pool to share in.
    const kemi = await hire('5', { fullName: 'Kemi Adebayo', propertyIds: [k.ikeja.id] })
    expect(mary.shareTerms).toEqual({
      serviceChargeEligible: false,
      serviceChargePoints: '1.0',
      pensionAndNhf: false,
    })
    for (const [e, points] of [
      [chiamaka, '1'],
      [grace, '2'],
      [mary, '1'],
      [kemi, '1'],
    ] as const) {
      const done = await shareTerms(hr, e, true, points)
      expect(done.status).toBe(200)
    }
    const rules = await t.rpc<PayrollRulesView>(k.finance.cookie, 'payroll/rules', {})
    for (const r of rules.data.kinds.flatMap((x) => x.versions).filter((x) => !x.verified)) {
      await t.rpc(k.finance.cookie, 'payroll/verifyRule', { ruleId: r.id, source: 'Checked' })
    }
  })

  it('keeps eligibility and points on the employee, audited, within 0.5 to 10', async () => {
    const grace = (
      await t.rpc<EmployeeDetail>(hr.cookie, 'employees/get', { employeeId: staff[2]?.id })
    ).data
    expect(grace.shareTerms).toMatchObject({
      serviceChargeEligible: true,
      serviceChargePoints: '2.0',
    })
    const events = await auditFor(t, k.orgId, 'employee.share_terms_changed', grace.id)
    expect(events[0]?.after).toMatchObject({
      serviceChargeEligible: true,
      serviceChargePoints: '2.0',
    })
    const tooMany = await shareTerms(hr, grace, true, '11')
    expect(tooMany.status).toBe(400)
    const outsider = await shareTerms(k.other, grace, false)
    expect(outsider.status).toBe(404)
  })

  it('shares November’s Victoria Island pool, ₦47,393.88, by points × days', async () => {
    const made = await t.rpc<Run>(hr.cookie, 'payrollRuns/prepare', {
      entityId: k.hospitality.id,
      month: NOV,
      idempotencyKey: newId(),
    })
    expect(made.status).toBe(200)
    run = made.data
    expect(run.serviceCharge.daysFrom).toBe('typed')
    expect(run.serviceCharge.pools).toEqual([
      expect.objectContaining({
        hotelName: 'Kora Victoria Island',
        collected: HOP_11,
        retained: '0.00',
        shared: HOP_11,
        sharers: 2,
      }),
    ])
    // Nothing typed: salaried sharers count their days employed, a casual 0.
    expect(lineOf(run, 'Chiamaka Eze')).toMatchObject({ daysWorked: 30, daysFrom: 'assumed' })
    expect(lineOf(run, 'Mary Okon')).toMatchObject({ daysWorked: 0, gross: '0.00', net: '0.00' })
    expect(lineOf(run, 'Tunde Bello')).toMatchObject({
      daysWorked: null,
      serviceChargeShare: '0.00',
    })
    expect(lineOf(run, 'Kemi Adebayo')).toMatchObject({
      serviceChargePoints: '1.0',
      serviceChargeShare: '0.00',
      serviceChargeNoPool: true,
    })
    expect(lineOf(run, 'Chiamaka Eze').serviceChargeShare).toBe('15797.96')
    expect(lineOf(run, 'Grace Akpan').serviceChargeShare).toBe('31595.92')
    expect(run.totals.serviceChargeShare).toBe(HOP_11)
    // The share's tax rule, added by Vento when payroll was first set up, is audited.
    const [rule] = await t.db
      .select({ id: payrollRules.id })
      .from(payrollRules)
      .where(and(eq(payrollRules.organizationId, k.orgId), eq(payrollRules.kind, 'service_charge')))
    expect(await auditFor(t, k.orgId, 'payroll_rule.added', rule?.id)).toHaveLength(1)
  })

  it('pays a casual by the day once their days are typed, PAYE but no pension or NHF', async () => {
    const typed = await setDays(hr, run, 'Mary Okon', 10)
    expect(typed.status).toBe(200)
    run = typed.data
    const mary = lineOf(run, 'Mary Okon')
    expect(mary).toMatchObject({
      engagement: 'casual',
      daysWorked: 10,
      daysFrom: 'typed',
      serviceChargeShare: '4739.39',
      gross: '64739.39',
      pension: '0.00',
      nhf: '0.00',
      // Pension and NHF don't apply to her, so NSITF and ITF don't either: no employer costs.
      employerCosts: '0.00',
    })
    // Someone they apply to pays NSITF and ITF on gross, the share included.
    const [line] = await t.db
      .select({ nsitf: payrollRunLines.nsitf, gross: payrollRunLines.gross })
      .from(payrollRunLines)
      .where(eq(payrollRunLines.id, lineOf(run, 'Chiamaka Eze').id))
    expect(line?.gross).toBe('164218.16')
    expect(line?.nsitf).toBe('1642.18')
    expect(mary.earnings.map((e) => e.name)).toEqual(['Daily pay', 'Service charge share'])
    expect(lineOf(run, 'Chiamaka Eze').serviceChargeShare).toBe('14218.16')
    expect(lineOf(run, 'Grace Akpan').serviceChargeShare).toBe('28436.33')
    expect(run.totals.serviceChargeShare).toBe(HOP_11)
    const events = await auditFor(t, k.orgId, 'payroll_run.days_set', run.id)
    expect(events[0]?.after).toMatchObject({ days: 10, serviceChargeShare: HOP_11 })
    expect(JSON.stringify(events[0]?.after)).not.toContain('4739.39')
    const notCounted = await setDays(hr, run, 'Tunde Bello', 20)
    expect(notCounted.data.data?.code).toBe('DAYS_NOT_NEEDED')
    const partial = await setDays(viHr, run, 'Mary Okon', 12)
    expect(partial.data.data?.code).toBe('ALL_HOTELS_NEEDED')
    const outsider = await setDays(k.other, run, 'Mary Okon', 12)
    expect(outsider.data.data?.code).toBe('RUN_NOT_FOUND')
  })

  it('keeps a hotel’s retained % back, set in Settings with a reason', async () => {
    const set = (percent: string) =>
      t.rpc<ServiceChargeSettings & Coded>(k.finance.cookie, 'payrollRuns/setRetained', {
        propertyId: k.vi.id,
        retainedPercent: percent,
        reason: 'Breakages fund',
      })
    expect(
      (await set('5')).data.hotels.find((h) => h.propertyId === k.vi.id)?.retainedPercent,
    ).toBe('5.00')
    const stale = await t.rpc<Coded>(hr.cookie, 'payrollRuns/submit', {
      runId: run.id,
      version: run.version,
      idempotencyKey: newId(),
    })
    expect(stale.data.data?.code).toBe('RECALCULATE_FIRST')
    expect(stale.data.message).toContain('at Kora Victoria Island changed')
    run = await recalculate(run)
    expect(run.serviceCharge.pools[0]).toMatchObject({ retained: '2369.69', shared: '45024.19' })
    expect(run.totals.serviceChargeShare).toBe('45024.19')
    expect(await auditFor(t, k.orgId, 'service_charge.retained_changed', k.vi.id)).toHaveLength(1)
    await set('0')
    run = await recalculate(run)
    expect(run.totals.serviceChargeShare).toBe(HOP_11)
    const outsider = await t.rpc<Coded>(k.other.cookie, 'payrollRuns/setRetained', {
      propertyId: k.vi.id,
      retainedPercent: '5',
      reason: 'Not mine',
    })
    expect(outsider.status).toBe(404)
  })

  it('asks for Recalculate when service charge posts after the run was worked out', async () => {
    await chargeServiceAt(k.ikeja.id)
    await serviceCharge(k.ikeja.id, '100.00')
    const stale = await t.rpc<Coded>(hr.cookie, 'payrollRuns/submit', {
      runId: run.id,
      version: run.version,
      idempotencyKey: newId(),
    })
    expect(stale.data.data?.code).toBe('RECALCULATE_FIRST')
    run = await recalculate(run)
    const ikeja = run.serviceCharge.pools.find((p) => p.hotelName === 'Kora Ikeja GRA')
    // Kemi's first hotel with a pool is Ikeja now; Victoria Island's staff don't share in it.
    expect(ikeja).toMatchObject({ collected: '100.00', shared: '100.00', sharers: 1 })
    expect(lineOf(run, 'Kemi Adebayo')).toMatchObject({
      serviceChargeShare: '100.00',
      serviceChargeNoPool: false,
    })
    expect(run.totals.serviceChargeShare).toBe('47493.88')
  })

  it('doesn’t count service charge twice when Suspense is cleared into the payable', async () => {
    // A finance clean-up: Dr Suspense, Cr service charge payable at Victoria Island.
    await post(t, k, k.hospitality.id, '2026-11-26', 'Clear Suspense', [
      { account: '2990', propertyId: k.vi.id, debit: '500.00' },
      { account: '2310', propertyId: k.vi.id, credit: '500.00' },
    ])
    run = await recalculate(run)
    const vi = run.serviceCharge.pools.find((p) => p.hotelName === 'Kora Victoria Island')
    expect(vi?.collected).toBe(HOP_11)
  })

  it('refuses more days than the month has', async () => {
    const feb = await t.rpc<Run>(hr.cookie, 'payrollRuns/prepare', {
      entityId: k.hospitality.id,
      month: '2026-02',
      idempotencyKey: newId(),
    })
    expect(feb.status).toBe(200)
    const tooMany = await setDays(hr, feb.data, 'Mary Okon', 29)
    expect(tooMany.data.data?.code).toBe('DAYS_TOO_MANY')
    expect(tooMany.data.message).toBe(
      "February has 28 days, so Mary Okon can't have worked more than 28.",
    )
    const all = await setDays(hr, feb.data, 'Mary Okon', 28)
    expect(all.status).toBe(200)
    const gone = await t.rpc<Coded>(hr.cookie, 'payrollRuns/discard', {
      runId: feb.data.id,
      version: all.data.version,
      reason: 'Test month',
    })
    expect(gone.status).toBe(200)
  })

  it('pays the share out of service charge payable when the run is approved', async () => {
    const sent = await t.rpc<Run>(hr.cookie, 'payrollRuns/submit', {
      runId: run.id,
      version: run.version,
      idempotencyKey: newId(),
    })
    expect(sent.status).toBe(200)
    const [row] = await t.db
      .select({ approvalId: payrollRuns.approvalId })
      .from(payrollRuns)
      .where(eq(payrollRuns.id, run.id))
    const yes = await t.rpc<Coded>(k.finance.cookie, 'approvals/approve', {
      id: row?.approvalId,
      pin: PINS.kunle,
    })
    expect(yes.status).toBe(200)
    run = await get(run.id)
    expect(run.status).toBe('approved')
    const [approved] = await t.db
      .select({ journalId: payrollRuns.journalId })
      .from(payrollRuns)
      .where(eq(payrollRuns.id, run.id))
    const journal = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
      id: approved?.journalId,
    })
    const lines = journal.data.lines
    const payable = lines.filter((l) => l.accountNumber === '2310')
    expect(payable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ debit: HOP_11, propertyId: k.vi.id }),
        expect.objectContaining({ debit: '100.00', propertyId: k.ikeja.id }),
      ]),
    )
    expect(payable).toHaveLength(2)
    const salaries = lines
      .filter((l) => l.accountNumber === '6010')
      .reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0)
    const gross = Math.round(Number(run.totals.gross) * 100)
    expect(salaries).toBe(gross - Math.round(Number(run.totals.serviceChargeShare) * 100))
    const debit = lines.reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0)
    const credit = lines.reduce((s, l) => s + Math.round(Number(l.credit) * 100), 0)
    expect(debit).toBe(credit)
  })

  it('locks the approved run’s days and pools, in the service and the database', async () => {
    const locked = await setDays(hr, run, 'Mary Okon', 3)
    expect(locked.data.data?.code).toBe('RUN_LOCKED')
    await expect(
      t.db
        .update(payrollRunPools)
        .set({ collected: '1.00' })
        .where(eq(payrollRunPools.runId, run.id)),
    ).rejects.toThrow()
  })

  it('reads days worked from attendance when Rosters & attendance is on', async () => {
    await switchFeature(t.db, k.orgId, {
      feature: 'rosters_attendance',
      to: 'on',
      reason: 'Attendance tests',
    })
    const dec = await t.rpc<Run>(hr.cookie, 'payrollRuns/prepare', {
      entityId: k.hospitality.id,
      month: '2026-12',
      idempotencyKey: newId(),
    })
    expect(dec.status).toBe(200)
    december = dec.data
    expect(dec.data.serviceCharge.daysFrom).toBe('attendance')
    // Nobody has clocked in here: no days, no daily pay.
    expect(lineOf(dec.data, 'Mary Okon')).toMatchObject({ daysWorked: 0, daysFrom: 'attendance' })
    const typed = await setDays(hr, dec.data, 'Mary Okon', 5)
    expect(typed.data.data?.code).toBe('DAYS_FROM_ATTENDANCE')
  })

  // D34 (stage-6 test fixes): service charge shared on a day's attendance gives one person a
  // month's share. Prepare and Recalculate stop first, and go on only with a reason.
  const recalc = (r: PayrollRunDetail, attendanceReason?: string) =>
    t.rpc<Run & { data?: Record<string, unknown> }>(hr.cookie, 'payrollRuns/recalculate', {
      runId: r.id,
      version: r.version,
      attendanceReason,
    })

  it('stops before sharing service charge on attendance far short of the days so far', async () => {
    // December's pool, and nobody has clocked in: no roster either, so the days so far count.
    await post(t, k, k.hospitality.id, '2026-12-01', 'Service charge', [
      { account: '1010', propertyId: k.vi.id, debit: '30000.00' },
      { account: '2310', propertyId: k.vi.id, credit: '30000.00' },
    ])
    const warned = await recalc(december)
    expect(warned.status).toBe(409)
    expect(warned.data.data).toMatchObject({
      code: 'ATTENDANCE_SHORT',
      counted: 0,
      basis: 'elapsed',
    })
    const people = (warned.data.data?.people ?? []) as { name: string }[]
    expect(people.map((p) => p.name)).toContain('Chiamaka Eze')
    expect(await auditFor(t, k.orgId, 'payroll_run.recalculated', december.id)).toHaveLength(0)
    const tooShort = await recalc(december, 'ok')
    expect(tooShort.status).toBe(400)
  })

  // Round 2 D34: the draft above was prepared before the pool was there (as the demo's December
  // was prepared before the check existed); its page still shows the warning, by name.
  const view = (r: PayrollRunDetail) =>
    t.rpc<PayrollRunDetail>(hr.cookie, 'payrollRuns/get', { runId: r.id })
  const submit = (r: PayrollRunDetail) =>
    t.rpc<Run & { data?: Record<string, unknown> }>(hr.cookie, 'payrollRuns/submit', {
      runId: r.id,
      version: r.version,
      idempotencyKey: newId(),
    })

  it('shows the warning on a draft prepared before attendance was short, naming the people', async () => {
    const page = await view(december)
    expect(page.data.attendance).toMatchObject({
      counted: 0,
      basis: 'elapsed',
      fromAttendance: true,
      acknowledged: null,
    })
    expect(page.data.attendance?.people.map((p) => p.name)).toContain('Chiamaka Eze')
    expect(page.data.attendance?.peopleShort).toBeGreaterThanOrEqual(
      page.data.attendance?.people.length ?? 0,
    )
  })

  it('refuses Send for approval until the warning is acknowledged, on the server', async () => {
    const refused = await submit(december)
    expect(refused.status).toBe(409)
    expect(refused.data.data).toMatchObject({ code: 'ATTENDANCE_NOT_ACKNOWLEDGED', counted: 0 })
    expect(refused.data.message).toMatch(/acknowledge the warning with a reason/)
    expect(await auditFor(t, k.orgId, 'payroll_run.submitted', december.id)).toHaveLength(0)
    expect((await view(december)).data.status).toBe('draft')
  })

  it('goes on with a reason, recorded with the figures on the run’s audit event', async () => {
    const done = await recalc(december, 'Clock-ins start next week; shares checked by hand')
    expect(done.status).toBe(200)
    december = done.data
    const [event] = await auditFor(t, k.orgId, 'payroll_run.recalculated', december.id)
    expect(event?.reason).toBe('Clock-ins start next week; shares checked by hand')
    expect(event?.after).toMatchObject({
      attendanceShort: { counted: 0, basis: 'elapsed' },
      exception: 'service_charge_attendance_short',
      entityId: k.hospitality.id,
    })
    // On the company section of the owner's daily report, once, with who and why; not another's.
    const groups = await companyExceptionsOf(t.db, k.orgId, k.hospitality.id, {
      after: null,
      upTo: new Date(),
    })
    const short = groups.find((g) => g.type === 'service_charge_attendance_short')
    expect(short?.label).toBe('Service charge shared on short attendance')
    expect(short?.items).toHaveLength(1)
    expect(short?.items[0]).toMatchObject({
      by: 'Yetunde Ogunleye',
      reason: 'Clock-ins start next week; shares checked by hand',
    })
    expect(short?.items[0]?.title).toMatch(
      /^December payroll · Kora Hospitality Ltd · days worked 0 of \d+ days so far$/,
    )
    const other = await companyExceptionsOf(t.db, k.otherOrgId, k.hospitality.id, {
      after: null,
      upTo: new Date(),
    })
    expect(other).toEqual([])
  })

  it('keeps the acknowledgement on the run for the figures it was given on', async () => {
    const page = await view(december)
    expect(page.data.attendance?.acknowledged).toMatchObject({
      reason: 'Clock-ins start next week; shares checked by hand',
      byName: 'Yetunde Ogunleye',
    })
    // The same figures again: no second ask, and no second exception.
    const again = await recalc(december)
    expect(again.status).toBe(200)
    december = again.data
    const events = await auditFor(t, k.orgId, 'payroll_run.recalculated', december.id)
    expect(events.filter((e) => (e.after as Record<string, unknown>).exception)).toHaveLength(1)
  })

  it('with Rosters & attendance off, checks typed days against the days so far', async () => {
    await switchFeature(t.db, k.orgId, {
      feature: 'rosters_attendance',
      to: 'off',
      reason: 'Attendance tests',
    })
    // Nothing typed: salaried sharers count the month employed, so nothing is short.
    const assumed = await recalc(december)
    expect(assumed.status).toBe(200)
    let r = assumed.data
    for (const name of ['Chiamaka Eze', 'Grace Akpan', 'Kemi Adebayo']) {
      const typed = await setDays(hr, r, name, 1)
      expect(typed.status).toBe(200)
      r = typed.data
    }
    const warned = await recalc(r)
    expect(warned.data.data).toMatchObject({ code: 'ATTENDANCE_SHORT', basis: 'elapsed' })
    // Round 2 D34: other figures than the ones acknowledged ask again, Send for approval too.
    const page = await view(r)
    expect(page.data.attendance?.acknowledged).toBeNull()
    expect(page.data.attendance?.fromAttendance).toBe(false)
    expect((await submit(page.data)).data.data?.code).toBe('ATTENDANCE_NOT_ACKNOWLEDGED')
    const acknowledged = await recalc(page.data, 'Typed days checked with the duty manager')
    expect(acknowledged.status).toBe(200)
    // Round 2 review: the same totals over different people are other figures, and ask again.
    let moved = (await setDays(hr, acknowledged.data, 'Chiamaka Eze', 2)).data
    moved = (await setDays(hr, moved, 'Grace Akpan', 0)).data
    const same = await view(moved)
    expect(same.data.attendance).toMatchObject({
      counted: page.data.attendance?.counted,
      expected: page.data.attendance?.expected,
      acknowledged: null,
    })
    expect((await recalc(moved)).data.data?.code).toBe('ATTENDANCE_SHORT')
    const again = await recalc(moved, 'Days moved between two people, checked')
    expect(again.status).toBe(200)
    const sent = await submit(again.data)
    expect(sent.status).toBe(200)
    // Who acknowledged it, when and at what figures, on the submitted event.
    const [submitted] = await auditFor(t, k.orgId, 'payroll_run.submitted', again.data.id)
    expect(submitted?.after).toMatchObject({
      attendanceAck: {
        byName: 'Yetunde Ogunleye',
        at: expect.any(String),
        counted: page.data.attendance?.counted,
        expected: page.data.attendance?.expected,
      },
    })
  })
})
