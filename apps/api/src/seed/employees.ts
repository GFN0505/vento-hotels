// The demo's staff (spec: stage-5-employees.md, "Demo seed"), all made up: 25 employees of Kora
// Hospitality Ltd at Kora Victoria Island, loaded as at go-live with this year's pay and tax to
// October, through the same writes the import uses (insertEmployee, writeYtd). The walkthrough's
// staff are linked to their members; three casuals are paid by the day; two cleaners never sign in;
// two people have no bank details yet. Yetunde later changed Peter's bank account with a reason, so
// employee_bank_changed shows in the company section of Adaeze's latest owner's report. Pay
// components and the statutory rules are Vento's defaults, every rule To verify.
import {
  Decimal,
  dec,
  type Engagement,
  type LedgerDepartment,
  PAYROLL_RULE_DEFAULTS,
  toAmount,
} from '@vento/shared'
import { desc, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { type employees, payComponents } from '../db/schema/employees.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import type { Db } from '../employees/context.ts'
import { writeBankChange, writeYtd } from '../employees/pay.ts'
import { ensurePayrollSetup } from '../employees/setup.ts'
import { insertEmployee } from '../employees/write.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type EmployeesSeedContext = {
  vi: string
  entityId: string
  yetunde: Access
  // Member ids by the email's local part (tunde, chiamaka, …).
  members: Record<string, string>
  taxYear: number
}

type Staff = {
  name: string
  job: string
  department: LedgerDepartment
  start: string
  // Basic, Housing and Transport a month; or a daily rate for a casual.
  pay: [number, number, number] | { daily: number }
  bank?: [string, string]
  member?: string
}

