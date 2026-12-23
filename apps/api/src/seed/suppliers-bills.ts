// The demo's suppliers, bills and petty cash (spec: stage-5-suppliers-bills.md, "Demo seed"), all
// made up, through the same services the screens use (so every journal, approval and audit event is
// real):
// - Bariga Fresh Fish Ltd (TIN, supply of goods) and Mainland Diesel Supply Ltd (no TIN yet);
// - at Victoria Island: Bariga's INV-2041 entered by Tunde, approved and Paid by Kunle from Zenith
//   with 2% WHT deducted, Bariga's INV-2033 entered by Kunle, approved by Tunde and now overdue
//   (nobody approves a bill they entered, D42), and Mainland's ₦850,000.00 MDS-0412 that Tunde
//   entered above his ₦500,000.00 limit, waiting for Kunle;
// - Victoria Island petty cash: a ₦100,000.00 float topped up from Zenith, and two of Tunde's
//   expenses (a plumber, printer paper).
import { addDays, type BillDetail, newId } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import * as approvals from '../approvals/service.ts'
import type { Database } from '../db/client.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { ledgerAccounts } from '../db/schema/ledger.ts'
import { approveBill, createBill, submitBill } from '../payables/bills.ts'
import { recordPayment } from '../payables/payments.ts'
import { recordExpense, setUpPettyCash, topUp } from '../payables/petty-cash.ts'
import { createSupplier } from '../payables/suppliers.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type SuppliersSeedContext = {
  vi: string
  hospitalityId: string
  businessDate: string
  // The first day bills can be dated (the ledger's opening month is open from here).
  since: string
  // Kunle with every hotel; Tunde at Victoria Island and Ikeja GRA.
  kunle: Access
  tunde: Access
}

