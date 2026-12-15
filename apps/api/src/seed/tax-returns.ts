// The demo's tax returns (spec: stage-5-tax-returns.md, "Demo seed"), made up, through the services
// the screens use, as Kunle Ade: Kora Hospitality Ltd's November VAT, the month before go-live, filed
// at its VAT opening balance (₦3,280,000.00) and paid from Zenith ••••4471 on the business date with a
// receipt number; the payment's debit on Zenith's statement, matched; the statement's closing balance
// retyped so the bank page still reaches ₦0.00 once its waiting lines are explained. December's VAT
// and Lagos consumption tax stay open.
import { addMonths, formatMoney, newId, returnKey, type StatementMapping } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { matchDebit } from '../bank/link.ts'
import { openingDateOf } from '../bank/months.ts'
import type { Database } from '../db/client.ts'
import { toCsv } from '../imports/csv.ts'
import { fileReturn } from '../tax/file.ts'
import { recordPayment } from '../tax/pay.ts'
import type { Access } from '../tenancy/access.ts'
import { typeDemoClosing } from './bank-reconciliation.ts'
import { importFile, zenithAccount } from './matching.ts'
import { ZENITH_CSV_MAPPING } from './statements.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type TaxSeedContext = {
  organizationId: string
  vi: string
  hospitalityId: string
  businessDate: string
  // Kunle with every hotel, and his PIN (the demo's, printed by the seed).
  kunle: Access
  kunlePin: string
}

export const DEMO_RECEIPT = 'NRS-VAT-2026-118842'
const NARRATION = `NIP TRF FIRS VAT ${DEMO_RECEIPT}`
const MAPPING: StatementMapping = ZENITH_CSV_MAPPING
const ddmmyyyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`

export async function seedTaxReturns(tx: Tx, context: TaxSeedContext): Promise<string[]> {
  const { kunle, organizationId, businessDate: D } = context
  const opening = await openingDateOf(tx, context.hospitalityId)
  if (!opening) throw new Error('The demo needs Kora Hospitality Ltd’s opening balances')
  const november = addMonths(opening.slice(0, 7), -1)
  const balance = await tx.execute<{ amount: string }>(sql`
    select (coalesce(sum(l.credit), 0) - coalesce(sum(l.debit), 0))::text as amount
    from ledger_journal_lines l join ledger_journals j on j.id = l.journal_id
    join ledger_accounts a on a.id = l.account_id
    where j.entity_id = ${context.hospitalityId}::uuid and j.source = 'opening'
      and j.status = 'posted' and a.number = '2320'`)
  const amount = balance.rows[0]?.amount
  if (!amount || amount === '0') throw new Error('The demo needs a VAT opening balance on 2320')
  const key = returnKey('vat', 'NRS')
  await fileReturn(db(tx), kunle, {
    idempotencyKey: newId(),
    entityId: context.hospitalityId,
    month: november,
    key,
    amount,
    pin: context.kunlePin,
  })
  const [filed] = (
    await tx.execute<{ id: string }>(sql`
    select id from tax_returns where entity_id = ${context.hospitalityId}::uuid
      and month = ${november} and kind = 'vat' and unfiled_at is null`)
  ).rows
  if (!filed) throw new Error('The demo’s November VAT return did not file')
  const zenith = await zenithAccount(tx, organizationId)
  await recordPayment({ db: db(tx) }, kunle, {
    idempotencyKey: newId(),
    returnId: filed.id,
    amount,
    paidOn: D,
    bankAccountId: zenith,
    receiptNumber: DEMO_RECEIPT,
    pin: context.kunlePin,
  })
  const [remittance] = (
    await tx.execute<{ id: string }>(sql`
    select id from tax_remittances where return_id = ${filed.id}::uuid and reversed_at is null`)
  ).rows
  if (!remittance) throw new Error('The demo’s VAT payment did not record')
  await importFile(db(tx), kunle, {
    propertyId: context.vi,
    kind: 'bank_statement',
    bankAccountId: zenith,
    fileName: 'zenith-4471-vat.csv',
    bytes: Buffer.from(
      toCsv([
        ['Zenith Bank Plc · Account statement'],
        ['Account 0123454471', 'Kora Hospitality Ltd'],
        ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
        [
          ddmmyyyy(D),
          NARRATION,
          DEMO_RECEIPT,
          formatMoney({ amount, currency: 'NGN' }).replace('₦', ''),
          '',
          '',
        ],
      ]),
      'utf8',
    ),
    mapping: MAPPING,
  })
  const [line] = (
    await tx.execute<{ id: string }>(sql`
    select id from statement_lines where organization_id = ${organizationId}::uuid
      and bank_account_id = ${zenith}::uuid and direction = 'out' and narration = ${NARRATION}
      and status <> 'undone' limit 1`)
  ).rows
  if (!line) throw new Error('The demo needs the VAT payment on Zenith’s statement')
  await matchDebit(db(tx), kunle, {
    idempotencyKey: newId(),
    propertyId: context.vi,
    lineId: line.id,
    kind: 'tax_remittance',
    recordId: remittance.id,
    how: 'accepted',
  })
  await typeDemoClosing(tx, organizationId, kunle, zenith, D.slice(0, 7))
  return [
    `Finance › Tax: November VAT filed and paid (receipt ${DEMO_RECEIPT}); December VAT and Lagos consumption tax open (Kunle Ade)`,
  ]
}