// Account numbers are made up (all start 99), as are pension numbers.
const STAFF: Staff[] = [
  {
    name: 'Tunde Bello',
    job: 'General manager',
    department: 'admin',
    start: '2023-02-01',
    pay: [650000, 260000, 90000],
    bank: ['GTBank', '9900010011'],
    member: 'tunde',
  },
  {
    name: 'Chiamaka Eze',
    job: 'Front desk agent',
    department: 'rooms',
    start: '2024-05-06',
    pay: [130000, 52000, 25000],
    bank: ['Access Bank', '9900010022'],
    member: 'chiamaka',
  },
  {
    name: 'Ibrahim Musa',
    job: 'Night auditor',
    department: 'rooms',
    start: '2024-08-12',
    pay: [140000, 56000, 25000],
    bank: ['Zenith Bank', '9900010033'],
    member: 'ibrahim',
  },
  {
    name: 'Blessing Udo',
    job: 'Room attendant',
    department: 'rooms',
    start: '2025-01-13',
    pay: [95000, 38000, 20000],
    bank: ['First Bank', '9900010044'],
    member: 'blessing',
  },
  {
    name: 'Peter Eko',
    job: 'Room attendant',
    department: 'rooms',
    start: '2025-10-10',
    pay: [95000, 38000, 20000],
    bank: ['First Bank', '9900016618'],
    member: 'peter',
  },
  {
    name: 'Grace Akpan',
    job: 'Housekeeping supervisor',
    department: 'rooms',
    start: '2023-11-01',
    pay: [180000, 72000, 30000],
    bank: ['UBA', '9900010066'],
    member: 'grace',
  },
  {
    name: 'Sani Bello',
    job: 'Maintenance technician',
    department: 'maintenance',
    start: '2024-03-04',
    pay: [150000, 60000, 25000],
    bank: ['Fidelity Bank', '9900010077'],
    member: 'sani',
  },
  {
    name: 'Emeka Nwosu',
    job: 'Waiter',
    department: 'food',
    start: '2025-02-03',
    pay: [100000, 40000, 20000],
    bank: ['Opay', '9900010088'],
    member: 'emeka',
  },
  {
    name: 'Halima Yusuf',
    job: 'Cashier',
    department: 'food',
    start: '2024-09-02',
    pay: [115000, 46000, 20000],
    bank: ['Moniepoint', '9900010099'],
    member: 'halima',
  },
  {
    name: 'Femi Adeyemi',
    job: 'F&B manager',
    department: 'food',
    start: '2023-06-05',
    pay: [380000, 152000, 60000],
    bank: ['Stanbic IBTC', '9900010110'],
    member: 'femi',
  },
  {
    name: 'Musa Danladi',
    job: 'Storekeeper',
    department: 'admin',
    start: '2024-01-15',
    pay: [140000, 56000, 25000],
    bank: ['Wema Bank', '9900010121'],
    member: 'musa',
  },
  {
    name: 'Kemi Adebayo',
    job: 'Front desk agent',
    department: 'rooms',
    start: '2025-06-02',
    pay: [125000, 50000, 25000],
    bank: ['GTBank', '9900010132'],
  },
  {
    name: 'Chinedu Okeke',
    job: 'Porter',
    department: 'rooms',
    start: '2024-11-04',
    pay: [90000, 36000, 20000],
    bank: ['Access Bank', '9900010143'],
  },
  {
    name: 'Aisha Lawal',
    job: 'Room attendant',
    department: 'rooms',
    start: '2025-03-03',
    pay: [95000, 38000, 20000],
    bank: ['Zenith Bank', '9900010154'],
  },
  {
    name: 'Uche Obi',
    job: 'Laundry attendant',
    department: 'laundry',
    start: '2024-07-01',
    pay: [90000, 36000, 20000],
    bank: ['UBA', '9900010165'],
  },
  {
    name: 'Bola Ajayi',
    job: 'Chef',
    department: 'food',
    start: '2023-09-04',
    pay: [260000, 104000, 40000],
    bank: ['First Bank', '9900010176'],
  },
  {
    name: 'Yakubu Garba',
    job: 'Cook',
    department: 'food',
    start: '2025-04-07',
    pay: [120000, 48000, 20000],
    bank: ['Opay', '9900010187'],
  },
  {
    name: 'Ngozi Nnamdi',
    job: 'Bartender',
    department: 'beverage',
    start: '2024-10-07',
    pay: [105000, 42000, 20000],
    bank: ['Moniepoint', '9900010198'],
  },
  {
    name: 'Segun Oladipo',
    job: 'Security officer',
    department: 'admin',
    start: '2024-02-05',
    pay: [95000, 38000, 20000],
    bank: ['Fidelity Bank', '9900010209'],
  },
  {
    name: 'Tolu Bankole',
    job: 'Sales executive',
    department: 'sales_marketing',
    start: '2026-04-01',
    pay: [200000, 80000, 30000],
    bank: ['Stanbic IBTC', '9900010210'],
  },
  // Two who haven't given their bank details yet.
  {
    name: 'Joy Effiong',
    job: 'Waitress',
    department: 'food',
    start: '2026-09-01',
    pay: [100000, 40000, 20000],
  },
  {
    name: 'Danjuma Audu',
    job: 'Gardener',
    department: 'maintenance',
    start: '2026-08-03',
    pay: [85000, 34000, 18000],
  },
  // Three casuals on daily rates; two of them the cleaners who never sign in.
  {
    name: 'Mary Okon',
    job: 'Cleaner',
    department: 'rooms',
    start: '2025-11-03',
    pay: { daily: 6000 },
    bank: ['Opay', '9900010243'],
  },
  {
    name: 'Hauwa Sani',
    job: 'Cleaner',
    department: 'rooms',
    start: '2026-01-05',
    pay: { daily: 6000 },
    bank: ['Palmpay', '9900010254'],
  },
  {
    name: 'Kelechi Ibe',
    job: 'Banquet helper',
    department: 'events',
    start: '2026-02-02',
    pay: { daily: 7500 },
    bank: ['Moniepoint', '9900010265'],
  },
]

const naira = (whole: number) => dec(String(whole))

const BANDS = PAYROLL_RULE_DEFAULTS.find((rule) => rule.kind === 'paye_bands')?.values as {
  bands: { upTo: string | null; ratePercent: string }[]
}

// A year's PAYE by the 2026 bands on pay less employee pension: only for plausible demo figures
// (payroll in brick 13 works it out from the rules in force).
function annualPaye(taxable: Decimal): Decimal {
  let tax = dec('0')
  let floor = dec('0')
  for (const band of BANDS.bands) {
    const top = band.upTo === null ? taxable : Decimal.min(taxable, dec(band.upTo))
    if (top.gt(floor)) tax = tax.plus(top.minus(floor).times(band.ratePercent).div(100))
    if (band.upTo === null || taxable.lte(band.upTo)) break
    floor = dec(band.upTo)
  }
  return tax
}

// Months of this year up to October the person was on the payroll.
function monthsTo(start: string, taxYear: number): number {
  const [year, month] = start.split('-').map(Number)
  if ((year ?? 0) < taxYear) return 10
  return Math.max(0, 10 - (month ?? 1) + 1)
}