export async function seedSuppliersBills(tx: Tx, context: SuppliersSeedContext): Promise<string[]> {
  const { kunle, tunde, since } = context
  const accounts = await tx
    .select({ id: ledgerAccounts.id, number: ledgerAccounts.number })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.entityId, context.hospitalityId),
        inArray(ledgerAccounts.number, ['1020', '5110', '6110', '6310', '6430']),
      ),
    )
  const account = (number: string) => {
    const found = accounts.find((a) => a.number === number)
    if (!found) throw new Error(`The demo needs account ${number}`)
    return found.id
  }
  const [zenith] = await tx
    .select({ id: bankAccounts.id })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.entityId, context.hospitalityId),
        eq(bankAccounts.accountNumber, '0123454471'),
      ),
    )
  if (!zenith) throw new Error('The demo needs the Zenith Bank account')

  const bariga = await createSupplier(db(tx), kunle, {
    name: 'Bariga Fresh Fish Ltd',
    tin: '20394857-0001',
    rcNumber: 'RC 1184402',
    contactName: 'Bisi Adeyemi',
    phone: '+2348025550199',
    email: 'accounts@bariga-fish.example',
    address: '4 Market Road, Bariga, Lagos',
    bankName: 'Access Bank',
    accountNumber: '0011223344',
    accountName: 'Bariga Fresh Fish Ltd',
    whtCategory: 'supply_of_goods',
    payeeType: 'company',
  })
  const diesel = await createSupplier(db(tx), kunle, {
    name: 'Mainland Diesel Supply Ltd',
    contactName: 'Emeka Obi',
    phone: '+2348035550123',
    address: '12 Apapa Road, Ebute Metta, Lagos',
    bankName: 'GTBank',
    accountNumber: '0122334455',
    accountName: 'Mainland Diesel Supply Ltd',
    whtCategory: 'supply_of_goods',
    payeeType: 'company',
  })

  const bill = (
    who: Access,
    supplierId: string,
    invoice: string,
    billDate: string,
    dueDate: string,
    line: {
      account: string
      department: 'food' | 'utilities'
      description: string
      amount: string
    },
  ) =>
    createBill(db(tx), who, {
      supplierId,
      propertyId: context.vi,
      supplierInvoiceNumber: invoice,
      billDate,
      dueDate,
      lines: [
        {
          accountId: account(line.account),
          department: line.department,
          description: line.description,
          amount: line.amount,
        },
      ],
      idempotencyKey: newId(),
    })
  const approve = (who: Access, made: BillDetail) =>
    approveBill(db(tx), who, { billId: made.id, version: made.version })

  // Paid with WHT: fish for the restaurant, paid from Zenith four days later.
  const fishDate = addDays(since, 1)
  const paid = await bill(tunde, bariga.id, 'INV-2041', fishDate, addDays(fishDate, 14), {
    account: '5110',
    department: 'food',
    description: 'Croaker and prawns for the restaurant',
    amount: '425000.00',
  })
  await approve(kunle, paid)
  await recordPayment(db(tx), kunle, {
    billId: paid.id,
    source: 'bank',
    bankAccountId: zenith.id,
    paidOn: addDays(fishDate, 4),
    reference: 'ZEN/TRF/88213',
    amount: '425000.00',
    idempotencyKey: newId(),
  })

  // Overdue: an earlier fish bill, due a week after it came in, approved by Tunde.
  const overdue = await bill(kunle, bariga.id, 'INV-2033', since, addDays(since, 7), {
    account: '5110',
    department: 'food',
    description: 'Fresh fish, week 1',
    amount: '180000.00',
  })
  await approve(tunde, overdue)

  // Waiting: Tunde's diesel bill above his ₦500,000.00, asked of Kunle.
  const dieselDate = addDays(context.businessDate, -1)
  const waiting = await bill(tunde, diesel.id, 'MDS-0412', dieselDate, addDays(dieselDate, 30), {
    account: '6430',
    department: 'utilities',
    description: '2,000 litres of diesel for the generators',
    amount: '850000.00',
  })
  await submitBill(
    db(tx),
    tunde,
    { billId: waiting.id, approverMemberId: kunle.memberId, idempotencyKey: newId() },
    (inner, billId, approverMemberId, idempotencyKey) =>
      approvals.requestApproval(
        inner,
        tunde,
        { kind: 'bill', bill: { billId }, approverMemberId, idempotencyKey },
        null,
      ),
  )

  // Petty cash: set up and topped up by Kunle, spent by Tunde.
  await setUpPettyCash(db(tx), kunle, {
    propertyId: context.vi,
    accountId: account('1020'),
    float: '100000.00',
  })
  await topUp(db(tx), kunle, {
    propertyId: context.vi,
    bankAccountId: zenith.id,
    amount: '100000.00',
    date: addDays(since, 1),
    reference: 'ZEN/TRF/88190',
    idempotencyKey: newId(),
  })
  await recordExpense({ db: db(tx) }, tunde, {
    propertyId: context.vi,
    date: addDays(context.businessDate, -2),
    amount: '12000.00',
    accountId: account('6310'),
    department: 'maintenance',
    note: 'Plumber for the leak in room 204',
    idempotencyKey: newId(),
  })
  await recordExpense({ db: db(tx) }, tunde, {
    propertyId: context.vi,
    date: addDays(context.businessDate, -1),
    amount: '8500.00',
    accountId: account('6110'),
    department: 'admin',
    note: 'Printer paper for the front office',
    idempotencyKey: newId(),
  })

  return [
    'Finance › Bills: Bariga Fresh Fish INV-2041 Paid with ₦8,500.00 WHT, INV-2033 overdue, and Mainland Diesel MDS-0412 (₦850,000.00) waiting for Kunle',
    'Sign in as Kunle: approve MDS-0412 from the approvals inbox with your PIN, then record its payment',
    'Finance › Petty cash at Victoria Island: ₦100,000.00 float, ₦79,500.00 left after two of Tunde’s expenses; try Count cash',
    'Reports › What we owe: what Victoria Island owes each supplier, by how overdue',
  ]
}
