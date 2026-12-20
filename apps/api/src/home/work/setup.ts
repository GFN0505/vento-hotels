// The group admin's setup health: invites not accepted, shared devices quiet for a day, hotels not
// live yet and modules switched off for the group. Only for people who run the setup.
import { FEATURE_KEYS, type HomeWork } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Access, can } from '../../tenancy/access.ts'
import type { Db, WorkHotel } from './gate.ts'

type SetupWork = NonNullable<HomeWork['setup']>

const DAY_MS = 24 * 60 * 60 * 1000

export async function setupWork(
  db: Db,
  access: Access,
  hotels: readonly WorkHotel[],
  now: Date,
): Promise<SetupWork | null> {
  if (!can(access, 'setup.manage')) return null
  const ids = hotels.map((hotel) => hotel.id)
  if (ids.length === 0) {
    return { invitesPending: 0, devicesQuiet: 0, hotelsNotLive: 0, modulesOff: 0 }
  }
  const quiet = new Date(now.getTime() - DAY_MS)
  const result = await db.execute<{ invites: number; quiet: number }>(
    sql`select
          (select count(*)::int from invitations where organization_id = ${access.organizationId}::uuid
            and status = 'pending') as invites,
          (select count(*)::int from devices where organization_id = ${access.organizationId}::uuid
            and property_id = any(${sql.param(ids)}::uuid[]) and revoked_at is null
            and (last_seen_at is null or last_seen_at < ${quiet.toISOString()}::timestamptz)) as quiet`,
  )
  const row = result.rows[0]
  return {
    invitesPending: row?.invites ?? 0,
    devicesQuiet: row?.quiet ?? 0,
    hotelsNotLive: hotels.filter((hotel) => !hotel.live).length,
    modulesOff: FEATURE_KEYS.length - access.features.length,
  }
}
