// The hotels a Home reads: the one chosen in the top bar (checked against the person's access the
// way every list checks it), or All hotels: every hotel in their access that isn't archived.
import { and, asc, eq, isNull } from 'drizzle-orm'
import { properties } from '../../db/schema/tenancy.ts'
import { type Access, propertyScope, requireListableHotel } from '../../tenancy/access.ts'
import type { Db, WorkHotel } from './gate.ts'

// A large group reads its first hotels only; Home is a glance, the lists hold the rest.
export const MAX_HOTELS = 30

export async function hotelsInView(
  db: Db,
  access: Access,
  propertyId: string | null,
): Promise<WorkHotel[]> {
  if (propertyId) await requireListableHotel(db, access, propertyId)
  const rows = await db
    .select({
      id: properties.id,
      name: properties.name,
      entityId: properties.entityId,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      liveSince: properties.liveSince,
    })
    .from(properties)
    .where(
      and(
        propertyScope(access),
        isNull(properties.archivedAt),
        propertyId ? eq(properties.id, propertyId) : undefined,
      ),
    )
    .orderBy(asc(properties.name))
    .limit(MAX_HOTELS)
  return rows.map(({ liveSince, ...hotel }) => ({ ...hotel, live: liveSince !== null }))
}
