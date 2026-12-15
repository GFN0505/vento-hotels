// The demo's opening bills (spec: stage-5-finance-home.md, "As built: accounting check"): what each
// hotel still owed its suppliers on the old system at go-live, brought in by Adaeze with the
// suppliers import before the ledger opening balances (DOMAIN "Opening balance"), so they post
// nothing of their own and each company's accounts payable in the trial balance (seed/ledger.ts
// OPENINGS, 2010) is exactly them: ₦7,450,000.00 at Kora Hospitality Ltd (Victoria Island and Ikeja
// GRA), ₦3,900,000.00 at Kora Hotels Abuja Ltd and ₦4,600,000.00 at Kora PH Ltd. Bills, What we owe
// and 2010 then agree from go-live. Bill dates are days before the business date D (go-live is
// D−10); due 30 days after, so the oldest are overdue. Every name and number is made up.
import {
  addDays,
  dec,
  defaultDueDate,
  newId,
  type SupplierFields,
  supplierFieldsSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { suppliers } from '../db/schema/payables.ts'
import { applyDataImport } from '../imports/data/apply.ts'
import { createDataImport } from '../imports/data/create.ts'
import { openingBill } from '../imports/data/kinds/suppliers.ts'
import { holdLedger } from '../ledger/context.ts'
import { payablesAccountOf, payablesOutsideLedger } from '../ledger/opening.ts'
import { createSupplierInTx } from '../payables/suppliers.ts'
import type { Access } from '../tenancy/access.ts'
import { OPENINGS } from './ledger.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

type Hotel = 'vi' | 'ikeja' | 'abuja' | 'ph'
// [supplier, TIN, WHT category, invoice, days before D, amount still to pay]
type Row = readonly [string, string, string, string, number, string]

export const OPENING_BILLS: Record<Hotel, readonly Row[]> = {
  vi: [
    ['Lagos Linen Services Ltd', '21837465-0001', 'Other services', 'LLS-1187', 42, '1850000.00'],
    ['Coolpoint Air Conditioning Ltd', '22948571-0001', 'Contracts', 'CP-0934', 19, '2400000.00'],
  ],
  ikeja: [
    ['Ikeja Fresh Produce Ltd', '23019284-0001', 'Supply of goods', 'IFP-5521', 33, '1650000.00'],
    ['Lagos Linen Services Ltd', '21837465-0001', 'Other services', 'LLS-1192', 16, '1550000.00'],
  ],
  abuja: [
    [
      'Gwarinpa Meats & Poultry Ltd',
      '24150396-0001',
      'Supply of goods',
      'GMP-0418',
      38,
      '1450000.00',
    ],
    ['Wuse Laundry Services Ltd', '25261407-0001', 'Other services', 'WLS-2207', 24, '980000.00'],
    ['Zuma Facility Services Ltd', '26372518-0001', 'Contracts', 'ZFS-0331', 14, '1470000.00'],
  ],
  ph: [
    ['Rivers Seafood Supply Ltd', '27483629-0001', 'Supply of goods', 'RSS-7781', 45, '1750000.00'],
    ['Garden City Diesel Ltd', '28594730-0001', 'Supply of goods', 'GCD-1024', 21, '2100000.00'],
    ['Trans-Amadi Hardware Ltd', '29605841-0001', 'Supply of goods', 'TAH-0562', 12, '750000.00'],
  ],
}

const COMPANY_HOTELS = { hospitality: ['vi', 'ikeja'], abuja: ['abuja'], ph: ['ph'] } as const

// Each company's opening bills add up to its trial balance's accounts payable.
export function checkOpeningBills(): void {
  for (const [company, hotels] of Object.entries(COMPANY_HOTELS)) {
    const bills = hotels.flatMap((h) => OPENING_BILLS[h])
    const total = toAmount(bills.reduce((sum, row) => sum.plus(row[5]), dec('0')))
    const ap = OPENINGS[company as keyof typeof OPENINGS].find((r) => r[0] === '2010')?.[2]
    if (total !== ap) throw new Error(`${company}'s opening bills ${total} aren't its AP ${ap}`)
  }
}

const ddmmyyyy = (iso: string) => iso.split('-').reverse().join('/')

const csvOf = (rows: readonly Row[], D: string) =>
  Buffer.from(
    [
      'Name,TIN,WHT category,Open bill: invoice number,Bill date,Amount still to pay',
      ...rows.map(([name, tin, category, invoice, days, amount]) =>
        [name, tin, category, invoice, ddmmyyyy(addDays(D, -days)), amount].join(','),
      ),
    ].join('\n'),
  ).toString('base64')

export type OpeningBillsContext = {
  businessDate: string
  hotels: Record<Hotel, string>
  // The owner: open bills come in approved, so only someone with no bill limit brings them.
  owner: Access
}

// The fresh seed: the suppliers import at each hotel, before the trial balances.
export async function seedOpeningBills(tx: Tx, context: OpeningBillsContext): Promise<string[]> {
  checkOpeningBills()
  for (const hotel of Object.keys(OPENING_BILLS) as Hotel[]) {
    const job = await createDataImport(db(tx), context.owner, undefined, {
      propertyId: context.hotels[hotel],
      kind: 'suppliers',
      fileName: 'Open bills at go-live.csv',
      content: csvOf(OPENING_BILLS[hotel], context.businessDate),
    })
    if (job.counts.problems > 0) {
      const why = job.problems.map((p) => p.message).join('; ')
      throw new Error(`The demo's open bills don't load: ${why}`)
    }
    await applyDataImport(db(tx), context.owner, {
      idempotencyKey: newId(),
      jobId: job.id,
      skipProblems: false,
    })
  }
  return [
    'Bills (as Kunle): each hotel has its open bills from the old system, marked Opening balance (Lagos Linen Services, Coolpoint, Rivers Seafood…); What we owe and accounts payable 2010 agree for every company',
  ]
}

const CATEGORY: Record<string, SupplierFields['whtCategory']> = {
  'Supply of goods': 'supply_of_goods',
  'Other services': 'other_services',
  Contracts: 'contracts',
}

// The once script: a database whose trial balances already hold these bills gets them as their
// detail, with no journal (the trial balance posted them). A company with any opening bill is left
// as it is, and so is one where the bills wouldn't close the gap between its bills and 2010 exactly
// (its data has moved on from the demo's): adding them there would only make another difference.
// Returns the bills added and, per company skipped for that reason, why.
export async function addOpeningBillsBehindLedger(
  tx: Tx,
  context: OpeningBillsContext & { entityOf: Record<Hotel, string> },
): Promise<{ added: number; skipped: string[] }> {
  checkOpeningBills()
  const had = new Set<string>()
  const skipped: string[] = []
  for (const entityId of new Set(Object.values(context.entityOf))) {
    const [has] = (
      await tx.execute<{ id: string }>(
        sql`select id from bills where entity_id = ${entityId}::uuid and opening limit 1`,
      )
    ).rows
    if (has) {
      had.add(entityId)
      continue
    }
    // Under the company's ledger lock, as the trial balance's own check.
    await holdLedger(tx, entityId)
    const planned = (Object.keys(OPENING_BILLS) as Hotel[])
      .filter((h) => context.entityOf[h] === entityId)
      .flatMap((h) => OPENING_BILLS[h])
      .reduce((sum, row) => sum.plus(row[5]), dec('0'))
    const account = await payablesAccountOf(tx, entityId)
    const { owed, inLedger, outside } = await payablesOutsideLedger(tx, entityId, account ?? '')
    // After adding them, open bills (owed + planned) must equal what 2010 holds (inLedger).
    if (!account || !dec(outside).plus(planned).isZero()) {
      had.add(entityId)
      const [entity] = (
        await tx.execute<{ name: string }>(
          sql`select name from entities where id = ${entityId}::uuid`,
        )
      ).rows
      skipped.push(
        `${entity?.name ?? entityId}: 2010 holds ${inLedger}, open bills ${owed}; the demo's ${toAmount(planned)} wouldn't make them agree`,
      )
    }
  }
  let added = 0
  for (const hotel of Object.keys(OPENING_BILLS) as Hotel[]) {
    const entityId = context.entityOf[hotel]
    if (had.has(entityId)) continue
    for (const [name, tin, category, invoice, days, amount] of OPENING_BILLS[hotel]) {
      const [found] = await tx
        .select({ id: suppliers.id, name: suppliers.name })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.organizationId, context.owner.organizationId),
            isNull(suppliers.archivedAt),
            sql`lower(${suppliers.name}) = lower(${name})`,
          ),
        )
      const supplier =
        found ??
        (await createSupplierInTx(
          tx,
          context.owner,
          supplierFieldsSchema.parse({
            name,
            tin,
            whtCategory: CATEGORY[category],
            payeeType: 'company',
          }),
        ))
      const billDate = addDays(context.businessDate, -days)
      await openingBill(
        tx,
        context.owner,
        { id: context.hotels[hotel], entityId, businessDate: context.businessDate },
        null,
        supplier,
        { invoice, billDate, dueDate: defaultDueDate(billDate), amount },
        { inOpeningBalances: true },
      )
      added += 1
    }
  }
  return { added, skipped }
}
