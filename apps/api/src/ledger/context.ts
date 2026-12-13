// What every ledger procedure does first (spec: "Switch", "Property scoping", "Permissions"): the
// finance switch, a personal sign-in, the procedure's permission, then the company: in the member's
// organization (else "not found") and every active hotel of it within their access (the existing
// COMPANY_ACCESS_REQUIRED rule, so an Ikeja-only member sees no ledger). Writes serialize per
// company on a transaction-scoped advisory lock, so numbering, month locks and the one opening
// journal never race.
import type { Permission } from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { invoiceCounters } from '../db/schema/city-ledger.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  companyAccessRequired,
  companyNotFound,
  LEDGER_ONLY,
  noLedgerPermission,
  personalSignIn,
} from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type CompanyHotel = {
  id: string
  name: string
  businessDate: string
  timeZone: string
  liveSince: string | null
}

export type Company = {
  id: string
  name: string
  // The invoice prefix (KHL), which journal numbers use; null until it is set.
  prefix: string | null
  hotels: CompanyHotel[]
  // The latest business date of its hotels: no journal is dated after it (plan ⚑ 3).
  latestDate: string
}

export function requireLedger(
  access: Access,
  permission: Permission = 'ledger.view',
  message = LEDGER_ONLY,
): void {
  requireFeature(access, 'finance')
  // Every ledger permission is refused in a PIN session (tenancy/access.ts); say why.
  if (access.deviceId) throw personalSignIn()
  if (!can(access, permission)) throw noLedgerPermission(message)
}

export const worksAtEvery = (access: Access, company: Pick<Company, 'hotels'>) =>
  access.allProperties || company.hotels.every((h) => access.propertyIds.includes(h.id))

export async function companyById(
  db: Pick<Database, 'select'>,
  organizationId: string,
  entityId: string,
): Promise<Company | null> {
  const [entity] = await db
    .select({ id: entities.id, name: entities.name, prefix: invoiceCounters.prefix })
    .from(entities)
    .leftJoin(invoiceCounters, eq(invoiceCounters.entityId, entities.id))
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, organizationId)))
  if (!entity) return null
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      liveSince: properties.liveSince,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, organizationId),
        eq(properties.entityId, entityId),
        isNull(properties.archivedAt),
      ),
    )
    // Oldest first: the company section of the owner's report goes on its first hotel's report.
    .orderBy(asc(properties.id))
  // A company with no active hotel has no ledger here: nobody "works at every" one of none, and
  // there is no business date to date its journals by.
  // ISO dates sort as text.
  const latestDate = hotels
    .map((h) => h.businessDate)
    .sort()
    .at(-1)
  if (!latestDate) return null
  return { id: entity.id, name: entity.name, prefix: entity.prefix, hotels, latestDate }
}

// The company named, readable by this member: another group's id and an unknown id are "not found".
export async function loadCompany(
  db: Pick<Database, 'select'>,
  access: Access,
  entityId: string,
): Promise<Company> {
  const company = await companyById(db, access.organizationId, entityId)
  if (!company) throw companyNotFound()
  if (!worksAtEvery(access, company)) throw companyAccessRequired(company.name)
  return company
}

// Serializes the company's ledger writes until the transaction ends.
export async function holdLedger(tx: Pick<Database, 'execute'>, entityId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ledger:${entityId}`}))`)
}

export const toIso = (at: Date | null) => (at ? at.toISOString() : null)
