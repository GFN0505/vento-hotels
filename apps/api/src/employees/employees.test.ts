// Stage 5 brick 12 (docs/specs/stage-5-employees.md, "Tests"): add, edit, leave and archive; dated
// pay that never edits history; pay and bank hidden without `employee.pay_view` and masked in audit;
// the bank change as employee_bank_changed, only for an active employee and never at creation;
// the member link once per group; statutory rule versions and their check; the import with year to
// date, a duplicate staff number, undo and a replay; property scoping and another group (404 on reads
// and changes); two changes at once; the switch and a PIN session.
import {
  type DataImportJob,
  type EmployeeDetail,
  type EmployeeList,
  type EmployeeOptions,
  newId,
  type PayrollRule,
  type PayrollRulesView,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { employeePay, employees } from '../db/schema/employees.ts'
import { leaveBroughtIn } from '../db/schema/leave.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFinance, koraFinance } from '../finance/testing.ts'
import type { Coded } from '../payables/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const YETUNDE_PIN = '5814'

type Emp = EmployeeDetail & Coded

describe.skipIf(!url)('employees', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraFinance
  let hr: Person
  let viHr: Person
  let options: EmployeeOptions
  let staffCount = 0

  const comp = (name: string) => {
    const found = options.components.find((c) => c.name === name)
    if (!found) throw new Error(`no component ${name}`)
    return found.id
  }
  const nextStaff = () => `KT-${String(++staffCount).padStart(4, '0')}`

  async function add(
    who: Person,
    extra: Record<string, unknown> = {},
  ): Promise<{ status: number; data: Emp }> {
    return t.rpc<Emp>(who.cookie, 'employees/create', {
      staffNumber: nextStaff(),
      fullName: 'Grace Obi',
      phone: '0803 555 0142',
      entityId: k.hospitality.id,
      propertyIds: [k.vi.id],
      department: 'rooms',
      jobTitle: 'Room attendant',
      startDate: '2025-10-10',
      engagement: 'salaried',
      components: [
        { componentId: comp('Basic'), amount: '95,000.00' },
        { componentId: comp('Housing'), amount: '40000' },
      ],
      bankName: 'GTBank',
      accountNumber: '0123454471',
      accountName: 'Grace Obi',
      pensionNumber: 'PEN100012345678',
      taxId: '21847390-0001',
      idempotencyKey: newId(),
      ...extra,
    })
  }
  const get = (who: Person, employeeId: string) =>
    t.rpc<Emp>(who.cookie, 'employees/get', { employeeId })

  beforeAll(async () => {
    k = await koraFinance(t)
    await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'on', reason: 'HR tests' })
    await switchFeature(t.db, k.otherOrgId, { feature: 'hr_payroll', to: 'on', reason: 'HR tests' })
    hr = await person(t, k.orgId, 'Yetunde Ogunleye', 'hr')
    await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
      memberId: hr.memberId,
      allProperties: true,
    })
    viHr = await person(t, k.orgId, 'Bisi Lawal', 'hr')
    await limitTo(t, k.owner, viHr, [k.vi.id])
    const opened = await t.rpc<EmployeeOptions>(hr.cookie, 'employees/options', {})
    expect(opened.status).toBe(200)
    options = opened.data
  })

  describe('adding and reading', () => {
    it('adds an employee with pay from the start date, idempotently', async () => {
      const key = newId()
      const [first, again] = await Promise.all([
        add(hr, { idempotencyKey: key, staffNumber: 'KT-0900' }),
        add(hr, { idempotencyKey: key, staffNumber: 'KT-0900' }),
      ])
      expect(first.status).toBe(200)
      expect(again.status).toBe(200)
      expect(again.data.id).toBe(first.data.id)
      expect(first.data.pay?.components.map((c) => [c.name, c.amount, c.effectiveFrom])).toEqual(
        expect.arrayContaining([
          ['Basic', '95000.00', '2025-10-10'],
          ['Housing', '40000.00', '2025-10-10'],
        ]),
      )
      expect(first.data.bankMasked).toEqual({ bankName: 'GTBank', last4: '4471' })
      const [created] = await auditFor(t, k.orgId, 'employee.created', first.data.id)
      const after = JSON.stringify(created?.after)
      expect(after).not.toContain('0123454471')
      expect(after).not.toContain('PEN100012345678')
      expect(after).not.toContain('21847390')
      expect(after).toContain('4471')
      // A new employee's bank is no bank change.
      expect(await auditFor(t, k.orgId, 'employee.bank_changed', first.data.id)).toHaveLength(0)
    })

    it('refuses a taken staff number, ₦0.00 pay and hotels of another company', async () => {
      const first = await add(hr)
      const taken = await add(hr, { staffNumber: first.data.staffNumber.toLowerCase() })
      expect(taken.status).toBe(409)
      expect(taken.data.message).toBe(`Staff number ${first.data.staffNumber} is taken.`)
      const zero = await add(hr, { components: [{ componentId: comp('Basic'), amount: '0.004' }] })
      expect(zero.status).toBe(400)
      const casualZero = await add(hr, { engagement: 'casual', dailyRate: '0.00', components: [] })
      expect(casualZero.status).toBe(400)
      const wrong = await add(hr, { propertyIds: [k.ph.id] })
      expect(wrong.status).toBe(400)
      expect(wrong.data.message).toBe('Pick hotels of Kora Hospitality Ltd.')
      const foreign = await add(hr, { propertyIds: [k.otherHotel.id] })
      expect(foreign.data.message).toBe('Pick hotels of Kora Hospitality Ltd.')
    })

    it('hides pay and statutory numbers without employee.pay_view', async () => {
      const made = await add(hr)
      // A GM reads nothing until the owner gives the role employee.manage (no pay rights).
      expect((await get(k.gm, made.data.id)).status).toBe(403)
      const granted = await t.rpc(k.owner.cookie, 'permissions/set', {
        role: 'general_manager',
        permission: 'employee.manage',
        allowed: true,
        reason: 'GMs keep their staff list',
      })
      expect(granted.status).toBe(200)
      try {
        const seen = await get(k.gm, made.data.id)
        expect(seen.status).toBe(200)
        expect(seen.data.pay).toBeNull()
        expect(seen.data.bankMasked).toEqual({ bankName: 'GTBank', last4: '4471' })
        expect(seen.data.onFile).toEqual({ taxId: true, pension: true, nhf: false })
        // D54: the phone is masked; Show gives it to any reader, the account only with pay rights.
        expect(seen.data.maskedPhone).toBe('+234 803 ••• 0142')
        const phone = await t.rpc<{ value: string }>(k.gm.cookie, 'employees/reveal', {
          employeeId: made.data.id,
          which: 'phone',
        })
        expect(phone.status).toBe(200)
        expect(phone.data.value).toBe('+2348035550142')
        const account = await t.rpc(k.gm.cookie, 'employees/reveal', {
          employeeId: made.data.id,
          which: 'account',
        })
        expect(account.status).toBe(403)
        expect(await auditFor(t, k.orgId, 'employee.bank_viewed', made.data.id)).toHaveLength(0)
        const [looked] = await auditFor(t, k.orgId, 'employee.phone_viewed', made.data.id)
        expect(looked?.actorMemberId).toBe(k.gm.memberId)
        expect(JSON.stringify(looked?.after)).not.toContain('8035550142')
        const listed = await t.rpc<EmployeeList>(k.gm.cookie, 'employees/list', {})
        expect(listed.data.items.some((r) => r.id === made.data.id)).toBe(true)
        for (const shown of [JSON.stringify(seen.data), JSON.stringify(listed.data)]) {
          expect(shown).not.toContain('0123454471')
          expect(shown).not.toContain('21847390')
          expect(shown).not.toContain('PEN100012345678')
        }
        // Managing without pay rights: no pay or bank in a new employee, no bank change.
        expect((await add(k.gm)).status).toBe(403)
        const ok = await add(k.gm, {
          components: [],
          bankName: '',
          accountNumber: '',
          accountName: '',
          pensionNumber: '',
          taxId: '',
        })
        expect(ok.status).toBe(200)
        const bank = await t.rpc(k.gm.cookie, 'employees/changeBank', {
          employeeId: made.data.id,
          version: made.data.version,
          bankName: 'Access Bank',
          accountNumber: '0987654321',
          accountName: 'Grace Obi',
          reason: 'New account',
        })
        expect(bank.status).toBe(403)
      } finally {
        await t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'general_manager',
          permission: 'employee.manage',
          allowed: false,
          reason: 'Back to the default',
        })
      }
      // Finance sees pay but doesn't change employees.
      const finance = await get(k.finance, made.data.id)
      // Pay readers get the last 4 digits too (D54); the whole number is behind Show.
      expect(finance.data.pay?.bank).toEqual({
        bankName: 'GTBank',
        last4: '4471',
        accountName: 'Grace Obi',
      })
      expect(JSON.stringify(finance.data)).not.toContain('0123454471')
      const pay = await t.rpc(k.finance.cookie, 'employees/changeBank', {
        employeeId: made.data.id,
        version: made.data.version,
        bankName: 'Access Bank',
        accountNumber: '0987654321',
        accountName: 'Grace Obi',
        reason: 'New account',
      })
      expect(pay.status).toBe(403)
    })

    it('lists with the missing-bank count and headcount by hotel', async () => {
      await add(hr, { bankName: '', accountNumber: '', accountName: '', fullName: 'Sani Musa' })
      const list = await t.rpc<EmployeeList>(hr.cookie, 'employees/list', { propertyId: k.vi.id })
      expect(list.status).toBe(200)
      expect(list.data.missingBank).toBeGreaterThanOrEqual(1)
      expect(list.data.headcount.find((h) => h.propertyId === k.vi.id)?.count).toBe(list.data.total)
      const missing = await t.rpc<EmployeeList>(hr.cookie, 'employees/list', {
        missingBank: true,
      })
      expect(missing.data.items.every((r) => r.missingBank)).toBe(true)
      expect(missing.data.items.some((r) => r.fullName === 'Sani Musa')).toBe(true)
    })
  })

  describe('masked details and Show (D54)', () => {
    it('masks the phone and account, and Show returns them, uncached and audited', async () => {
      const made = await add(hr)
      expect(made.data.maskedPhone).toBe('+234 803 ••• 0142')
      expect(made.data.pay?.bank?.last4).toBe('4471')
      expect(JSON.stringify(made.data)).not.toContain('0123454471')
      expect(JSON.stringify(made.data)).not.toContain('8035550142')
      const response = await t.call('/rpc/employees/reveal', {
        cookie: hr.cookie,
        body: { json: { employeeId: made.data.id, which: 'account' } },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(((await response.json()) as { json: { value: string } }).json.value).toBe('0123454471')
      const [event] = await auditFor(t, k.orgId, 'employee.bank_viewed', made.data.id)
      expect(event?.actorMemberId).toBe(hr.memberId)
      expect(event?.after).toMatchObject({ bankName: 'GTBank', last4: '4471' })
      expect(JSON.stringify(event?.after)).not.toContain('0123454471')
    })

    it('answers not found to another hotel and another group, recording nothing', async () => {
      const ikejaOnly = await add(hr, { propertyIds: [k.ikeja.id] })
      for (const who of [viHr, k.other]) {
        for (const which of ['phone', 'account']) {
          const refused = await t.rpc(who.cookie, 'employees/reveal', {
            employeeId: ikejaOnly.data.id,
            which,
          })
          expect(refused.status).toBe(404)
        }
      }
      const unknown = await t.rpc(hr.cookie, 'employees/reveal', {
        employeeId: newId(),
        which: 'phone',
      })
      expect(unknown.status).toBe(404)
      expect(await auditFor(t, k.orgId, 'employee.phone_viewed', ikejaOnly.data.id)).toHaveLength(0)
      expect(await auditFor(t, k.orgId, 'employee.bank_viewed', ikejaOnly.data.id)).toHaveLength(0)
    })

    it('shows the account only to someone at every hotel of the employee, the phone at any', async () => {
      const both = await add(hr, { propertyIds: [k.vi.id, k.ikeja.id] })
      const phone = await t.rpc<{ value: string }>(viHr.cookie, 'employees/reveal', {
        employeeId: both.data.id,
        which: 'phone',
      })
      expect(phone.status).toBe(200)
      const account = await t.rpc(viHr.cookie, 'employees/reveal', {
        employeeId: both.data.id,
        which: 'account',
      })
      expect(account.status).toBe(403)
      expect(await auditFor(t, k.orgId, 'employee.bank_viewed', both.data.id)).toHaveLength(0)
      const all = await t.rpc(hr.cookie, 'employees/reveal', {
        employeeId: both.data.id,
        which: 'account',
      })
      expect(all.status).toBe(200)
    })

    it('keeps full contact details out of the change audit', async () => {
      const made = await add(hr, { email: 'grace.obi@example.com' })
      const saved = await t.rpc<Emp>(hr.cookie, 'employees/update', {
        employeeId: made.data.id,
        version: made.data.version,
        fullName: 'Grace Obi',
        phone: '0809 555 0177',
        email: 'grace.o@example.com',
        entityId: k.hospitality.id,
        propertyIds: [k.vi.id],
        department: 'rooms',
        jobTitle: 'Room attendant',
        startDate: '2025-10-10',
      })
      expect(saved.status).toBe(200)
      const [changed] = await auditFor(t, k.orgId, 'employee.changed', made.data.id)
      const row = JSON.stringify([changed?.before, changed?.after])
      for (const full of ['8035550142', '8095550177', 'grace.obi@', 'grace.o@']) {
        expect(row).not.toContain(full)
      }
      expect(changed?.before).toMatchObject({
        phone: '+234 803 ••• 0142',
        email: 'g•••@example.com',
      })
      expect(changed?.after).toMatchObject({ phone: '+234 809 ••• 0177' })
    })

    it('keeps the phone when an edit leaves it blank', async () => {
      const made = await add(hr)
      const saved = await t.rpc<Emp>(hr.cookie, 'employees/update', {
        employeeId: made.data.id,
        version: made.data.version,
        fullName: 'Grace Obi',
        phone: '',
        entityId: k.hospitality.id,
        propertyIds: [k.vi.id],
        department: 'rooms',
        jobTitle: 'Supervisor',
        startDate: '2025-10-10',
      })
      expect(saved.status).toBe(200)
      expect(saved.data.maskedPhone).toBe('+234 803 ••• 0142')
    })
  })

  describe('tax, pension and NHF numbers (privacy gaps)', () => {
    it('masks them to the last 4 for pay readers, with nothing whole in the answer', async () => {
      const made = await add(hr, { nhfNumber: 'NHF/2210/4471' })
      expect(made.data.pay).toMatchObject({
        maskedTaxId: '••••0001',
        maskedPensionNumber: '••••5678',
        maskedNhfNumber: '••••4471',
      })
      const body = JSON.stringify((await get(hr, made.data.id)).data)
      for (const whole of ['21847390-0001', 'PEN100012345678', 'NHF/2210/4471']) {
        expect(body).not.toContain(whole)
      }
    })

    it('shows each one in full, uncached, and audits the look masked', async () => {
      const made = await add(hr, { nhfNumber: 'NHF/2210/4471' })
      const cases = [
        ['taxId', '21847390-0001', '••••0001'],
        ['pensionNumber', 'PEN100012345678', '••••5678'],
        ['nhfNumber', 'NHF/2210/4471', '••••4471'],
      ] as const
      for (const [which, whole, masked] of cases) {
        const response = await t.call('/rpc/employees/reveal', {
          cookie: hr.cookie,
          body: { json: { employeeId: made.data.id, which } },
        })
        expect(response.status).toBe(200)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(((await response.json()) as { json: { value: string } }).json.value).toBe(whole)
        const events = await auditFor(t, k.orgId, 'employee.statutory_viewed', made.data.id)
        const event = events.find((e) => (e.after as { field?: string }).field === which)
        expect(event?.actorMemberId).toBe(hr.memberId)
        expect(event?.after).toMatchObject({ name: 'Grace Obi', field: which, masked })
        expect(JSON.stringify(event?.after)).not.toContain(whole)
      }
    })

    it('needs pay view and every one of the employee’s hotels, else records nothing', async () => {
      const both = await add(hr, { propertyIds: [k.vi.id, k.ikeja.id] })
      // Bisi works at Victoria Island only: refused, like the account number.
      const partial = await t.rpc(viHr.cookie, 'employees/reveal', {
        employeeId: both.data.id,
        which: 'taxId',
      })
      expect(partial.status).toBe(403)
      // Another group and an unknown id: not found.
      for (const [who, id] of [
        [k.other, both.data.id],
        [hr, newId()],
      ] as const) {
        const refused = await t.rpc(who.cookie, 'employees/reveal', {
          employeeId: id,
          which: 'pensionNumber',
        })
        expect(refused.status).toBe(404)
      }
      expect(await auditFor(t, k.orgId, 'employee.statutory_viewed', both.data.id)).toHaveLength(0)
    })

    it('refuses a reader without pay view', async () => {
      const made = await add(hr)
      await t.rpc(k.owner.cookie, 'permissions/set', {
        role: 'general_manager',
        permission: 'employee.manage',
        allowed: true,
        reason: 'GMs keep their staff list',
      })
      try {
        const refused = await t.rpc(k.gm.cookie, 'employees/reveal', {
          employeeId: made.data.id,
          which: 'taxId',
        })
        expect(refused.status).toBe(403)
        expect(await auditFor(t, k.orgId, 'employee.statutory_viewed', made.data.id)).toHaveLength(
          0,
        )
      } finally {
        await t.rpc(k.owner.cookie, 'permissions/set', {
          role: 'general_manager',
          permission: 'employee.manage',
          allowed: false,
          reason: 'Back to the default',
        })
      }
    })

    it('finds an employee by the whole phone or its last 7 digits, never by a part', async () => {
      const made = await add(hr, { fullName: 'Kelechi Search', phone: '0806 555 7123' })
      const search = async (text: string) =>
        (await t.rpc<EmployeeList>(hr.cookie, 'employees/list', { search: text })).data.items.some(
          (e) => e.id === made.data.id,
        )
      for (const text of ['0806 555 7123', '+234 806 555 7123', '5557123']) {
        expect(await search(text)).toBe(true)
      }
      for (const text of ['555712', '806555', '0806']) expect(await search(text)).toBe(false)
    })
  })

  describe('changes', () => {
    it('edits personal details with a version, and refuses a stale one', async () => {
      const made = await add(hr)
      const input = {
        employeeId: made.data.id,
        version: made.data.version,
        fullName: 'Grace Obi-Eze',
        phone: '0803 555 0142',
        entityId: k.hospitality.id,
        propertyIds: [k.vi.id, k.ikeja.id],
        department: 'rooms',
        jobTitle: 'Supervisor',
        startDate: '2025-10-10',
      }
      const saved = await t.rpc<Emp>(hr.cookie, 'employees/update', input)
      expect(saved.status).toBe(200)
      expect(saved.data.hotels.map((h) => h.name).sort()).toEqual([
        'Kora Ikeja GRA',
        'Kora Victoria Island',
      ])
      // Statutory numbers left out stay.
      expect(saved.data.onFile.pension).toBe(true)
      const stale = await t.rpc<Emp>(hr.cookie, 'employees/update', input)
      expect(stale.status).toBe(409)
      // Bisi (HR at VI only) can't change someone who also works at Ikeja.
      const narrow = await t.rpc<Emp>(viHr.cookie, 'employees/update', {
        ...input,
        version: saved.data.version,
      })
      expect(narrow.status).toBe(403)
    })

    it('changes pay from a date with new rows, history kept', async () => {
      const made = await add(hr)
      const pay = {
        employeeId: made.data.id,
        version: made.data.version,
        effectiveFrom: '2026-12-01',
        engagement: 'salaried',
        components: [
          { componentId: comp('Basic'), amount: '105,000' },
          { componentId: comp('Housing'), amount: '40,000.00' },
          { componentId: comp('Transport'), amount: '20000' },
        ],
      }
      // Before the start date: refused. A past date: only with a reason.
      const early = await t.rpc<Coded>(hr.cookie, 'employees/changePay', {
        ...pay,
        effectiveFrom: '2025-10-09',
        reason: 'Back pay',
      })
      expect(early.data.data?.code).toBe('PAY_BEFORE_START')
      const reasonless = await t.rpc<Coded>(hr.cookie, 'employees/changePay', pay)
      expect(reasonless.status).toBe(400)
      expect(reasonless.data.data?.code).toBe('REASON_NEEDED')
      const changed = await t.rpc<Emp>(hr.cookie, 'employees/changePay', {
        ...pay,
        reason: 'Promotion agreed in November',
      })
      expect(changed.status).toBe(200)
      const rows = await t.db
        .select({ amount: employeePay.amount, from: employeePay.effectiveFrom })
        .from(employeePay)
        .where(
          and(eq(employeePay.organizationId, k.orgId), eq(employeePay.employeeId, made.data.id)),
        )
      // Housing unchanged: no new row. Basic and Transport from 1 Dec; the October rows stay.
      expect(rows.map((r) => `${r.from} ${r.amount}`).sort()).toEqual([
        '2025-10-10 40000.00',
        '2025-10-10 95000.00',
        '2026-12-01 105000.00',
        '2026-12-01 20000.00',
      ])
      const [event] = await auditFor(t, k.orgId, 'employee.pay_changed', made.data.id)
      expect(event?.after).toMatchObject({
        componentsChanged: ['Basic', 'Transport'],
        backdated: true,
      })
      expect(event?.reason).toBe('Promotion agreed in November')
      // From a date to come: no reason needed.
      const ahead = await t.rpc<Emp>(hr.cookie, 'employees/changePay', {
        ...pay,
        version: changed.data.version,
        effectiveFrom: '2099-01-01',
        components: [{ componentId: comp('Basic'), amount: '120,000' }],
      })
      expect(ahead.status).toBe(200)
      expect(JSON.stringify(event?.after)).not.toContain('105000')
      const zero = await t.rpc<Emp>(hr.cookie, 'employees/changePay', {
        employeeId: made.data.id,
        version: ahead.data.version,
        effectiveFrom: '2099-01-01',
        engagement: 'salaried',
        components: [{ componentId: comp('Basic'), amount: '0.00' }],
      })
      expect(zero.status).toBe(400)
    })

    it('raises employee_bank_changed with masked values, only for an active employee', async () => {
      const made = await add(hr)
      const reasonless = await t.rpc(hr.cookie, 'employees/changeBank', {
        employeeId: made.data.id,
        version: made.data.version,
        bankName: 'Access Bank',
        accountNumber: '0987654321',
        accountName: 'Grace Obi',
        reason: '',
      })
      expect(reasonless.status).toBe(400)
      const changed = await t.rpc<Emp>(hr.cookie, 'employees/changeBank', {
        employeeId: made.data.id,
        version: made.data.version,
        bankName: 'Access Bank',
        accountNumber: '0987654321',
        accountName: 'Grace Obi',
        reason: 'Moved her salary account',
      })
      expect(changed.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'employee.bank_changed', made.data.id)
      expect(event?.propertyId).toBeNull()
      expect(event?.reason).toBe('Moved her salary account')
      expect(event?.after).toMatchObject({
        exception: 'employee_bank_changed',
        entityId: k.hospitality.id,
        employeeName: 'Grace Obi',
        bankName: 'Access Bank',
        last4: '4321',
      })
      const both = JSON.stringify([event?.before, event?.after])
      expect(both).not.toContain('0987654321')
      expect(both).not.toContain('0123454471')
      // Left: no bank change (so no exception).
      const left = await t.rpc<Emp>(hr.cookie, 'employees/markLeft', {
        employeeId: made.data.id,
        version: changed.data.version,
        leftOn: '2026-11-30',
        reason: 'Resigned',
      })
      expect(left.status).toBe(200)
      const after = await t.rpc(hr.cookie, 'employees/changeBank', {
        employeeId: made.data.id,
        version: left.data.version,
        bankName: 'GTBank',
        accountNumber: '0123454471',
        accountName: 'Grace Obi',
        reason: 'Back again',
      })
      expect(after.status).toBe(409)
      expect(await auditFor(t, k.orgId, 'employee.bank_changed', made.data.id)).toHaveLength(1)
      const ytd = await t.rpc(hr.cookie, 'employees/setYtd', {
        employeeId: made.data.id,
        version: left.data.version,
        taxYear: 2026,
        gross: '1',
        paye: '0',
        pension: '0',
        months: 1,
      })
      expect(ytd.status).toBe(409)
    })

    it('marks as left, then archives; refuses a date before the start', async () => {
      const made = await add(hr)
      const early = await t.rpc(hr.cookie, 'employees/markLeft', {
        employeeId: made.data.id,
        version: made.data.version,
        leftOn: '2025-01-01',
        reason: 'Resigned',
      })
      expect(early.status).toBe(400)
      const archiveActive = await t.rpc(hr.cookie, 'employees/archive', {
        employeeId: made.data.id,
        version: made.data.version,
        reason: 'Old record',
      })
      expect(archiveActive.status).toBe(409)
      const left = await t.rpc<Emp>(hr.cookie, 'employees/markLeft', {
        employeeId: made.data.id,
        version: made.data.version,
        leftOn: '2026-11-30',
        reason: 'Resigned',
      })
      const archived = await t.rpc<Emp>(hr.cookie, 'employees/archive', {
        employeeId: made.data.id,
        version: left.data.version,
        reason: 'Final pay done',
      })
      expect(archived.status).toBe(200)
      expect(archived.data.archived).toBe(true)
      const list = await t.rpc<EmployeeList>(hr.cookie, 'employees/list', { show: 'archived' })
      expect(list.data.items.some((r) => r.id === made.data.id)).toBe(true)
      expect((await auditFor(t, k.orgId, 'employee.archived', made.data.id))[0]?.reason).toBe(
        'Final pay done',
      )
    })

    it('links a member to one employee only', async () => {
      const a = await add(hr)
      const b = await add(hr)
      const linked = await t.rpc<Emp>(hr.cookie, 'employees/linkMember', {
        employeeId: a.data.id,
        version: a.data.version,
        memberId: k.frontDesk.memberId,
      })
      expect(linked.status).toBe(200)
      expect(linked.data.member?.name).toBe('Chiamaka Eze')
      const again = await t.rpc(hr.cookie, 'employees/linkMember', {
        employeeId: b.data.id,
        version: b.data.version,
        memberId: k.frontDesk.memberId,
      })
      expect(again.status).toBe(409)
      expect(again.data.message).toBe('Chiamaka Eze is linked to another employee.')
      const outsider = await t.rpc(hr.cookie, 'employees/linkMember', {
        employeeId: b.data.id,
        version: b.data.version,
        memberId: k.other.memberId,
      })
      // Another group's member reads as unknown, like a made-up id.
      expect(outsider.data.message).toBe("We couldn't find that member in your group.")
    })

    it('runs two edits at once one after the other', async () => {
      const made = await add(hr)
      const edit = (jobTitle: string) =>
        t.rpc<Emp>(hr.cookie, 'employees/update', {
          employeeId: made.data.id,
          version: made.data.version,
          fullName: 'Grace Obi',
          phone: '0803 555 0142',
          entityId: k.hospitality.id,
          propertyIds: [k.vi.id],
          department: 'rooms',
          jobTitle,
          startDate: '2025-10-10',
        })
      const results = await Promise.all([edit('Supervisor'), edit('Head housekeeper')])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect(await auditFor(t, k.orgId, 'employee.changed', made.data.id)).toHaveLength(1)
    })

    it('unlinks the employee when their member is removed from the group', async () => {
      const made = await add(hr)
      const leaving = await person(t, k.orgId, 'Tobi Ade', 'front_desk')
      const linked = await t.rpc<Emp>(hr.cookie, 'employees/linkMember', {
        employeeId: made.data.id,
        version: made.data.version,
        memberId: leaving.memberId,
      })
      expect(linked.status).toBe(200)
      const removed = await t.rpc(k.owner.cookie, 'members/remove', { memberId: leaving.memberId })
      expect(removed.status).toBe(200)
      const after = await get(hr, made.data.id)
      expect(after.data.member).toBeNull()
      expect(after.data.version).toBe(linked.data.version + 1)
    })

    it('runs two bank changes at once one after the other', async () => {
      const made = await add(hr)
      const change = (accountNumber: string) =>
        t.rpc<Emp>(hr.cookie, 'employees/changeBank', {
          employeeId: made.data.id,
          version: made.data.version,
          bankName: 'Zenith Bank',
          accountNumber,
          accountName: 'Grace Obi',
          reason: 'New account',
        })
      const results = await Promise.all([change('1111111111'), change('2222222222')])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      expect(await auditFor(t, k.orgId, 'employee.bank_changed', made.data.id)).toHaveLength(1)
    })
  })

  describe('payroll setup', () => {
    it('starts with the defaults To verify, adds a version and records the check', async () => {
      const view = await t.rpc<PayrollRulesView>(k.finance.cookie, 'payroll/rules')
      expect(view.status).toBe(200)
      const bands = view.data.kinds.find((x) => x.kind === 'paye_bands')
      expect(bands?.versions[0]).toMatchObject({ effectiveFrom: '2026-01-01', verified: null })
      expect(view.data.components.map((c) => c.name)).toEqual(['Basic', 'Housing', 'Transport'])
      // The import fills Basic, Housing and Transport by name: those names stay.
      const basic = view.data.components.find((c) => c.name === 'Basic')
      const renamed = await t.rpc<Coded>(k.finance.cookie, 'payroll/updateComponent', {
        componentId: basic?.id,
        version: basic?.version,
        name: 'Base pay',
        taxable: true,
        pensionable: true,
      })
      expect(renamed.data.data?.code).toBe('COMPONENT_FIXED')
      // HR keeps employees, not the rules.
      expect((await t.rpc(hr.cookie, 'payroll/rules')).status).toBe(403)
      const added = await t.rpc<PayrollRule>(k.finance.cookie, 'payroll/addRule', {
        kind: 'nhf',
        effectiveFrom: '2027-01-01',
        values: { employeePercent: '2.5' },
        source: 'NHF Act, as checked with the PFA',
      })
      expect(added.status).toBe(200)
      expect(added.data.inForce).toBe(false)
      const twice = await t.rpc(k.finance.cookie, 'payroll/addRule', {
        kind: 'nhf',
        effectiveFrom: '2027-01-01',
        values: { employeePercent: '2.5' },
        source: 'Again',
      })
      expect(twice.status).toBe(409)
      const nhf = view.data.kinds.find((x) => x.kind === 'nhf')?.versions[0]
      const verified = await t.rpc<PayrollRule>(k.finance.cookie, 'payroll/verifyRule', {
        ruleId: nhf?.id,
        source: 'NHF Act 1992 s.4, checked 15 Dec 2026',
      })
      expect(verified.status).toBe(200)
      expect(verified.data.verified?.byName).toBe('Kunle Ade')
      expect(
        (await auditFor(t, k.orgId, 'payroll_rule.verified', nhf?.id))[0]?.after,
      ).toMatchObject({ source: 'NHF Act 1992 s.4, checked 15 Dec 2026' })
      // Another group's rule reads as not found.
      const other = await t.rpc(k.other.cookie, 'payroll/verifyRule', {
        ruleId: nhf?.id,
        source: 'x x x',
      })
      expect(other.status).toBe(404)
    })
  })

  describe('import', () => {
    const header =
      'Staff number,Full name,Phone,Company,Hotels,Department,Job,Start date,Engagement,Daily rate,Bank,Account number,Account name,Basic,Housing,YTD gross,YTD PAYE,YTD pension,YTD months,Annual leave taken'
    const csv = (rows: string[]) => Buffer.from([header, ...rows].join('\n')).toString('base64')

    it('imports with year to date, skips a duplicate, replays and undoes', async () => {
      const existing = await add(hr)
      const job = await t.rpc<DataImportJob & Coded>(hr.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'employees',
        fileName: 'employees.csv',
        content: csv([
          'IMP-0001,Peter Eko,0803 555 0101,,,Rooms,Porter,10/10/2025,Salaried,,GTBank,0123456789,Peter Eko,"95,000.00","40,000.00","1,350,000.00","96,000.00","108,000.00",10,4',
          'IMP-0002,Musa Bello,0803 555 0102,,,Food,Kitchen hand,01/11/2025,Casual,"7,500",,,,,,,,,,',
          `${existing.data.staffNumber},Grace Obi,0803 555 0103,,,Rooms,Room attendant,10/10/2025,Salaried,,,,,"95,000",,,,,,`,
          'IMP-0004,Bad Row,0803 555 0104,,Kora Port Harcourt,Rooms,Porter,10/10/2025,Salaried,,,,,,,,,,,',
        ]),
      })
      expect(job.status).toBe(200)
      expect(job.data.counts.problems).toBe(1)
      const key = newId()
      const [applied, replay] = await Promise.all([
        t.rpc<DataImportJob>(hr.cookie, 'dataImport/apply', {
          idempotencyKey: key,
          jobId: job.data.id,
          skipProblems: true,
        }),
        t.rpc<DataImportJob>(hr.cookie, 'dataImport/apply', {
          idempotencyKey: key,
          jobId: job.data.id,
          skipProblems: true,
        }),
      ])
      expect(applied.data.status).toBe('applied')
      expect(replay.data.status).toBe('applied')
      const made = await t.db
        .select({ id: employees.id, staffNumber: employees.staffNumber })
        .from(employees)
        .where(and(eq(employees.organizationId, k.orgId), eq(employees.importJobId, job.data.id)))
      expect(made.map((m) => m.staffNumber).sort()).toEqual(['IMP-0001', 'IMP-0002'])
      const peter = made.find((m) => m.staffNumber === 'IMP-0001')
      const seen = await get(hr, peter?.id ?? '')
      expect(seen.data.pay?.ytd[0]).toMatchObject({
        gross: '1350000.00',
        paye: '96000.00',
        months: 10,
      })
      expect(await auditFor(t, k.orgId, 'employee.bank_changed', peter?.id)).toHaveLength(0)
      // Brick 16: the opening leave balance came in with him.
      const brought = await t.db
        .select()
        .from(leaveBroughtIn)
        .where(eq(leaveBroughtIn.employeeId, peter?.id ?? ''))
      expect(brought).toMatchObject([{ type: 'annual', daysTaken: 4 }])
      const undone = await t.rpc<DataImportJob>(hr.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        reason: 'Wrong file',
      })
      expect(undone.data.status).toBe('undone')
      const left = await t.db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.organizationId, k.orgId), eq(employees.importJobId, job.data.id)))
      expect(left).toHaveLength(0)
    })

    it('keeps an imported employee changed since on undo', async () => {
      const job = await t.rpc<DataImportJob & Coded>(hr.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'employees',
        fileName: 'employees.csv',
        content: csv([
          'IMP-0101,Halima Sule,0803 555 0111,,,Rooms,Housekeeper,10/10/2025,Salaried,,,,,"90,000",,,,,',
        ]),
      })
      await t.rpc(hr.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: true,
      })
      const [row] = await t.db
        .select()
        .from(employees)
        .where(and(eq(employees.organizationId, k.orgId), eq(employees.staffNumber, 'IMP-0101')))
      await t.rpc(hr.cookie, 'employees/changeBank', {
        employeeId: row?.id,
        version: row?.version,
        bankName: 'UBA',
        accountNumber: '2033334444',
        accountName: 'Halima Sule',
        reason: 'Bank details arrived',
      })
      await t.rpc(hr.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        reason: 'Wrong file',
      })
      const [kept] = await t.db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.organizationId, k.orgId), eq(employees.staffNumber, 'IMP-0101')))
      expect(kept?.id).toBe(row?.id)
    })

    it("names a taken staff number's employee only at the importer's hotels", async () => {
      const ikejaOnly = await add(hr, { propertyIds: [k.ikeja.id], fullName: 'Ngozi Udeh' })
      const viOnly = await add(hr, { fullName: 'Kemi Bassey' })
      const job = await t.rpc<DataImportJob & Coded>(viHr.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'employees',
        fileName: 'employees.csv',
        content: csv([
          `${ikejaOnly.data.staffNumber},Someone,0803 555 0121,,,Rooms,Porter,10/10/2025,Salaried,,,,,"90,000",,,,,`,
          `${viOnly.data.staffNumber},Someone,0803 555 0122,,,Rooms,Porter,10/10/2025,Salaried,,,,,"90,000",,,,,`,
        ]),
      })
      expect(job.status).toBe(200)
      const messages = JSON.stringify(job.data)
      expect(messages).not.toContain('Ngozi Udeh')
      expect(messages).toContain(`Staff number ${ikejaOnly.data.staffNumber} is taken.`)
      expect(messages).toContain(`Already in Vento: ${viOnly.data.staffNumber} Kemi Bassey`)
    })

    it('makes a row whose hotel the importer lost since the preview a conflict', async () => {
      const importer = await person(t, k.orgId, 'Ada Nnaji', 'hr')
      await t.rpc(k.owner.cookie, 'members/setPropertyAccess', {
        memberId: importer.memberId,
        allProperties: true,
      })
      const job = await t.rpc<DataImportJob & Coded>(importer.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'employees',
        fileName: 'employees.csv',
        content: csv([
          'IMP-0201,Femi Ola,0803 555 0131,,Kora Ikeja GRA,Rooms,Porter,10/10/2025,Salaried,,,,,"90,000",,,,,',
        ]),
      })
      expect(job.data.counts.problems).toBe(0)
      await limitTo(t, k.owner, importer, [k.vi.id])
      const applied = await t.rpc<DataImportJob>(importer.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: true,
      })
      expect(applied.data.counts).toMatchObject({ applied: 0, conflicts: 1 })
      expect(applied.data.conflicts[0]?.message).toBe('Pick hotels of Kora Hospitality Ltd.')
    })

    it('refuses the import to someone without pay rights', async () => {
      const job = await t.rpc(k.gm.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'employees',
        fileName: 'employees.csv',
        content: csv([]),
      })
      expect(job.status).toBe(403)
    })
  })

  describe('scoping', () => {
    it('answers 404 to a hotel outside access and to another group', async () => {
      const ikejaOnly = await add(hr, { propertyIds: [k.ikeja.id] })
      expect((await get(viHr, ikejaOnly.data.id)).status).toBe(404)
      const list = await t.rpc<EmployeeList>(viHr.cookie, 'employees/list', {})
      expect(list.data.items.some((r) => r.id === ikejaOnly.data.id)).toBe(false)
      expect((await t.rpc(viHr.cookie, 'employees/list', { propertyId: k.ikeja.id })).status).toBe(
        404,
      )
      // Another group: reads and every change answer 404, the row untouched.
      expect((await get(k.other, ikejaOnly.data.id)).status).toBe(404)
      const base = { employeeId: ikejaOnly.data.id, version: ikejaOnly.data.version }
      for (const [proc, input] of [
        [
          'employees/update',
          {
            ...base,
            fullName: 'Not Ours',
            phone: '0803 555 0142',
            entityId: k.hospitality.id,
            propertyIds: [k.ikeja.id],
            department: 'rooms',
            jobTitle: 'Porter',
            startDate: '2025-10-10',
          },
        ],
        [
          'employees/changePay',
          {
            ...base,
            effectiveFrom: '2099-01-01',
            engagement: 'salaried',
            components: [{ componentId: comp('Basic'), amount: '1,000' }],
          },
        ],
        ['employees/archive', { ...base, reason: 'Not ours' }],
        ['employees/markLeft', { ...base, leftOn: '2026-11-30', reason: 'Not ours' }],
        [
          'employees/changeBank',
          {
            ...base,
            bankName: 'X Bank',
            accountNumber: '1234567890',
            accountName: 'X Person',
            reason: 'Not ours',
          },
        ],
        ['employees/linkMember', { ...base, memberId: null }],
        [
          'employees/setYtd',
          { ...base, taxYear: 2026, gross: '1', paye: '0', pension: '0', months: 1 },
        ],
      ] as const) {
        expect((await t.rpc(k.other.cookie, proc, input)).status).toBe(404)
        expect((await t.rpc(viHr.cookie, proc, input)).status).toBe(404)
      }
      const [row] = await t.db
        .select({ version: employees.version, status: employees.status })
        .from(employees)
        .where(and(eq(employees.organizationId, k.orgId), eq(employees.id, ikejaOnly.data.id)))
      expect(row).toEqual({ version: ikejaOnly.data.version, status: 'active' })
    })

    it('answers FEATURE_OFF with HR & payroll off', async () => {
      await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'off', reason: 'Test' })
      try {
        const off = await t.rpc<Coded>(hr.cookie, 'employees/list', {})
        expect(off.data.data?.code).toBe('FEATURE_OFF')
      } finally {
        await switchFeature(t.db, k.orgId, { feature: 'hr_payroll', to: 'on', reason: 'Test' })
      }
    })

    it('refuses employees in a PIN session', async () => {
      const set = await t.rpc(hr.cookie, 'pins/set', { pin: YETUNDE_PIN, password: PASSWORD })
      expect(set.status).toBe(200)
      const registered = await t.call('/rpc/devices/register', {
        cookie: k.owner.cookie,
        body: { json: { name: 'BO-VI-01', kind: 'front_desk', propertyId: k.vi.id } },
      })
      const deviceCookie =
        registered.headers
          .getSetCookie()
          .find((c) => c.startsWith('vento_device='))
          ?.split(';')[0] ?? ''
      const signIn = await t.call('/api/auth/device/pin-sign-in', {
        cookie: deviceCookie,
        body: { memberId: hr.memberId, pin: YETUNDE_PIN },
      })
      const session = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const atDesk = await t.rpc(`${session}; ${deviceCookie}`, 'employees/list', {})
      expect(atDesk.status).toBe(403)
    })
  })
})
