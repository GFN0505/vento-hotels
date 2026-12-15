// City ledger opening balances (spec: "Opening balances"): what an account still owed a company on
// the old system, as an invoice of kind `opening`. No number from the company's sequence (the old
// number is kept, "VI/2610/0214"), dated as the old invoice so it ages from then, no tax lines and
// no snapshot, at the hotel it is owed at (owner, 15 Dec 2026: every opening invoice names a hotel,
// so each hotel's Owed to us adds up to All hotels). Used by the demo seed and brick 17's import
// (with its job id, so its undo can find what it added). The account row is locked (2e) so a
// settlement or a receipt of the same account never reads it half-written.
//
// The ledger (DOMAIN "Opening balance", ledger/opening.ts): before the company's ledger opening
// balances are posted, an opening invoice posts nothing: it is the detail behind the trial balance's
// city ledger control, which must equal the opening invoices not yet in the ledger. After them, the
// trial balance didn't count it, so it posts its own journal (source `opening_invoice`) Dr city
// ledger, Cr opening balance equity, dated the hotel's business date. Its void takes it out again.
// Both run under the company's ledger lock, taken FIRST, before the account or invoice row (lock
// order ledger → row): an import adding several rows keeps the ledger lock from its first row, so
// taking it after a row lock would let two imports touching two accounts in opposite order deadlock.
// The trial balance takes the same lock before reading the opening invoices, so they never cross.

import { ORPCError } from '@orpc/server'
import { addDays, dec, newId, toAmount } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import type { MoneyDb, Tx } from '../folios/context.ts'
import { type Company, companyById, holdLedger } from '../ledger/context.ts'
import { companyNotFound } from '../ledger/errors.ts'
import { openingJournalOf } from '../ledger/opening.ts'
import { controlAccount } from '../payables/context.ts'
import { postDocument, reverseDocument } from '../payables/post.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { accountNotFound } from './errors.ts'

export type OpeningBalanceInput = {
  entityId: string
  // The hotel of the company it is owed at.
  propertyId: string
  accountId: string
  legacyNumber: string
  // The old invoice's date (ages from here).
  issueDate: string
  // What is still outstanding on it, not the invoice's total.
  amount: string
  importJobId?: string | null
}

const invalid = (message: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code: 'OPENING_BALANCE_INVALID' } })

const hotelNotFound = () =>
  new ORPCError('NOT_FOUND', {
    message: "We couldn't find that hotel",
    data: { code: 'PROPERTY_NOT_FOUND' },
  })

// The hotel an opening balance is owed at: active, of the invoice's company, in the member's access.
async function openingHotel(
  tx: Tx,
  access: Access,
  entity: { id: string; name: string },
  propertyId: string,
) {
  const [hotel] = await tx
    .select({
      id: properties.id,
      name: properties.name,
      entityId: properties.entityId,
      businessDate: properties.businessDate,
    })
    .from(properties)
    .where(
      and(
        eq(properties.id, propertyId),
        eq(properties.organizationId, access.organizationId),
        isNull(properties.archivedAt),
      ),
    )
  if (!hotel || !(access.allProperties || access.propertyIds.includes(hotel.id))) {
    throw hotelNotFound()
  }
  if (hotel.entityId !== entity.id) {
    throw invalid(`${hotel.name} isn't a hotel of ${entity.name}. Pick one of its hotels.`)
  }
  return hotel
}

async function companyOf(tx: Tx, organizationId: string, entityId: string): Promise<Company> {
  const company = await companyById(tx, organizationId, entityId)
  if (!company) throw companyNotFound()
  return company
}

// The journal for an opening invoice added after the trial balance, or null before it.
async function postIfAfterTrialBalance(
  tx: Tx,
  access: Access,
  company: Company,
  input: {
    hotelId: string
    date: string
    amount: string
    legacy: string
    accountName: string
    importJobId: string | null
  },
) {
  if (!(await openingJournalOf(tx, company.id))) return null
  const cityLedger = await controlAccount(tx, company.id, 'city_ledger')
  const equity = await controlAccount(tx, company.id, 'opening_equity')
  return postDocument(tx, access, company, {
    date: input.date,
    source: 'opening_invoice',
    memo: `Opening balance · invoice ${input.legacy} · ${input.accountName}`,
    idempotencyKey: newId(),
    importJobId: input.importJobId,
    lines: [
      {
        accountId: cityLedger,
        propertyId: input.hotelId,
        department: null,
        debit: input.amount,
        credit: '0.00',
        memo: input.accountName.slice(0, 200),
      },
      {
        accountId: equity,
        propertyId: input.hotelId,
        department: null,
        debit: '0.00',
        credit: input.amount,
        memo: 'Opening balance',
      },
    ],
  })
}

