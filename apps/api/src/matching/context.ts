// What every matching and import procedure shares: the feature switch and permissions, the hotel
// (in the member's access, from the session's organization), the hotel's matching settings, and
// which hotels use which bank account. A bank account's hotels are those that take guest transfers
// into it, those with a terminal settling into it, and, for a foreign-currency account, the
// hotels of its company.
import { MATCHING_DEFAULTS } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { matchingSettings } from '../db/schema/matching.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import { IMPORT_ONLY } from '../imports/errors.ts'
import { type Access, can, propertyScope, requireFeature } from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import { MATCH_ONLY, noPermission, personalOnly, READ_ONLY } from './errors.ts'

export function requireMatchRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'payment.match') && !can(access, 'leakage.view')) {
    throw noPermission(READ_ONLY)
  }
}

export function requireMatchWrite(access: Access, message = MATCH_ONLY): void {
  requireFeature(access, 'front_desk')
  if (!can(access, 'payment.match')) throw noPermission(message)
}

// Importing, undoing an import and the Matching card: a named person's own sign-in.
export function requireImport(access: Access): void {
  requireMatchWrite(access, IMPORT_ONLY)
  if (access.deviceId) throw personalOnly()
}

export type MatchingHotel = {
  id: string
  name: string
  entityId: string
  businessDate: string
  timeZone: string
  live: boolean
  archived: boolean
}

export async function loadHotel(
  db: Reader,
  access: Access,
  propertyId: string,
  options: { write?: boolean } = {},
): Promise<MatchingHotel> {
  const [row] = await db
    .select({
      id: properties.id,
      name: properties.name,
      entityId: properties.entityId,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      liveSince: properties.liveSince,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  if (!row) throw hotelNotFound()
  if (row.archivedAt && options.write) throw hotelArchived()
  return {
    id: row.id,
    name: row.name,
    entityId: row.entityId,
    businessDate: row.businessDate,
    timeZone: row.timeZone,
    live: row.liveSince !== null,
    archived: row.archivedAt !== null,
  }
}

export type Settings = { dateWindowDays: number; posFeeMaxPercent: string; flagAfterDays: number }

export async function settingsFor(
  db: Reader,
  propertyIds: readonly string[],
): Promise<Map<string, Settings>> {
  const ids = [...new Set(propertyIds)]
  const rows = ids.length
    ? await db.select().from(matchingSettings).where(inArray(matchingSettings.propertyId, ids))
    : []
  const found = new Map(rows.map((row) => [row.propertyId, row]))
  return new Map(
    ids.map((id) => {
      const row = found.get(id)
      return [
        id,
        row
          ? {
              dateWindowDays: row.dateWindowDays,
              posFeeMaxPercent: row.posFeeMaxPercent,
              flagAfterDays: row.flagAfterDays,
            }
          : { ...MATCHING_DEFAULTS },
      ]
    }),
  )
}

export type AccountUses = {
  // Hotels (id and name) using each account.
  hotelsOf: Map<string, { id: string; name: string }[]>
  // Accounts each hotel uses.
  accountsOf: Map<string, Set<string>>
}

export async function accountUses(db: Reader, organizationId: string): Promise<AccountUses> {
  const rows = await db
    .execute<{ account_id: string; hotel_id: string; hotel_name: string }>(sql`
      select distinct u.account_id, p.id as hotel_id, p.name as hotel_name from (
        select s.guest_transfer_account_id as account_id, s.property_id
          from payment_method_settings s
          where s.organization_id = ${organizationId}::uuid and s.method = 'bank_transfer'
            and s.guest_transfer_account_id is not null
        union
        select t.bank_account_id, t.property_id from pos_terminals t
          where t.organization_id = ${organizationId}::uuid and t.archived_at is null
        union
        select a.id, p.id from bank_accounts a
          join properties p on p.entity_id = a.entity_id and p.organization_id = a.organization_id
          where a.organization_id = ${organizationId}::uuid and a.currency <> 'NGN'
      ) u
      join properties p on p.id = u.property_id
      where p.archived_at is null
      order by p.name`)
    .then((r) => r.rows)
  const hotelsOf = new Map<string, { id: string; name: string }[]>()
  const accountsOf = new Map<string, Set<string>>()
  for (const row of rows) {
    hotelsOf.set(row.account_id, [
      ...(hotelsOf.get(row.account_id) ?? []),
      { id: row.hotel_id, name: row.hotel_name },
    ])
    accountsOf.set(row.hotel_id, (accountsOf.get(row.hotel_id) ?? new Set()).add(row.account_id))
  }
  return { hotelsOf, accountsOf }
}

export const accountsAt = (uses: AccountUses, hotelId: string) => [
  ...(uses.accountsOf.get(hotelId) ?? []),
]

// May this member see or act at the hotel? (Owners and all-hotel members: every hotel.)
export const canAccess = (access: Access, propertyId: string) =>
  access.allProperties || access.propertyIds.includes(propertyId)
