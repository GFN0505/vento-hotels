// Stage 5 brick 13 (docs/specs/stage-5-payroll-run.md, "Tests"): prepare with proration, PAYE per
// state and cumulative with year to date, every deduction naming its rule; net below zero refused;
// To verify blocks approval; the preparer and last changer never approve; the owner self-approves
// with the flag on her report; send back; an approved run locked (by the database too); the ledger
// journal balanced and split by hotel; remittance rows on Remittances; the bank schedule leaving out
// missing bank details; Mark as paid posting Dr net pay payable Cr bank and emailing payslips once;
// property scoping and another group's 404s; racing prepares and approvals; replays; audit events
// without per-person amounts or account numbers.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  type EmployeeDetail,
  type EmployeeOptions,
  type JournalDetail,
  newId,
  type PayrollFile,
  type PayrollRulesView,
  type PayrollRunDetail,
  type PayrollRunList,
  type PayslipData,
  type TaxMonthView,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { payrollRunLines, payrollRuns, payslipEmails } from '../db/schema/payroll.ts'
import { taxReturns } from '../db/schema/tax-returns.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { readXlsx } from '../imports/xlsx.ts'
import { accountsOf, PINS } from '../ledger/testing.ts'
import { companyExceptionsOf } from '../owner-report/exceptions.ts'
import { type Coded, type KoraPayables, koraPayables } from '../payables/testing.ts'
import { CHECK_BEFORE_RESENDING } from '../providers/email.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { sendPayslip } from './send.ts'

const url = process.env.TEST_DATABASE_URL
const NOV = '2026-11'
const OCT = '2026-10'
const DEC = '2026-12'

type Run = PayrollRunDetail & Coded

// Audit events carry totals only: never a person's net or an account number.
function totalsOnly(after: unknown, r: PayrollRunDetail) {
  const text = JSON.stringify(after)
  for (const l of r.lines) {
    if (l.net !== r.totals.net) expect(text).not.toContain(`"${l.net}"`)
    expect(text).not.toContain(l.fullName)
  }
  // Ids are UUIDs, whose hex can hold 10 digits in a row: only what's left can be an account number.
  expect(
    text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ''),
  ).not.toMatch(/\d{10}/)
}
type Approval = { id: string; approver: { name: string } | null }

