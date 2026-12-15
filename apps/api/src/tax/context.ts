// What every tax procedure does first (spec: "Permissions", "Property scoping"): the finance switch,
// a personal sign-in (refused in a PIN session), `tax.remit` or `ledger.view` to read and `tax.remit`
// to write; then the company: in the member's organization (else "not found") and its every active
// hotel within their access (as Bank: a return covers the whole company).
import { stateCodeOf } from '@vento/shared'
import { asc, eq, inArray } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { type Company, companyById, worksAtEvery } from '../ledger/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  companyAccess,
  companyNotFound,
  noPermission,
  personalSignIn,
  REMIT_ONLY,
} from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export function requireTaxRead(access: Access): void {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'tax.remit') && !can(access, 'ledger.view')) throw noPermission()
}

export function requireTaxRemit(access: Access): void {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'tax.remit')) throw noPermission(REMIT_ONLY)
}

// The company with each hotel's state code ("LA"), for consumption tax and WHT by state.
export type TaxCompany = Company & { stateOf: Map<string, string | null> }

export async function loadTaxCompany(
  db: Pick<Database, 'select'>,
  access: Access,
  entityId: string,
): Promise<TaxCompany> {
  const company = await companyById(db, access.organizationId, entityId)
  if (!company) throw companyNotFound()
  if (!worksAtEvery(access, company)) throw companyAccess(company.name)
  const rows = await db
    .select({ id: properties.id, state: properties.state })
    .from(properties)
    .where(
      inArray(
        properties.id,
        company.hotels.map((h) => h.id),
      ),
    )
  return { ...company, stateOf: new Map(rows.map((r) => [r.id, stateCodeOf(r.state)])) }
}

// The companies whose every hotel is within the member's access, by name.
// Where a company's tax events happen for the audit log and the owner's report: its first hotel and
// its latest business date (as Bank's money-out events).
export const auditPlace = (company: Company) => ({
  propertyId: company.hotels[0]?.id ?? null,
  businessDate: company.latestDate,
})

export async function readableCompanies(
  db: Pick<Database, 'select'>,
  access: Access,
): Promise<Company[]> {
  const rows = await db
    .select({ id: entities.id })
    .from(entities)
    .where(eq(entities.organizationId, access.organizationId))
    .orderBy(asc(entities.name))
  const out: Company[] = []
  for (const row of rows) {
    const company = await companyById(db, access.organizationId, row.id)
    if (company && worksAtEvery(access, company)) out.push(company)
  }
  return out
}

// The states of a company's hotels, with the hotels in each.
export function hotelsByState(company: TaxCompany): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const hotel of company.hotels) {
    const state = company.stateOf.get(hotel.id)
    if (!state) continue
    out.set(state, [...(out.get(state) ?? []), hotel.id])
  }
  return out
}
