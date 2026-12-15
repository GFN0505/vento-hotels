// The demo's bank reconciliation (spec: stage-5-bank-reconciliation.md, "Demo seed"), made up, through
// the services the screens use, as Kunle Ade: Zenith ••••4471's money out for the go-live month
// imported (the Victoria Island petty cash top-up, Bariga's INV-2041 payment, the SMS alert charge and
// the ₦50.00 transfer levy already on brick 11's statement, and a ₦25,000.00 POS web purchase nobody
// can explain); Bariga's payment matched; the SMS charge and the levy posted as bank charges to 6130;
// the top-up left with its suggestion for Accept; the statement's closing balance typed so the month
// agrees with the ledger once the lines still waiting are explained.
//
// Deviation (spec says "November reconciles to ₦0.00, ready to sign"): the demo's ledger opens the day
// before go-live, so every bank movement is in the go-live month, which isn't over until the month
// ends. The page shows the month in progress: Sign off waits for the month end and for the lines
// still waiting (Money in's unmatched transfers, the top-up, the POS purchase).
import { addDays, dec, newId, type StatementMapping, toAmount } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { loadAccount } from '../bank/context.ts'
import { figuresFor } from '../bank/figures.ts'
import { matchDebit, postCharge } from '../bank/link.ts'
import { openingDateOf } from '../bank/months.ts'
import { setClosing } from '../bank/reconcile.ts'
import type { Database } from '../db/client.ts'
import { billPayments, bills, pettyCashEntries } from '../db/schema/payables.ts'
import { toCsv } from '../imports/csv.ts'
import type { Access } from '../tenancy/access.ts'
import { importFile, zenithAccount } from './matching.ts'
import { ZENITH_CSV_MAPPING } from './statements.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type BankSeedContext = {
  organizationId: string
  vi: string
  hospitalityId: string
  businessDate: string
  // Kunle with every hotel.
  kunle: Access
}

const ddmmyyyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`

// The money out file: brick 11's two charges repeat exactly as on its statement (a database seeded
// with finance on already has them: they are skipped as duplicates).
export function moneyOutCsv(D: string, topUp: { date: string }, paid: { date: string }): string {
  return toCsv([
    ['Zenith Bank Plc · Account statement'],
    ['Account 0123454471', 'Kora Hospitality Ltd'],
    ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
    [
      ddmmyyyy(addDays(topUp.date, 1)),
      'NIP TRF KORA VI PETTY CASH',
      'ZEN/TRF/88190',
      '100,000.00',
      '',
      '',
    ],
    [
      ddmmyyyy(addDays(paid.date, 1)),
      'NIP TRF BARIGA FRESH FISH LTD',
      'ZEN/TRF/88213',
      '416,500.00',
      '',
      '',
    ],
    [ddmmyyyy(addDays(D, -5)), 'POS WEB PURCHASE 0049213 LAGOS', '', '25,000.00', '', ''],
    [ddmmyyyy(addDays(D, -3)), 'SMS ALERT CHARGES', '', '40.00', '', '4,307,260.00'],
    [ddmmyyyy(addDays(D, -2)), 'ELECTRONIC MONEY TRANSFER LEVY', '', '50.00', '', '4,392,210.00'],
  ])
}

const MAPPING: StatementMapping = ZENITH_CSV_MAPPING

export async function seedBankReconciliation(tx: Tx, context: BankSeedContext): Promise<string[]> {
  const { kunle, organizationId, businessDate: D } = context
  const zenith = await zenithAccount(tx, organizationId)
  const [paid] = await tx
    .select({ id: billPayments.id, date: billPayments.paidOn })
    .from(billPayments)
    .innerJoin(bills, eq(bills.id, billPayments.billId))
    .where(
      and(
        eq(billPayments.organizationId, organizationId),
        eq(bills.supplierInvoiceNumber, 'INV-2041'),
        eq(billPayments.reference, 'ZEN/TRF/88213'),
      ),
    )
  const [topUp] = await tx
    .select({ id: pettyCashEntries.id, date: pettyCashEntries.date })
    .from(pettyCashEntries)
    .where(
      and(
        eq(pettyCashEntries.organizationId, organizationId),
        eq(pettyCashEntries.kind, 'top_up'),
        eq(pettyCashEntries.reference, 'ZEN/TRF/88190'),
      ),
    )
  if (!paid || !topUp) throw new Error('The demo needs Bariga’s INV-2041 payment and the top-up')
  await importFile(db(tx), kunle, {
    propertyId: context.vi,
    kind: 'bank_statement',
    bankAccountId: zenith,
    fileName: 'zenith-4471-money-out.csv',
    bytes: Buffer.from(moneyOutCsv(D, topUp, paid), 'utf8'),
    mapping: MAPPING,
  })
  const line = async (narration: string) => {
    const rows = await tx.execute<{ id: string }>(sql`
      select id from statement_lines where organization_id = ${organizationId}::uuid
        and bank_account_id = ${zenith}::uuid and direction = 'out' and narration = ${narration}
        and status <> 'undone' order by line_date desc limit 1`)
    const id = rows.rows[0]?.id
    if (!id) throw new Error(`The demo needs the line ${narration}`)
    return id
  }
  await matchDebit(db(tx), kunle, {
    idempotencyKey: newId(),
    propertyId: context.vi,
    lineId: await line('NIP TRF BARIGA FRESH FISH LTD'),
    kind: 'bill_payment',
    recordId: paid.id,
    how: 'accepted',
  })
  const charges = await tx.execute<{ id: string }>(sql`
    select id from ledger_accounts where entity_id = ${context.hospitalityId}::uuid and number = '6130'`)
  const bankCharges = charges.rows[0]?.id
  if (!bankCharges) throw new Error('The demo needs 6130 Bank charges')
  for (const narration of ['SMS ALERT CHARGES', 'ELECTRONIC MONEY TRANSFER LEVY']) {
    await postCharge(db(tx), kunle, {
      idempotencyKey: newId(),
      propertyId: context.vi,
      lineId: await line(narration),
      accountId: bankCharges,
      hotelId: context.vi,
    })
  }
  await typeDemoClosing(tx, organizationId, kunle, zenith, D.slice(0, 7))
  return [
    `Finance › Bank › Zenith ••••4471: ${D.slice(0, 7)}'s reconciliation in progress (Kunle Ade)`,
    'Matching › Money out: Accept the petty cash top-up; post the ₦25,000.00 POS web purchase',
  ]
}

// The statement closing balance that leaves the month at ₦0.00 once every line still waiting is
// explained: closing + in − out − later − ledger = the lines not yet in Vento, so closing = ledger −
// in + out + later + lines not yet in Vento. Explaining a line moves the ledger (or a record) and the
// lines by the same amount, so the answer stays put; it is typed only when the current one differs.
// Returns whether it typed one.
export async function typeDemoClosing(
  tx: Tx,
  organizationId: string,
  kunle: Access,
  zenith: string,
  month: string,
): Promise<boolean> {
  const account = await loadAccount(tx, kunle, zenith)
  if (!account.ledgerAccountId) throw new Error('The demo needs Zenith mapped to 1110')
  const opening = await openingDateOf(tx, account.company.id)
  const now = await figuresFor(
    tx,
    organizationId,
    { ...account, ledgerAccountId: account.ledgerAccountId },
    month,
    opening,
  )
  const closing = toAmount(
    dec(now.ledgerBalance)
      .minus(now.moneyIn.total)
      .plus(now.moneyOut.total)
      .plus(now.later.total)
      .plus(now.notInVento.total),
  )
  if (now.closing.balance === closing) return false
  await setClosing(db(tx), kunle, {
    idempotencyKey: newId(),
    bankAccountId: zenith,
    month,
    balance: closing,
  })
  return true
}
