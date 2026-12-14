// The demo's allocation and credit notes (spec: stage-5-allocation-credit-notes.md, "Demo seed"),
// through the services as the people would do it, relative to the business date D:
// - Halden Oil Services short-paid by WHT: its D−1 GTBank ••••7788 transfer of ₦1,425,000.00 for
//   ₦1,500,000.00 of PH/2611/0251, received by Kunle with ₦75,000.00 WHT deducted, certificate
//   Awaited (the invoice reads "WHT ₦75,000.00 · Awaited"); Halden owes ₦11,950,000.00, still over
//   its ₦10,000,000.00 limit;
// - a ₦73,500.00 credit note (rate correction) on KHL-000118, drafted by Tunde and waiting for Kunle
//   in his approvals inbox;
// - Skyline Travel & Tours billed through its own corporate account, Skyline Travel & Tours Ltd
//   (CL-0004, ₦3,000,000.00 credit, 30 days).
// Acme's D−2 ₦2,000,000.00 receipt is allocated when it is received (city-ledger.ts), now stored.
// Everything is made up.
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { requestApproval } from '../approvals/service.ts'
import { draftCreditNote } from '../city-ledger/credit-notes.ts'
import { receive } from '../city-ledger/receive.ts'
import { createAccount, setCredit } from '../corporate/accounts.ts'
import type { Database } from '../db/client.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { statementLines } from '../db/schema/matching.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import { toCsv } from '../imports/csv.ts'
import type { Access } from '../tenancy/access.ts'
import { updateAgent } from '../travel-agents/agents.ts'
import { importFile } from './matching.ts'
import { ZENITH_CSV_MAPPING } from './statements.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type AllocationSeedContext = {
  organizationId: string
  businessDate: string
  ph: string
  haldenId: string
  // Kunle with every hotel; Tunde at Victoria Island.
  kunle: Access
  tunde: Access
}

export const HALDEN_INVOICE = 'PH/2611/0251'
export const HALDEN_NARRATION = 'TRF FROM HALDEN OIL SERVICES CL-0002 PH/2611/0251'
const ddmmyyyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`

export async function seedAllocationCreditNotes(
  tx: Tx,
  context: AllocationSeedContext,
): Promise<string[]> {
  await haldenWht(tx, context)
  await rateCorrection(tx, context)
  await skylineAccount(tx, context)
  return [
    'Allocation (as Kunle): Halden Oil Services › PH/2611/0251 shows "WHT ₦75,000.00 · Awaited" (Add certificate); Acme Energy Ltd › Payments received shows where its ₦2,000,000.00 went (Change allocation)',
    "Credit note (as Kunle, PIN in the people list): approve Tunde's ₦73,500.00 credit note on KHL-000118 in Approvals; it becomes KHL-CN-000001 with its PDF on the invoice row",
    'Travel agents: Skyline Travel & Tours bills to Skyline Travel & Tours Ltd (CL-0004); a booking for Skyline goes on that account',
  ]
}

async function haldenWht(tx: Tx, context: AllocationSeedContext) {
  const D = context.businessDate
  const [opening] = await tx
    .select({ id: cityLedgerInvoices.id })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.organizationId, context.organizationId),
        eq(cityLedgerInvoices.accountId, context.haldenId),
        eq(cityLedgerInvoices.legacyNumber, HALDEN_INVOICE),
      ),
    )
  if (!opening) throw new Error(`The demo needs Halden's ${HALDEN_INVOICE}`)
  const [gtb] = await tx
    .select({ id: bankAccounts.id })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, context.organizationId),
        eq(bankAccounts.accountNumber, '0234567788'),
      ),
    )
  if (!gtb) throw new Error('The demo needs GTBank ••••7788 for Kora PH Ltd')
  const csv = toCsv([
    ['Guaranty Trust Bank · Account statement'],
    ['Account 0234567788', 'Kora PH Ltd'],
    ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
    [ddmmyyyy(addDays(D, -1)), HALDEN_NARRATION, '', '', '1,425,000.00', '9,125,000.00'],
  ])
  await importFile(db(tx), context.kunle, {
    propertyId: context.ph,
    kind: 'bank_statement',
    bankAccountId: gtb.id,
    fileName: `gtb-7788-statement-${D}.csv`,
    bytes: Buffer.from(csv, 'utf8'),
    mapping: ZENITH_CSV_MAPPING,
  })
  const [line] = await tx
    .select({ id: statementLines.id })
    .from(statementLines)
    .where(
      and(
        eq(statementLines.organizationId, context.organizationId),
        eq(statementLines.narration, HALDEN_NARRATION),
      ),
    )
  if (!line) throw new Error("Halden's transfer didn't import")
  await receive(db(tx), context.kunle, {
    idempotencyKey: newId(),
    lineId: line.id,
    accountId: context.haldenId,
    propertyId: context.ph,
    allocations: [
      {
        invoiceId: opening.id,
        amount: '1425000',
        wht: { amount: '75000', certificateNumber: null },
      },
    ],
  })
}

async function rateCorrection(tx: Tx, context: AllocationSeedContext) {
  const [invoice] = await tx
    .select({ id: cityLedgerInvoices.id })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.organizationId, context.organizationId),
        eq(cityLedgerInvoices.numberText, 'KHL-000118'),
      ),
    )
  if (!invoice) throw new Error('The demo needs KHL-000118')
  const tunde = context.tunde
  await draftCreditNote(
    db(tx),
    tunde,
    {
      idempotencyKey: newId(),
      invoiceId: invoice.id,
      amount: '73500',
      reason: 'Rate correction: the Acme Energy rate is ₦155,500 a night, not ₦180,000',
      approverMemberId: context.kunle.memberId,
    },
    (inner, creditNoteId, approverMemberId, idempotencyKey) =>
      requestApproval(
        inner,
        tunde,
        { kind: 'credit_note', creditNote: { creditNoteId }, approverMemberId, idempotencyKey },
        null,
      ),
  )
}

async function skylineAccount(tx: Tx, context: AllocationSeedContext) {
  const [skyline] = await tx
    .select({ id: travelAgents.id, version: travelAgents.version })
    .from(travelAgents)
    .where(
      and(
        eq(travelAgents.organizationId, context.organizationId),
        eq(travelAgents.name, 'Skyline Travel & Tours'),
      ),
    )
  if (!skyline) throw new Error('The demo needs Skyline Travel & Tours')
  const account = await createAccount(db(tx), context.kunle, {
    name: 'Skyline Travel & Tours Ltd',
    tin: '40518823-0001',
    billingAddress: '22 Allen Avenue, Ikeja, Lagos',
    contactName: 'Bisi Lawal',
    billingEmail: 'accounts@skyline-travel.example',
    paysFor: 'room_nights',
  })
  await setCredit(db(tx), context.kunle, {
    accountId: account.id,
    version: account.version,
    creditLimit: '3000000',
    paymentTermsDays: 30,
    reason: 'Agency contract: Skyline pays its bookings monthly',
  })
  await updateAgent(db(tx), context.tunde, {
    agentId: skyline.id,
    version: skyline.version,
    billsToAccountId: account.id,
  })
}