describe.skipIf(!url)('payroll runs', { timeout: 300_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraPayables
  let hr: Person
  let viHr: Person
  let phHr: Person
  let options: EmployeeOptions
  const staff: Record<string, EmployeeDetail> = {}
  let run: PayrollRunDetail
  let phBankId = ''
  const today = calendarDateIn(DEFAULT_TIME_ZONE)

  const comp = (name: string) => {
    const found = options.components.find((c) => c.name === name)
    if (!found) throw new Error(`no component ${name}`)
    return found.id
  }

  async function hire(key: string, fields: Record<string, unknown>) {
    const made = await t.rpc<EmployeeDetail & Coded>(hr.cookie, 'employees/create', {
      phone: '0803 555 0142',
      entityId: k.hospitality.id,
      propertyIds: [k.vi.id],
      department: 'rooms',
      jobTitle: 'Room attendant',
      startDate: '2024-01-01',
      engagement: 'salaried',
      stateOfResidence: 'Lagos',
      pfa: 'Stanbic IBTC Pension',
      pensionNumber: `PEN1000${key.padStart(8, '0')}`,
      bankName: 'GTBank',
      accountNumber: `01234${key.padStart(5, '0')}`,
      accountName: fields.fullName,
      idempotencyKey: newId(),
      ...fields,
    })
    if (made.status !== 200) throw new Error(`hire failed: ${JSON.stringify(made.data)}`)
    staff[key] = made.data
    return made.data
  }

  const pay = (basic: string, housing = '0', transport = '0') => [
    { componentId: comp('Basic'), amount: basic },
    ...(housing === '0' ? [] : [{ componentId: comp('Housing'), amount: housing }]),
    ...(transport === '0' ? [] : [{ componentId: comp('Transport'), amount: transport }]),
  ]

  const get = (who: Person, runId: string) => t.rpc<Run>(who.cookie, 'payrollRuns/get', { runId })
  const prepare = (who: Person, entityId: string, month: string, key = newId()) =>
    t.rpc<Run>(who.cookie, 'payrollRuns/prepare', { entityId, month, idempotencyKey: key })
  const lineOf = (r: PayrollRunDetail, staffNumber: string) => {
    const found = r.lines.find((l) => l.staffNumber === staffNumber)
    if (!found) throw new Error(`no line ${staffNumber}`)
    return found
  }
  const approvalOf = async (runId: string) => {
    const [row] = await t.db
      .select({ approvalId: payrollRuns.approvalId })
      .from(payrollRuns)
      .where(and(eq(payrollRuns.id, runId), eq(payrollRuns.organizationId, k.orgId)))
    return row?.approvalId ?? ''
  }
  const approveAs = (who: Person, id: string, pin: string) =>
    t.rpc<Approval & Coded>(who.cookie, 'approvals/approve', { id, pin })

  async function verifyAll() {
    const rules = await t.rpc<PayrollRulesView>(k.finance.cookie, 'payroll/rules', {})
    const versions = rules.data.kinds.flatMap((x) => x.versions)
    for (const r of versions.filter((x) => !x.verified)) {
      const done = await t.rpc<Coded>(k.finance.cookie, 'payroll/verifyRule', {
        ruleId: r.id,
        source: 'Checked against the Nigeria Tax Act 2025 schedule',
      })
      expect(done.status).toBe(200)
    }
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'hr_payroll', to: 'on', reason: 'Payroll tests' })
    }
    // Mark as paid is dated by today: the ledger must have reached it.
    for (const hotel of [k.vi, k.ikeja, k.ph]) await setHotel(t, hotel.id, { businessDate: today })
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
      memberId: hr.memberId,
      allProperties: true,
    })
    viHr = await person(t, k.orgId, 'Bisi Lawal', 'hr')
    await limitTo(t, k.owner, viHr, [k.vi.id])
    phHr = await person(t, k.orgId, 'Ngozi Amadi', 'hr')
    await limitTo(t, k.owner, phHr, [k.ph.id])
    options = (await t.rpc<EmployeeOptions>(hr.cookie, 'employees/options', {})).data
    // Ogun has its own PAYE bands here (a made-up version, To verify): Amaka's line names it.
    const ogun = await t.rpc<Coded>(k.finance.cookie, 'payroll/addRule', {
      kind: 'paye_bands',
      state: 'Ogun',
      effectiveFrom: '2026-01-01',
      values: {
        bands: [
          { upTo: '1000000.00', ratePercent: '0' },
          { upTo: null, ratePercent: '10' },
        ],
      },
      source: 'Test only: a state version of the bands',
    })
    expect(ogun.status).toBe(200)

    await hire('0001', {
      staffNumber: 'KH-0001',
      fullName: 'Grace Obi',
      email: 'grace.obi@kora.example',
      components: pay('150000', '60000', '30000'),
    })
    // A joiner on 11 November at two hotels, with no bank details yet.
    await hire('0002', {
      staffNumber: 'KH-0002',
      fullName: 'Peter Eko',
      propertyIds: [k.vi.id, k.ikeja.id],
      department: 'food',
      jobTitle: 'Waiter',
      startDate: '2026-11-11',
      bankName: undefined,
      accountNumber: undefined,
      accountName: undefined,
      components: pay('200000', '100000'),
    })
    // A leaver on 20 November in Ogun.
    await hire('0003', {
      staffNumber: 'KH-0003',
      fullName: 'Amaka Udeh',
      propertyIds: [k.ikeja.id],
      department: 'admin',
      jobTitle: 'Accountant',
      stateOfResidence: 'Ogun',
      pfa: 'ARM Pension',
      email: 'amaka.udeh@kora.example',
      components: pay('400000', '200000', '100000'),
    })
    await hire('0004', {
      staffNumber: 'KH-0004',
      fullName: 'Ifeanyi Okeke',
      components: pay('120000'),
    })
    await hire('0005', {
      staffNumber: 'KH-0005',
      fullName: 'Halima Bello',
      components: pay('130000'),
    })
    await hire('0006', {
      staffNumber: 'KP-0001',
      fullName: 'Ebi Douglas',
      entityId: k.phLtd.id,
      propertyIds: [k.ph.id],
      stateOfResidence: 'Rivers',
      startDate: '2026-11-01',
      components: pay('180000'),
    })
    const grace = staff['0001'] as EmployeeDetail
    const ytd = await t.rpc<Coded>(hr.cookie, 'employees/setYtd', {
      employeeId: grace.id,
      version: grace.version,
      taxYear: 2026,
      gross: '2400000.00',
      paye: '225575.00',
      pension: '192000.00',
      months: 10,
    })
    expect(ytd.status).toBe(200)
    const amaka = staff['0003'] as EmployeeDetail
    const left = await t.rpc<Coded>(hr.cookie, 'employees/markLeft', {
      employeeId: amaka.id,
      version: amaka.version,
      leftOn: '2026-11-20',
      reason: 'Resigned',
    })
    expect(left.status).toBe(200)
  })

  describe('preparing', () => {
    it('prepares once per key, with proration, rules named and totals from the lines', async () => {
      const key = newId()
      const [first, again] = await Promise.all([
        prepare(hr, k.hospitality.id, NOV, key),
        prepare(hr, k.hospitality.id, NOV, key),
      ])
      expect(first.status).toBe(200)
      expect(again.status).toBe(200)
      expect(again.data.id).toBe(first.data.id)
      run = first.data
      expect(run.status).toBe('draft')
      expect(run.periodEnd).toBe('2026-11-30')
      expect(run.totals.headcount).toBe(5)
      const peter = lineOf(run, 'KH-0002')
      expect(peter.proration).toBe('20 of 30 days')
      expect(peter.gross).toBe('200000.00')
      expect(peter.bank).toBeNull()
      expect(lineOf(run, 'KH-0003').proration).toBe('20 of 30 days')
      // Grace: year to date from Jan to Oct, so PAYE is cumulative (calc.test.ts works the sum).
      const grace = lineOf(run, 'KH-0001')
      expect(grace.paye).toBe('28182.50')
      expect(grace.deductions.map((d) => d.label)).toEqual([
        'PAYE · bands from 1 Jan 2026',
        'Pension 8%',
        'NHF 2.5% of basic',
        'Pension 10%',
        'NSITF 1%',
        'ITF 1%',
      ])
      // Amaka lives in Ogun: her PAYE names Ogun's own bands.
      const amaka = lineOf(run, 'KH-0003')
      expect(amaka.deductions.find((d) => d.code === 'paye')?.ruleState).toBe('Ogun')
      const sum = (pick: (l: (typeof run.lines)[number]) => string) =>
        run.lines.reduce((total, l) => total + Math.round(Number(pick(l)) * 100), 0) / 100
      expect(Number(run.totals.net)).toBeCloseTo(
        sum((l) => l.net),
        2,
      )
      expect(Number(run.totals.paye)).toBeCloseTo(
        sum((l) => l.paye),
        2,
      )
      expect(run.changes.since).toBeNull()
      expect(run.changes.missingBank.map((c) => c.name)).toEqual(['Peter Eko'])
      expect(run.changes.left.map((c) => c.words)).toEqual(['Left 20 Nov 2026'])
      expect(run.toVerify.length).toBeGreaterThan(0)
      const [prepared] = await auditFor(t, k.orgId, 'payroll_run.prepared', run.id)
      const text = JSON.stringify(prepared?.after)
      expect(text).toContain(run.totals.net)
      expect(text).not.toContain(grace.net)
      expect(text).not.toContain('Grace')
    })

    it('makes one run for two prepares of the same month at once', async () => {
      const [a, b] = await Promise.all([
        prepare(phHr, k.phLtd.id, NOV),
        prepare(phHr, k.phLtd.id, NOV),
      ])
      const ok = [a, b].filter((r) => r.status === 200)
      const taken = [a, b].filter((r) => r.status === 409)
      expect(ok).toHaveLength(1)
      expect(taken).toHaveLength(1)
      expect(taken[0]?.data.message).toBe('November is already prepared.')
      expect((taken[0]?.data.data as { runId?: string })?.runId).toBe(ok[0]?.data.id)
      // Discarded, the month is free again (the owner prepares it below).
      const gone = await t.rpc<Run>(phHr.cookie, 'payrollRuns/discard', {
        runId: ok[0]?.data.id,
        version: ok[0]?.data.version,
        reason: 'Prepared twice',
      })
      expect(gone.status).toBe(200)
      expect(gone.data.status).toBe('discarded')
    })

    it('refuses a month ahead and a company with no one employed', async () => {
      const [y, m] = today.slice(0, 7).split('-').map(Number) as [number, number]
      const ahead = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
      const early = await prepare(hr, k.hospitality.id, ahead)
      expect(early.status).toBe(400)
      expect(early.data.data?.code).toBe('MONTH_AHEAD')
      const none = await prepare(phHr, k.phLtd.id, OCT)
      expect(none.status).toBe(409)
      expect(none.data.message).toBe('Kora PH Ltd has no salaried employees for October.')
    })

    it('scopes runs to members who reach every hotel of the company', async () => {
      const part = await prepare(viHr, k.hospitality.id, OCT)
      expect(part.status).toBe(403)
      expect(part.data.data?.code).toBe('ALL_HOTELS_NEEDED')
      expect((await get(viHr, run.id)).data.data?.code).toBe('ALL_HOTELS_NEEDED')
      expect((await get(phHr, run.id)).status).toBe(404)
      expect((await get(k.frontDesk, run.id)).status).toBe(403)
      expect((await get(k.other, run.id)).status).toBe(404)
      const theirs = await t.rpc<Coded>(k.other.cookie, 'payrollRuns/recalculate', {
        runId: run.id,
        version: run.version,
      })
      expect(theirs.status).toBe(404)
      for (const [path, input] of [
        ['payrollRuns/submit', { runId: run.id, version: run.version, idempotencyKey: newId() }],
        ['payrollRuns/bankSchedule', { runId: run.id }],
        [
          'payrollRuns/markPaid',
          {
            runId: run.id,
            version: run.version,
            paidOn: today,
            bankAccountId: k.bankId,
            idempotencyKey: newId(),
          },
        ],
      ] as const) {
        expect((await t.rpc<Coded>(k.other.cookie, path, input)).status).toBe(404)
      }
      // A draft has no payslips yet: its figures may still change.
      const draftSlip = await t.rpc<Coded>(hr.cookie, 'payrollRuns/payslip', {
        runId: run.id,
        lineId: run.lines[0]?.id,
      })
      expect(draftSlip.data.data?.code).toBe('RUN_LOCKED')
      const pdf = await t.rpc<Coded>(k.other.cookie, 'payrollRuns/payslipPdf', {
        runId: run.id,
        lineId: run.lines[0]?.id,
      })
      expect(pdf.status).toBe(404)
      const list = await t.rpc<PayrollRunList>(hr.cookie, 'payrollRuns/list', {
        propertyId: k.vi.id,
      })
      expect(list.data.items.map((r) => r.id)).toEqual([run.id])
      expect(list.data.next?.words).toBe('Prepare December')
    })
  })

  describe('one-off lines', () => {
    it('refuses a net below zero and ₦0.00, and adds and removes a line idempotently', async () => {
      const peter = lineOf(run, 'KH-0002')
      const line = (extra: Record<string, unknown>) =>
        t.rpc<Run>(hr.cookie, 'payrollRuns/addLine', {
          runId: run.id,
          version: run.version,
          employeeId: peter.employeeId,
          kind: 'deduction',
          label: 'Salary advance',
          amount: '5000.00',
          reason: 'Advance on 15 Nov',
          idempotencyKey: newId(),
          ...extra,
        })
      const below = await line({ amount: '9999999.00' })
      expect(below.status).toBe(409)
      expect(below.data.message).toBe('Net pay for Peter Eko would be below zero.')
      expect((await line({ amount: '0.004' })).status).toBe(400)
      const key = newId()
      const [added, replay] = await Promise.all([
        line({ kind: 'addition', label: 'Overtime', amount: '10000', idempotencyKey: key }),
        line({ kind: 'addition', label: 'Overtime', amount: '10000', idempotencyKey: key }),
      ])
      expect(added.status).toBe(200)
      expect(replay.status).toBe(200)
      expect(added.data.adjustments).toHaveLength(1)
      expect(lineOf(added.data, 'KH-0002').additions).toBe('10000.00')
      expect((await line({})).data.data?.code).toBe('RUN_CHANGED')
      const [event] = await auditFor(t, k.orgId, 'payroll_run.line_added', run.id)
      expect(event?.reason).toBe('Advance on 15 Nov')
      const removed = await t.rpc<Run>(hr.cookie, 'payrollRuns/removeLine', {
        runId: run.id,
        version: added.data.version,
        adjustmentId: added.data.adjustments[0]?.id,
      })
      expect(removed.status).toBe(200)
      expect(lineOf(removed.data, 'KH-0002').additions).toBe('0.00')
      run = removed.data
    })
  })

  describe('approval', () => {
    it('asks finance (not the last changer), refuses To verify rules, then approves once', async () => {
      // Kunle recalculates, so he last changed it: the owner is asked instead.
      const recalc = await t.rpc<Run>(k.finance.cookie, 'payrollRuns/recalculate', {
        runId: run.id,
        version: run.version,
      })
      expect(recalc.data.changedByName).toBe('Kunle Ade')
      const sent = await t.rpc<Run>(hr.cookie, 'payrollRuns/submit', {
        runId: run.id,
        version: recalc.data.version,
        idempotencyKey: newId(),
      })
      expect(sent.status).toBe(200)
      expect(sent.data.status).toBe('reviewed')
      expect(sent.data.approval?.approverName).toBe('Adaeze Okafor')
      // Adaeze sends it back so Kunle can approve a version he didn't change.
      const back = await t.rpc<Coded>(k.owner.cookie, 'approvals/decline', {
        id: await approvalOf(run.id),
        comment: 'Let Kunle approve this one',
      })
      expect(back.status).toBe(200)
      const draft = (await get(hr, run.id)).data
      expect(draft.status).toBe('draft')
      expect(draft.sentBack).toEqual({
        byName: 'Adaeze Okafor',
        reason: 'Let Kunle approve this one',
      })
      expect(await auditFor(t, k.orgId, 'payroll_run.sent_back', run.id)).toHaveLength(1)
      const yetunde = await t.rpc<Run>(hr.cookie, 'payrollRuns/recalculate', {
        runId: run.id,
        version: draft.version,
      })
      const again = await t.rpc<Run>(hr.cookie, 'payrollRuns/submit', {
        runId: run.id,
        version: yetunde.data.version,
        idempotencyKey: newId(),
      })
      expect(again.data.approval?.approverName).toBe('Kunle Ade')
      for (const action of ['payroll_run.recalculated', 'payroll_run.submitted']) {
        const events = await auditFor(t, k.orgId, action, run.id)
        expect(events.length).toBeGreaterThan(0)
        for (const e of events) totalsOnly(e.after, again.data)
      }
      const approvalId = await approvalOf(run.id)
      const blocked = await approveAs(k.finance, approvalId, PINS.kunle)
      expect(blocked.status).toBe(409)
      expect(blocked.data.message).toMatch(
        /^Check the pay rules first: PAYE bands for Ogun are To verify\./,
      )
      expect(blocked.data.message).toContain('PAYE bands are To verify.')
      await verifyAll()
      const [a, b] = await Promise.all([
        approveAs(k.finance, approvalId, PINS.kunle),
        approveAs(k.finance, approvalId, PINS.kunle),
      ])
      expect([a.status, b.status].filter((s) => s === 200)).toHaveLength(1)
      run = (await get(hr, run.id)).data
      expect(run.status).toBe('approved')
      expect(run.approvedByName).toBe('Kunle Ade')
      expect(run.selfApproved).toBe(false)
      expect(run.journalNumber).not.toBeNull()
      const approved = await auditFor(t, k.orgId, 'payroll_run.approved', run.id)
      expect(approved).toHaveLength(1)
      totalsOnly(approved[0]?.after, run)
    })

    it('locks an approved run, in the service and the database', async () => {
      const recalc = await t.rpc<Coded>(hr.cookie, 'payrollRuns/recalculate', {
        runId: run.id,
        version: run.version,
      })
      expect(recalc.status).toBe(409)
      expect(recalc.data.data?.code).toBe('RUN_LOCKED')
      await expect(
        t.db.update(payrollRunLines).set({ net: '1.00' }).where(eq(payrollRunLines.runId, run.id)),
      ).rejects.toThrow()
      await expect(
        t.db.update(payrollRuns).set({ net: '1.00' }).where(eq(payrollRuns.id, run.id)),
      ).rejects.toThrow()
    })

    it('posts a balanced journal on the month end, salaries split by hotel', async () => {
      const [row] = await t.db
        .select({ journalId: payrollRuns.journalId })
        .from(payrollRuns)
        .where(eq(payrollRuns.id, run.id))
      const journal = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
        id: row?.journalId,
      })
      expect(journal.status).toBe(200)
      expect(journal.data.date).toBe('2026-11-30')
      expect(journal.data.source).toBe('payroll')
      const lines = journal.data.lines
      const debit = lines.reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0)
      const credit = lines.reduce((s, l) => s + Math.round(Number(l.credit) * 100), 0)
      expect(debit).toBe(credit)
      const salaries = lines.filter((l) => l.accountNumber === '6010')
      expect(new Set(salaries.map((l) => l.propertyId))).toEqual(new Set([k.vi.id, k.ikeja.id]))
      const net = lines.find((l) => l.accountNumber === '2170')
      expect(net?.credit).toBe(run.totals.net)
    })

    it('writes the remittance rows on Remittances, never filed or unfiled there', async () => {
      const month = await t.rpc<TaxMonthView>(k.finance.cookie, 'tax/month', {
        entityId: k.hospitality.id,
        month: NOV,
      })
      expect(month.status).toBe(200)
      const payroll = month.data.returns.filter((r) => r.notes.includes('From payroll'))
      expect(payroll.map((r) => r.label)).toEqual([
        'PAYE · Lagos',
        'PAYE · Ogun',
        'Pension · ARM Pension',
        'Pension · Stanbic IBTC Pension',
        'NHF',
        'NSITF',
        'ITF',
      ])
      const paye = payroll
        .filter((r) => r.kind === 'paye')
        .reduce((s, r) => s + Math.round(Number(r.filed?.figures.toPay) * 100), 0)
      expect(paye / 100).toBeCloseTo(Number(run.totals.paye), 2)
      const card = payroll[0]
      expect(card?.can).toEqual({ file: false, unfile: false, pay: true })
      const unfile = await t.rpc<Coded>(k.finance.cookie, 'tax/unfile', {
        returnId: card?.filed?.returnId,
        reason: 'Trying to change it',
        idempotencyKey: newId(),
      })
      expect(unfile.data.data?.code).toBe('TAX_FROM_PAYROLL')
      const rows = await t.db
        .select({ id: taxReturns.id })
        .from(taxReturns)
        .where(and(eq(taxReturns.organizationId, k.orgId), eq(taxReturns.payrollRunId, run.id)))
      expect(rows).toHaveLength(7)
    })
  })

  describe('paying', () => {
    it('leaves missing bank details off the bank schedule', async () => {
      const file = await t.rpc<PayrollFile>(k.finance.cookie, 'payrollRuns/bankSchedule', {
        runId: run.id,
      })
      expect(file.status).toBe(200)
      const rows = readXlsx(Buffer.from(file.data.base64, 'base64'))
      expect(rows[0]).toEqual([
        'Employee',
        'Bank',
        'Account number',
        'Account name',
        'Net amount',
        'Narration',
      ])
      const names = rows.slice(1).map((r) => r[0])
      expect(names.slice(0, 4)).toEqual([
        'Grace Obi',
        'Amaka Udeh',
        'Ifeanyi Okeke',
        'Halima Bello',
      ])
      expect(rows[1]?.[5]).toBe('Salary Nov 2026')
      const held = rows.findIndex((r) => r[0] === 'Not on this schedule')
      expect(rows[held + 2]?.[0]).toBe('Peter Eko')
      expect(
        (await t.rpc<Coded>(hr.cookie, 'payrollRuns/bankSchedule', { runId: run.id })).status,
      ).toBe(403)
      const [exported] = await auditFor(t, k.orgId, 'payroll_run.exported', run.id)
      expect(exported?.after).toEqual({ file: 'bank_schedule', month: NOV })
      const remit = await t.rpc<PayrollFile>(k.finance.cookie, 'payrollRuns/remittanceSchedules', {
        runId: run.id,
      })
      expect(remit.status).toBe(200)
    })

    it('marks paid once: Dr net pay payable, Cr the bank, and emails each payslip once', async () => {
      const before = t.email.sent.length
      const early = await t.rpc<Coded>(k.finance.cookie, 'payrollRuns/markPaid', {
        runId: run.id,
        version: run.version,
        paidOn: '2026-11-30',
        bankAccountId: k.bankId,
        idempotencyKey: newId(),
      })
      expect(early.status).toBe(400)
      expect(early.data.data?.code).toBe('PAID_BEFORE_APPROVAL')
      const attempt = (who: Person, extra: Record<string, unknown>) =>
        t.rpc<Coded>(who.cookie, 'payrollRuns/markPaid', {
          runId: run.id,
          version: run.version,
          paidOn: today,
          bankAccountId: k.bankId,
          idempotencyKey: newId(),
          ...extra,
        })
      expect((await attempt(hr, {})).status).toBe(403)
      // Another company's account, and an archived one of this company, aren't for this run.
      const phBank = await t.rpc<{ id: string } & Coded>(k.finance.cookie, 'bankAccounts/create', {
        propertyId: k.ph.id,
        bankName: 'Access Bank',
        accountNumber: '1098765432',
        accountName: 'Kora PH Ltd',
        currency: 'NGN',
        guestTransfer: false,
        reason: 'PH operating account',
      })
      expect(phBank.status).toBe(200)
      phBankId = phBank.data.id
      expect((await attempt(k.finance, { bankAccountId: phBankId })).data.data?.code).toBe(
        'BANK_NOT_FOUND',
      )
      const old = await t.rpc<{ id: string } & Coded>(k.finance.cookie, 'bankAccounts/create', {
        propertyId: k.vi.id,
        bankName: 'GTBank',
        accountNumber: '1011112222',
        accountName: 'Kora Hospitality Ltd',
        currency: 'NGN',
        guestTransfer: false,
        reason: 'Old account',
      })
      const archived = await t.rpc<Coded>(k.finance.cookie, 'bankAccounts/archive', {
        propertyId: k.vi.id,
        id: old.data.id,
        reason: 'Closed',
      })
      expect(archived.status).toBe(200)
      expect((await attempt(k.finance, { bankAccountId: old.data.id })).data.data?.code).toBe(
        'BANK_NOT_FOUND',
      )
      const key = newId()
      const input = {
        runId: run.id,
        version: run.version,
        paidOn: today,
        bankAccountId: k.bankId,
        idempotencyKey: key,
      }
      const paid = await t.rpc<Run>(k.finance.cookie, 'payrollRuns/markPaid', input)
      expect(paid.status).toBe(200)
      expect(paid.data.status).toBe('paid')
      const replay = await t.rpc<Run>(k.finance.cookie, 'payrollRuns/markPaid', input)
      expect(replay.status).toBe(200)
      expect(replay.data.paid).toEqual(paid.data.paid)
      // A second Mark as paid with another key is refused: the run moved on.
      const twice = await attempt(k.finance, {})
      expect(twice.status).toBe(409)
      expect(await auditFor(t, k.orgId, 'payroll_run.paid', run.id)).toHaveLength(1)
      const withBank = paid.data.lines.filter((l) => l.bank)
      const expected = withBank.reduce((s, l) => s + Math.round(Number(l.net) * 100), 0) / 100
      expect(Number(paid.data.paid?.amount)).toBeCloseTo(expected, 2)
      expect(paid.data.held.count).toBe(1)
      const [row] = await t.db
        .select({ journalId: payrollRuns.paidJournalId })
        .from(payrollRuns)
        .where(eq(payrollRuns.id, run.id))
      const journal = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
        id: row?.journalId,
      })
      expect(journal.data.lines.map((l) => [l.accountNumber, l.debit, l.credit])).toEqual([
        ['2170', paid.data.paid?.amount, '0.00'],
        ['1110', '0.00', paid.data.paid?.amount],
      ])
      const mails = t.email.sent.slice(before)
      expect(mails.map((m) => m.to).sort()).toEqual([
        'amaka.udeh@kora.example',
        'grace.obi@kora.example',
      ])
      expect(mails[0]?.attachments?.[0]?.filename).toMatch(/^Payslip KH-000\d November 2026\.pdf$/)
      const logged = await t.db
        .select()
        .from(payslipEmails)
        .where(and(eq(payslipEmails.runId, run.id), eq(payslipEmails.organizationId, k.orgId)))
      expect(logged.map((l) => l.status)).toEqual(['sent', 'sent'])
      // The job again for a sent row sends nothing.
      expect(await sendPayslip({ db: t.db, email: t.email }, logged[0]?.id ?? '')).toBe('sent')
      expect(t.email.sent.length).toBe(before + 2)
      expect(await auditFor(t, k.orgId, 'payslip.sent', run.id)).toHaveLength(2)
      const [event] = await auditFor(t, k.orgId, 'payroll_run.paid', run.id)
      totalsOnly(event?.after, paid.data)
      const [exported] = await auditFor(t, k.orgId, 'payroll_run.exported', run.id)
      totalsOnly(exported?.after, paid.data)
    })

    it('never sends a ZeptoMail payslip again after a worker died mid-send', async () => {
      const [row] = await t.db
        .select()
        .from(payslipEmails)
        .where(and(eq(payslipEmails.runId, run.id), eq(payslipEmails.organizationId, k.orgId)))
      if (!row) throw new Error('no payslip email')
      const before = t.email.sent.length
      t.email.idempotent = false
      try {
        await t.db
          .update(payslipEmails)
          .set({ status: 'queued', sendingAt: new Date(Date.now() - 3 * 60_000) })
          .where(eq(payslipEmails.id, row.id))
        expect(await sendPayslip({ db: t.db, email: t.email }, row.id)).toBe('failed')
        const [after] = await t.db.select().from(payslipEmails).where(eq(payslipEmails.id, row.id))
        expect(after).toMatchObject({ reason: CHECK_BEFORE_RESENDING, sendingAt: null })
        expect(t.email.sent.length).toBe(before)
      } finally {
        t.email.idempotent = true
        await t.db
          .update(payslipEmails)
          .set({ status: row.status, reason: row.reason, failedAt: row.failedAt })
          .where(eq(payslipEmails.id, row.id))
      }
    })

    it('draws a payslip with each deduction and its rate, and prints the others', async () => {
      const grace = lineOf(run, 'KH-0001')
      const slip = await t.rpc<PayslipData>(hr.cookie, 'payrollRuns/payslip', {
        runId: run.id,
        lineId: grace.id,
      })
      expect(slip.data.deductions.map((d) => d.label)).toEqual([
        'PAYE · bands from 1 Jan 2026',
        'Pension 8%',
        'NHF 2.5% of basic',
      ])
      expect(slip.data.employer.map((d) => d.label)).toEqual(['Pension 10%', 'NSITF 1%', 'ITF 1%'])
      expect(slip.data.employee.bank).toBe('GTBank ••••0001')
      const printed = await t.rpc<PayrollFile>(hr.cookie, 'payrollRuns/printPayslips', {
        runId: run.id,
      })
      expect(printed.data.base64.startsWith('JVBER')).toBe(true)
      const [event] = await auditFor(t, k.orgId, 'payslip.printed', run.id)
      expect(event?.after).toEqual({ month: NOV, count: 3 })
    })
  })

  describe('owner skips approval', () => {
    it('approves the owner’s own run at once, self-approved, on her report once', async () => {
      const prepared = await prepare(k.owner, k.phLtd.id, NOV)
      expect(prepared.status).toBe(200)
      const sent = await t.rpc<Run>(k.owner.cookie, 'payrollRuns/submit', {
        runId: prepared.data.id,
        version: prepared.data.version,
        idempotencyKey: newId(),
      })
      expect(sent.status).toBe(200)
      expect(sent.data.status).toBe('approved')
      expect(sent.data.selfApproved).toBe(true)
      expect(sent.data.approvedByName).toBe('Adaeze Okafor')
      const groups = await companyExceptionsOf(t.db, k.orgId, k.phLtd.id, {
        after: null,
        upTo: new Date(),
      })
      const mine = groups.find((g) => g.type === 'owner_self_approved')
      expect(mine?.items).toHaveLength(1)
      expect(mine?.items[0]?.title).toBe('Payroll run · November 2026 · Kora PH Ltd')
      expect(mine?.items[0]?.amount).toBe(sent.data.totals.net)
      expect(mine?.items[0]?.approvedBy).toBeNull()
    })
  })

  describe('later months', () => {
    let dec: PayrollRunDetail

    it('races Send for approval and Discard once, and never lets the preparer approve', async () => {
      const kunle = await prepare(k.finance, k.hospitality.id, DEC)
      expect(kunle.status).toBe(200)
      const [sent, gone] = await Promise.all([
        t.rpc<Run>(k.finance.cookie, 'payrollRuns/submit', {
          runId: kunle.data.id,
          version: kunle.data.version,
          idempotencyKey: newId(),
        }),
        t.rpc<Run>(k.finance.cookie, 'payrollRuns/discard', {
          runId: kunle.data.id,
          version: kunle.data.version,
          reason: 'Racing the send',
        }),
      ])
      expect([sent.status, gone.status].sort()).toEqual([200, 409])
      let current = (await get(k.finance, kunle.data.id)).data
      if (current.status === 'discarded') {
        const again = await prepare(k.finance, k.hospitality.id, DEC)
        current = (
          await t.rpc<Run>(k.finance.cookie, 'payrollRuns/submit', {
            runId: again.data.id,
            version: again.data.version,
            idempotencyKey: newId(),
          })
        ).data
      }
      expect(current.status).toBe('reviewed')
      expect(current.approval?.approverName).toBe('Adaeze Okafor')
      dec = current
      const count = await t.db.execute<{ n: number }>(
        sql`select count(*)::int as n from approvals where organization_id = ${k.orgId}::uuid
          and kind = 'payroll_run' and approver_member_id = ${k.finance.memberId}::uuid
          and action_key = ${dec.id}`,
      )
      expect(count.rows[0]?.n).toBe(0)
    })

    it('approves months in order: never past an open earlier month or an approved later one', async () => {
      const oct = await prepare(hr, k.hospitality.id, OCT)
      expect(oct.status).toBe(200)
      const blocked = await approveAs(k.owner, await approvalOf(dec.id), PINS.owner)
      expect(blocked.status).toBe(409)
      expect(blocked.data.message).toBe('Approve October first.')
      const late = await t.rpc<Coded>(hr.cookie, 'payrollRuns/submit', {
        runId: oct.data.id,
        version: oct.data.version,
        idempotencyKey: newId(),
      })
      expect(late.status).toBe(409)
      expect(late.data.message).toBe(
        'November is already approved. Put corrections in the next run.',
      )
      const gone = await t.rpc<Run>(hr.cookie, 'payrollRuns/discard', {
        runId: oct.data.id,
        version: oct.data.version,
        reason: 'October was paid before Vento',
      })
      expect(gone.status).toBe(200)
    })

    it('asks to recalculate when earlier pay or the pay rules changed since the lines', async () => {
      const graceId = (staff['0001'] as EmployeeDetail).id
      const grace = (
        await t.rpc<EmployeeDetail>(hr.cookie, 'employees/get', { employeeId: graceId })
      ).data
      const ytd = (paye: string, version: number) =>
        t.rpc<EmployeeDetail & Coded>(hr.cookie, 'employees/setYtd', {
          employeeId: graceId,
          version,
          taxYear: 2026,
          gross: '2400000.00',
          paye,
          pension: '192000.00',
          months: 10,
        })
      const changed = await ytd('230000.00', grace.version)
      expect(changed.status).toBe(200)
      const approvalId = await approvalOf(dec.id)
      const stale = await approveAs(k.owner, approvalId, PINS.owner)
      expect(stale.status).toBe(409)
      expect(stale.data.message).toBe('Recalculate first: an earlier run or year to date changed.')
      expect((await ytd('225575.00', changed.data.version)).status).toBe(200)
      const rule = await t.rpc<Coded>(k.finance.cookie, 'payroll/addRule', {
        kind: 'nsitf',
        state: null,
        effectiveFrom: '2026-12-01',
        values: { employerPercent: '1' },
        source: 'Test only: a new version',
      })
      expect(rule.status).toBe(200)
      const rules = await approveAs(k.owner, approvalId, PINS.owner)
      expect(rules.status).toBe(409)
      expect(rules.data.message).toBe('Recalculate first: the pay rules changed.')
      expect((await get(hr, dec.id)).data.status).toBe('reviewed')
      await verifyAll()
    })

    it('posts the paid journal only when the approval journal was posted', async () => {
      const accounts = await accountsOf(t, k.finance, k.phLtd.id)
      const mapped = await t.rpc<Coded>(k.finance.cookie, 'ledger/setMapping', {
        entityId: k.phLtd.id,
        kind: 'bank_account',
        key: phBankId,
        accountId: accounts.byNumber('1110').id,
      })
      expect(mapped.status).toBe(200)
      const list = await t.rpc<PayrollRunList>(k.owner.cookie, 'payrollRuns/list', {
        propertyId: k.ph.id,
      })
      const nov = list.data.items.find((r) => r.month === NOV)
      const novRun = (await get(k.owner, nov?.id ?? '')).data
      expect(novRun.journalNumber).not.toBeNull()
      // Finance off when paying, on when approved: the paid journal still follows.
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'off', reason: 'Test' })
      const paidNov = await t.rpc<Run>(k.owner.cookie, 'payrollRuns/markPaid', {
        runId: novRun.id,
        version: novRun.version,
        paidOn: today,
        bankAccountId: phBankId,
        idempotencyKey: newId(),
      })
      expect(paidNov.status).toBe(200)
      expect(paidNov.data.paidJournalNumber).not.toBeNull()
      // December approved with finance off (a new starter, and Ebi with nothing to pay)...
      await hire('0007', {
        staffNumber: 'KP-0002',
        fullName: 'Tari Briggs',
        entityId: k.phLtd.id,
        propertyIds: [k.ph.id],
        stateOfResidence: 'Rivers',
        startDate: '2026-12-01',
        components: pay('150000'),
      })
      const decRun = (await prepare(k.owner, k.phLtd.id, DEC)).data
      const ebi = lineOf(decRun, 'KP-0001')
      const zeroed = await t.rpc<Run>(k.owner.cookie, 'payrollRuns/addLine', {
        runId: decRun.id,
        version: decRun.version,
        employeeId: ebi.employeeId,
        kind: 'deduction',
        label: 'Advance repaid',
        amount: ebi.net,
        reason: 'Repays the whole advance',
        idempotencyKey: newId(),
      })
      expect(lineOf(zeroed.data, 'KP-0001').net).toBe('0.00')
      const approved = await t.rpc<Run>(k.owner.cookie, 'payrollRuns/submit', {
        runId: decRun.id,
        version: zeroed.data.version,
        idempotencyKey: newId(),
      })
      expect(approved.data.status).toBe('approved')
      expect(approved.data.journalNumber).toBeNull()
      expect(approved.data.held.count).toBe(1)
      const file = await t.rpc<PayrollFile>(k.owner.cookie, 'payrollRuns/bankSchedule', {
        runId: decRun.id,
      })
      const rows = readXlsx(Buffer.from(file.data.base64, 'base64'))
      expect(rows[1]?.[0]).toBe('Tari Briggs')
      const held = rows.findIndex((r) => r[0] === 'Not on this schedule')
      expect(rows[held + 2]?.slice(0, 1)).toEqual(['Ebi Douglas'])
      expect(rows[held + 2]?.[3]).toBe('Nothing to pay')
      // ...and paid with finance back on: no paid journal, as there was none on approval.
      await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Test' })
      const paidDec = await t.rpc<Run>(k.owner.cookie, 'payrollRuns/markPaid', {
        runId: decRun.id,
        version: approved.data.version,
        paidOn: today,
        bankAccountId: phBankId,
        idempotencyKey: newId(),
      })
      expect(paidDec.status).toBe(200)
      expect(paidDec.data.paidJournalNumber).toBeNull()
      expect(paidDec.data.paid?.amount).toBe(lineOf(paidDec.data, 'KP-0002').net)
    })
  })
})