export async function addOpeningBalanceInTx(
  tx: Tx,
  access: Access,
  input: OpeningBalanceInput,
): Promise<{ id: string; journalId: string | null }> {
  const legacy = input.legacyNumber.trim()
  if (!legacy || legacy.length > 40)
    throw invalid('Enter the old invoice number (up to 40 characters).')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) throw invalid('Enter the old invoice date.')
  if (!/^\d+(\.\d{1,2})?$/.test(input.amount) || dec(input.amount).lessThanOrEqualTo(0)) {
    throw invalid('Enter what is still owed, above ₦0.00.')
  }
  // The ledger lock before any row lock (see the top), and before reading whether the opening
  // balances are posted: a trial balance applied at the same moment either counts this invoice
  // (added before it) or this one sees it and posts its own journal. An unknown company's id only
  // names a lock nobody else takes; it is refused below.
  await holdLedger(tx, input.entityId)
  const [account] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, input.accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
    .for('no key update')
  if (!account) throw accountNotFound()
  const [entity] = await tx
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.id, input.entityId), eq(entities.organizationId, access.organizationId)))
  if (!entity) {
    throw new ORPCError('NOT_FOUND', {
      message: "We couldn't find that company",
      data: { code: 'PROPERTY_NOT_FOUND' },
    })
  }
  const hotel = await openingHotel(tx, access, entity, input.propertyId)
  const company = await companyOf(tx, access.organizationId, entity.id)
  const id = newId()
  const amount = toAmount(input.amount)
  const dueDate = addDays(input.issueDate, account.paymentTermsDays)
  const posted = await postIfAfterTrialBalance(tx, access, company, {
    hotelId: hotel.id,
    date: hotel.businessDate,
    amount,
    legacy,
    accountName: account.name,
    importJobId: input.importJobId ?? null,
  })
  await tx.insert(cityLedgerInvoices).values({
    id,
    organizationId: access.organizationId,
    entityId: entity.id,
    propertyId: hotel.id,
    accountId: account.id,
    kind: 'opening',
    number: null,
    numberText: legacy,
    legacyNumber: legacy,
    issueDate: input.issueDate,
    dueDate,
    termsDays: account.paymentTermsDays,
    amount,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    // The hotel's business date when it was added: its day close counts it as that day's movement
    // (an import's; night-audit/day-close.ts), never as a change to a day already closed.
    businessDate: hotel.businessDate,
    importJobId: input.importJobId ?? null,
    journalId: posted?.id ?? null,
  })
  await recordAudit(tx, access, {
    action: 'city_ledger.opening_balance_added',
    entityType: 'city_ledger_invoice',
    entityId: id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      invoiceId: id,
      entityId: entity.id,
      entityName: entity.name,
      propertyId: hotel.id,
      hotelName: hotel.name,
      accountId: account.id,
      accountName: account.name,
      legacyNumber: legacy,
      issueDate: input.issueDate,
      dueDate,
      amount,
      importJobId: input.importJobId ?? null,
      // Null: the detail behind the trial balance's city ledger control, posted with it.
      journalNumber: posted?.number ?? null,
      inOpeningBalances: posted === null,
    },
  })
  return { id, journalId: posted?.id ?? null }
}

type OpeningInvoice = Pick<
  typeof cityLedgerInvoices.$inferSelect,
  'id' | 'entityId' | 'propertyId' | 'amount' | 'legacyNumber' | 'numberText' | 'journalId'
>

// Taking a voided opening invoice out of the ledger (the import's undo). One with its own journal
// has it reversed. One without is the detail behind the trial balance's city ledger control: once
// the company's opening balances are posted they hold it, so its void corrects them, Dr opening
// balance equity, Cr city ledger; before then there is nothing in the ledger to take out. Records
// the journal on the invoice (set once) and returns it, or null.
export async function takeOutOpeningInvoice(
  tx: Tx,
  access: Access,
  invoice: OpeningInvoice,
  input: { date: string; reason: string },
): Promise<string | null> {
  const company = await companyOf(tx, access.organizationId, invoice.entityId)
  // Already held by the caller before the invoice row (ledger → row); taken again (re-entrant) so
  // this never runs without it. A trial balance applied at the same moment reads the opening
  // invoices under it, so it either counts this one and the void then posts the correction, or sees
  // it void.
  await holdLedger(tx, company.id)
  const legacy = invoice.legacyNumber ?? invoice.numberText
  let journalId: string | null = null
  if (invoice.journalId) {
    const reversed = await reverseDocument(tx, access, company, {
      journalId: invoice.journalId,
      date: input.date,
      reason: input.reason,
      idempotencyKey: newId(),
    })
    journalId = reversed.id
  } else if (await openingJournalOf(tx, company.id)) {
    const cityLedger = await controlAccount(tx, company.id, 'city_ledger')
    const equity = await controlAccount(tx, company.id, 'opening_equity')
    const amount = toAmount(invoice.amount)
    const posted = await postDocument(tx, access, company, {
      date: input.date,
      source: 'opening_invoice',
      memo: `Opening balance taken out · invoice ${legacy}`,
      idempotencyKey: newId(),
      reason: input.reason,
      lines: [
        {
          accountId: equity,
          propertyId: invoice.propertyId,
          department: null,
          debit: amount,
          credit: '0.00',
          memo: 'Opening balance',
        },
        {
          accountId: cityLedger,
          propertyId: invoice.propertyId,
          department: null,
          debit: '0.00',
          credit: amount,
          memo: 'Opening balance',
        },
      ],
    })
    journalId = posted.id
  }
  if (journalId) {
    await tx
      .update(cityLedgerInvoices)
      .set({ voidJournalId: journalId, updatedAt: new Date() })
      .where(eq(cityLedgerInvoices.id, invoice.id))
  }
  return journalId
}

// For the seed and brick 17. Only people who set credit limits add opening
// balances (owner, 29 Nov 2026): a brought-in debt is a credit decision, and
// receiving payments alone shouldn't let someone write what a company owes.
export async function addOpeningBalance(
  db: MoneyDb,
  access: Access,
  input: OpeningBalanceInput,
): Promise<{ id: string; journalId: string | null }> {
  requireFeature(access, 'front_desk')
  if (!can(access, 'corporate.credit')) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Adding opening balances needs the right to set credit limits.',
    })
  }
  return db.transaction((tx) => addOpeningBalanceInTx(tx, access, input))
}
