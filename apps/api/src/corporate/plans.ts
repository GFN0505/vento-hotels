// Negotiated rates: link and unlink a hotel's corporate-only plans (spec: "Negotiated rates"). A
// plan can be linked to several accounts, an account to plans at several hotels. Linking needs
// `corporate.manage` and access to the plan's hotel; removing a link affects future bookings only
// (booked stays keep their plan and price). The account row is locked (2e) so an archive can't slip
// between the check and the link.
import type { NegotiatedRate } from '@vento/shared'
import { and, asc, eq, isNull, notInArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { corporateAccountPlans, corporateAccounts } from '../db/schema/corporate.ts'
import { ratePlans } from '../db/schema/rates.ts'
import type { MoneyDb, Reader, Tx } from '../folios/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { hotelNotFound } from '../tenancy/errors.ts'
import {
  accountIsArchived,
  accountNotFound,
  linkNotFound,
  MANAGE_ONLY,
  noPermission,
  planAlreadyLinked,
  planNotCorporate,
} from './errors.ts'
import { negotiatedRates } from './rates-table.ts'
import { requireCorporateRead, seesHotel, viewOf, visibleAccountIds } from './scope.ts'

function requireManage(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'corporate.manage')) throw noPermission(MANAGE_ONLY)
}

async function lockAccount(tx: Tx, access: Access, accountId: string) {
  const [row] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
    .for('no key update')
  if (!row) throw accountNotFound()
  const view = await viewOf(tx, access, undefined)
  if (!(await visibleAccountIds(tx, access, view, [row.id])).has(row.id)) throw accountNotFound()
  return row
}

// A plan of the group at a hotel the member works at; anything else is "not found".
async function planOf(db: Reader, access: Access, ratePlanId: string) {
  const [plan] = await db
    .select({
      id: ratePlans.id,
      name: ratePlans.name,
      propertyId: ratePlans.propertyId,
      bookableBy: ratePlans.bookableBy,
      archivedAt: ratePlans.archivedAt,
    })
    .from(ratePlans)
    .where(and(eq(ratePlans.id, ratePlanId), eq(ratePlans.organizationId, access.organizationId)))
  if (!plan || !seesHotel(access, plan.propertyId)) throw hotelNotFound()
  return plan
}

export async function linkPlan(
  db: MoneyDb,
  access: Access,
  input: { accountId: string; ratePlanId: string },
): Promise<NegotiatedRate[]> {
  requireManage(access)
  try {
    return await db.transaction(async (tx) => {
      const account = await lockAccount(tx, access, input.accountId)
      if (account.archivedAt) throw accountIsArchived(account.name)
      const plan = await planOf(tx, access, input.ratePlanId)
      if (plan.bookableBy !== 'corporate_only' || plan.archivedAt) throw planNotCorporate()
      const [link] = await tx
        .insert(corporateAccountPlans)
        .values({
          organizationId: access.organizationId,
          accountId: account.id,
          propertyId: plan.propertyId,
          ratePlanId: plan.id,
        })
        .onConflictDoNothing()
        .returning({ id: corporateAccountPlans.id })
      if (!link) throw planAlreadyLinked(plan.name, account.name)
      await recordAudit(tx, access, {
        action: 'corporate_account.plan_linked',
        entityType: 'corporate_account',
        entityId: account.id,
        propertyId: plan.propertyId,
        after: { linkId: link.id, ratePlanId: plan.id, planName: plan.name, name: account.name },
      })
      const view = await viewOf(tx, access, undefined)
      return negotiatedRates(tx, access, account, view)
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const plan = await planOf(db, access, input.ratePlanId)
      const [account] = await db
        .select({ name: corporateAccounts.name })
        .from(corporateAccounts)
        .where(eq(corporateAccounts.id, input.accountId))
      throw planAlreadyLinked(plan.name, account?.name ?? 'this account')
    }
    throw error
  }
}

export async function unlinkPlan(
  db: MoneyDb,
  access: Access,
  input: { accountId: string; ratePlanId: string },
): Promise<{ ok: boolean }> {
  requireManage(access)
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx, access, input.accountId)
    const plan = await planOf(tx, access, input.ratePlanId)
    const [gone] = await tx
      .delete(corporateAccountPlans)
      .where(
        and(
          eq(corporateAccountPlans.organizationId, access.organizationId),
          eq(corporateAccountPlans.accountId, account.id),
          eq(corporateAccountPlans.ratePlanId, plan.id),
        ),
      )
      .returning({ id: corporateAccountPlans.id })
    if (!gone) throw linkNotFound()
    await recordAudit(tx, access, {
      action: 'corporate_account.plan_unlinked',
      entityType: 'corporate_account',
      entityId: account.id,
      propertyId: plan.propertyId,
      before: { linkId: gone.id, ratePlanId: plan.id, planName: plan.name },
      after: { name: account.name, futureBookingsOnly: true },
    })
    return { ok: true }
  })
}

// Add a rate: the hotel's active corporate-only plans not linked to the account yet.
export async function linkablePlans(
  db: Reader,
  access: Access,
  input: { accountId: string; propertyId: string },
): Promise<{ items: { id: string; name: string }[] }> {
  requireCorporateRead(access)
  const view = await viewOf(db, access, input.propertyId)
  if (!(await visibleAccountIds(db, access, view, [input.accountId])).has(input.accountId)) {
    throw accountNotFound()
  }
  const linked = await db
    .select({ id: corporateAccountPlans.ratePlanId })
    .from(corporateAccountPlans)
    .where(
      and(
        eq(corporateAccountPlans.organizationId, access.organizationId),
        eq(corporateAccountPlans.accountId, input.accountId),
        eq(corporateAccountPlans.propertyId, input.propertyId),
      ),
    )
  const items = await db
    .select({ id: ratePlans.id, name: ratePlans.name })
    .from(ratePlans)
    .where(
      and(
        eq(ratePlans.organizationId, access.organizationId),
        eq(ratePlans.propertyId, input.propertyId),
        eq(ratePlans.bookableBy, 'corporate_only'),
        isNull(ratePlans.archivedAt),
        linked.length
          ? notInArray(
              ratePlans.id,
              linked.map((l) => l.id),
            )
          : undefined,
      ),
    )
    .orderBy(asc(ratePlans.sortOrder), asc(ratePlans.name))
  return { items }
}
