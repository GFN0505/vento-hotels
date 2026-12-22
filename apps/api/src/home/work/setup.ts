// Setup health for the people who run the setup: invites not accepted at the hotels in view (the
// Invited list's rule: naming one of them, or for the whole group), shared devices quiet for a day,
// live hotels with no shared device, hotels not live yet, modules switched off for the group, and
// how many people are in the group (one: just the owner so far).
import { FEATURE_KEYS, type HomeWork } from '@vento/shared'
import { and, count, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { invitations, members } from '../../db/schema/auth.ts'
import { devices } from '../../db/schema/tenancy.ts'
import { invitedTo, openInvite } from '../../team/rules.ts'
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
  const org = access.organizationId
  const ids = hotels.map((hotel) => hotel.id)
  const quietSince = new Date(now.getTime() - DAY_MS)
  const [invites, people, live] = await Promise.all([
    ids.length
      ? db
          .select({ n: count() })
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, org),
              openInvite(),
              or(...ids.map((id) => invitedTo(id))),
            ),
          )
      : [{ n: 0 }],
    db.select({ n: count() }).from(members).where(eq(members.organizationId, org)),
    ids.length
      ? db
          .select({
            propertyId: devices.propertyId,
            quiet: sql<number>`count(*) filter (where ${devices.lastSeenAt} is null
              or ${devices.lastSeenAt} < ${quietSince.toISOString()}::timestamptz)::int`,
          })
          .from(devices)
          .where(
            and(
              eq(devices.organizationId, org),
              inArray(devices.propertyId, ids),
              isNull(devices.revokedAt),
            ),
          )
          .groupBy(devices.propertyId)
      : [],
  ])
  const withDevices = new Set(live.map((row) => row.propertyId))
  return {
    invitesPending: invites[0]?.n ?? 0,
    devicesQuiet: live.reduce((sum, row) => sum + row.quiet, 0),
    hotelsWithoutDevices: hotels
      .filter((hotel) => hotel.live && !withDevices.has(hotel.id))
      .map((hotel) => ({ id: hotel.id, name: hotel.name })),
    hotelsNotLive: hotels.filter((hotel) => !hotel.live).length,
    modulesOff: FEATURE_KEYS.length - access.features.length,
    members: people[0]?.n ?? 0,
  }
}
