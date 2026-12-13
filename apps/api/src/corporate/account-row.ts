// Reading one corporate account row inside another module's transaction: booking (FOR SHARE, after
// the hotel and before inventory, so it queues behind a settlement's lock 2e and never beside an
// archive) and a company Folio B (FOR SHARE after the folios, 2e's position). Another group's id is
// "not found".
import { dec } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { accountArchived } from '../city-ledger/errors.ts'
import { corporateAccountPlans, corporateAccounts } from '../db/schema/corporate.ts'
import type { Reader, Tx } from '../folios/context.ts'
import { planCorporateOnly } from '../reservations/errors.ts'
import type { Access } from '../tenancy/access.ts'
import { accountArchivedForBooking, accountNotFound, planNotLinked } from './errors.ts'

export type AccountRow = typeof corporateAccounts.$inferSelect

export async function shareActiveAccount(
  tx: Tx,
  access: Pick<Access, 'organizationId'>,
  accountId: string,
  archived: (name: string) => Error = accountArchived,
): Promise<AccountRow> {
  const [row] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
    .for('share')
  if (!row) throw accountNotFound()
  if (row.archivedAt) throw archived(row.name)
  return row
}

// The payer name on a company folio: a snapshot of the account's name (folios keep 60 characters).
export const companyPayerName = (name: string): string =>
  name.length > 60 ? `${name.slice(0, 59)}…` : name

// Credit above ₦0.00 and Pays for not nothing: the booking is guaranteed by the company.
export const isBillable = (account: Pick<AccountRow, 'creditLimit' | 'paysFor'>): boolean =>
  dec(account.creditLimit).greaterThan(0) && account.paysFor !== 'nothing'

// The account a booking is for, read without a lock (Room & rate and the quote; Book reads it again
// FOR SHARE inside its transaction).
export async function bookingAccount(
  db: Reader,
  access: Pick<Access, 'organizationId'>,
  accountId: string,
): Promise<AccountRow> {
  const [row] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
  if (!row) throw accountNotFound()
  if (row.archivedAt) throw accountArchivedForBooking(row.name)
  return row
}

// The account's corporate-only plans at one hotel (its negotiated rates there).
export async function linkedPlanIds(
  db: Reader,
  organizationId: string,
  accountId: string,
  propertyId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ id: corporateAccountPlans.ratePlanId })
    .from(corporateAccountPlans)
    .where(
      and(
        eq(corporateAccountPlans.organizationId, organizationId),
        eq(corporateAccountPlans.accountId, accountId),
        eq(corporateAccountPlans.propertyId, propertyId),
      ),
    )
  return new Set(rows.map((row) => row.id))
}

// A booking's plan check: a corporate-only plan needs an account or a travel agent (Stage 4 brick
// 10) it's linked to. Brick 4's PLAN_CORPORATE_ONLY stands without either.
export type BookingCorporate = { account: AccountRow; planIds: ReadonlySet<string> } | null
export type BookingAgentLink = { agent: { name: string }; planIds: ReadonlySet<string> } | null

export function requireBookablePlan(
  quote: { ratePlanId: string; planName: string; terms: { bookableBy: string } },
  corporate: BookingCorporate,
  agent: BookingAgentLink = null,
): void {
  if (quote.terms.bookableBy !== 'corporate_only') return
  const holder = corporate
    ? { name: corporate.account.name, planIds: corporate.planIds }
    : agent
      ? { name: agent.agent.name, planIds: agent.planIds }
      : null
  if (!holder) throw planCorporateOnly(quote.planName)
  if (!holder.planIds.has(quote.ratePlanId)) throw planNotLinked(quote.planName, holder.name)
}