function ytdOf(staff: Staff, taxYear: number) {
  const months = monthsTo(staff.start, taxYear)
  const monthly = Array.isArray(staff.pay)
    ? naira(staff.pay[0] + staff.pay[1] + staff.pay[2])
    : naira(staff.pay.daily).times(20)
  const gross = monthly.times(months)
  const pension = Array.isArray(staff.pay) ? gross.times('0.08') : dec('0')
  const paye = months
    ? annualPaye(monthly.times(12).minus(pension.div(months).times(12)))
        .times(months)
        .div(12)
    : dec('0')
  return {
    taxYear,
    months,
    gross: toAmount(gross),
    paye: toAmount(paye),
    pension: toAmount(pension),
  }
}

// When the bank change happened: during the day the latest close ended, so it is on that report.
async function inLastDay(tx: Tx, vi: string): Promise<Date | undefined> {
  const closes = await tx
    .select({ closedAt: dayCloses.closedAt })
    .from(dayCloses)
    .where(eq(dayCloses.propertyId, vi))
    .orderBy(desc(dayCloses.businessDate))
    .limit(2)
  const last = closes[0]?.closedAt
  if (!last) return undefined
  const at = new Date(last.getTime() - 6 * 60 * 60 * 1000)
  const before = closes[1]?.closedAt
  return before && at <= before ? new Date((last.getTime() + before.getTime()) / 2) : at
}

export async function seedEmployees(
  tx: Tx,
  context: EmployeesSeedContext,
): Promise<{ lines: string[] }> {
  const { yetunde } = context
  await ensurePayrollSetup(tx as unknown as Db, yetunde.organizationId)
  const components = await tx
    .select({ id: payComponents.id, name: payComponents.name })
    .from(payComponents)
    .where(eq(payComponents.organizationId, yetunde.organizationId))
  const componentId = (name: string) => {
    const found = components.find((c) => c.name === name)
    if (!found) throw new Error(`The employees demo needs the ${name} pay component`)
    return found.id
  }
  let peter: typeof employees.$inferSelect | undefined
  for (const [index, staff] of STAFF.entries()) {
    const casual = !Array.isArray(staff.pay)
    const number = String(index + 1).padStart(4, '0')
    const made = await insertEmployee(tx, yetunde, {
      staffNumber: `KHG-${number}`,
      fullName: staff.name,
      phone: `+23480355501${String(index + 10).slice(-2)}`,
      email: staff.member ? `${staff.member}@kora.example` : null,
      entityId: context.entityId,
      hotelIds: [context.vi],
      department: staff.department,
      jobTitle: staff.job,
      startDate: staff.start,
      engagement: (casual ? 'casual' : 'salaried') satisfies Engagement,
      dailyRate: Array.isArray(staff.pay) ? null : toAmount(naira(staff.pay.daily)),
      stateOfResidence: 'Lagos',
      taxId: casual ? null : `9900${number}-0001`,
      pfa: casual ? null : 'Stanbic IBTC Pension Managers',
      pensionNumber: casual ? null : `PEN99000000${number}`,
      nhfNumber: null,
      bankName: staff.bank?.[0] ?? null,
      accountNumber: staff.bank?.[1] ?? null,
      accountName: staff.bank ? staff.name : null,
      memberId: staff.member ? (context.members[staff.member] ?? null) : null,
      components: Array.isArray(staff.pay)
        ? [
            { componentId: componentId('Basic'), amount: toAmount(naira(staff.pay[0])) },
            { componentId: componentId('Housing'), amount: toAmount(naira(staff.pay[1])) },
            { componentId: componentId('Transport'), amount: toAmount(naira(staff.pay[2])) },
          ]
        : [],
      idempotencyKey: null,
      importJobId: null,
    })
    await writeYtd(tx, yetunde, made, { ...ytdOf(staff, context.taxYear), importJobId: null })
    if (staff.member === 'peter') peter = made
  }
  if (!peter) throw new Error('The employees demo needs Peter')
  const at = await inLastDay(tx, context.vi)
  await writeBankChange(
    tx,
    yetunde,
    peter,
    {
      bankName: 'GTBank',
      accountNumber: '9900012210',
      accountName: 'Peter Eko',
      reason: 'Peter opened a salary account; letter from GTBank on file',
    },
    at ? { at } : {},
  )
  return {
    lines: [
      `Employees: ${STAFF.length} at Kora Victoria Island under Kora Hospitality Ltd, with pay and tax to October; 3 casuals, 2 missing bank details (sign in as Yetunde, yetunde@kora.example)`,
      "Peter Eko's bank account changed by Yetunde: on Adaeze's owner's report under the company",
      'Settings › Payroll: Basic, Housing, Transport and the statutory rules, all To verify (sign in as Kunle)',
    ],
  }
}
