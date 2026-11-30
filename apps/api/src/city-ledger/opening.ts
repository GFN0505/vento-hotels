// City ledger opening balances (spec: "Opening balances"): what an account still owed a company on
// the old system, as an invoice of kind `opening`. No number from the company's sequence (the old
// number is kept, "VI/2610/0214"), dated as the old invoice so it ages from then, no tax lines, no
// hotel and no snapshot. Used by the demo seed now and brick 17's import (with its job id, so its
// undo can find what it added). The account row is locked (2e) so a settlement or a receipt of the
// same account never reads it half-written.

import { ORPCError } from '@orpc/server'
import { addDays, dec, newId, toAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { entities } from '../db/schema/tenancy.ts'
import type { MoneyDb, Tx } from '../folios/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { accountNotFound } from './errors.ts'

export type OpeningBalanceInput = {
  entityId: string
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

export async function addOpeningBalanceInTx(
  tx: Tx,
  access: Access,
  input: OpeningBalanceInput,
): Promise<{ id: string }> {
  const legacy = input.legacyNumber.trim()
  if (!legacy || legacy.length > 40)
    throw invalid('Enter the old invoice number (up to 40 characters).')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) throw invalid('Enter the old invoice date.')
  if (!/^\d+(\.\d{1,2})?$/.test(input.amount) || dec(input.amount).lessThanOrEqualTo(0)) {
    throw invalid('Enter what is still owed, above ₦0.00.')
  }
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
  const id = newId()
  const amount = toAmount(input.amount)
  const dueDate = addDays(input.issueDate, account.paymentTermsDays)
  await tx.insert(cityLedgerInvoices).values({
    id,
    organizationId: access.organizationId,
    entityId: entity.id,
    propertyId: null,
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
    // The date it was added: an opening balance belongs to no hotel, so the company's books.
    businessDate: input.issueDate,
    importJobId: input.importJobId ?? null,
  })
  await recordAudit(tx, access, {
    action: 'city_ledger.opening_balance_added',
    entityType: 'city_ledger_invoice',
    entityId: id,
    after: {
      invoiceId: id,
      entityId: entity.id,
      entityName: entity.name,
      accountId: account.id,
      accountName: account.name,
      legacyNumber: legacy,
      issueDate: input.issueDate,
      dueDate,
      amount,
      importJobId: input.importJobId ?? null,
    },
  })
  return { id }
}

// For the seed and brick 17. Only people who set credit limits add opening
// balances (owner, 29 Nov 2026): a brought-in debt is a credit decision, and
// receiving payments alone shouldn't let someone write what a company owes.
export async function addOpeningBalance(
  db: MoneyDb,
  access: Access,
  input: OpeningBalanceInput,
): Promise<{ id: string }> {
  requireFeature(access, 'front_desk')
  if (!can(access, 'corporate.credit')) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Adding opening balances needs the right to set credit limits.',
    })
  }
  return db.transaction((tx) => addOpeningBalanceInTx(tx, access, input))
}
