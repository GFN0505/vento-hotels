// Booking revisions arrive (Stage 4 brick 5): who a channel acts as, and storing each revision raw
// before anything is done with it, once per provider revision (a replay is a no-op).
import {
  CHANNEL_LOG_DAYS,
  type Feature,
  PERMISSION_KEYS,
  type Permission,
  type PermissionRule,
} from '@vento/shared'
import { and, eq, inArray, lt, notInArray, sql } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { channelConnections, channelEvents } from '../../db/schema/channels.ts'
import type { FetchedRevision } from '../../integrations/channels/provider.ts'
import type { Access } from '../../tenancy/access.ts'

type Db = Pick<Database, 'insert' | 'select'>
export type Connection = typeof channelConnections.$inferSelect

const CHANNEL_PERMISSIONS: readonly Permission[] = ['reservation.manage']

// The channel books, changes and cancels through the desk's services as itself ("Booking.com"):
// that one hotel of that one group, reservation.manage and nothing else, no person, no device.
export function channelAccess(
  organizationId: string,
  propertyId: string,
  features: Feature[],
  channelName: string,
): Access {
  const rules = Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      {
        allowed: CHANNEL_PERMISSIONS.includes(key),
        limit: key === 'stay.rate_override' ? '0' : null,
      },
    ]),
  ) as Record<Permission, PermissionRule>
  return {
    organizationId,
    userId: '',
    memberId: '',
    userName: channelName,
    role: 'viewer',
    allProperties: false,
    propertyIds: [propertyId],
    rules,
    features,
    deviceId: null,
  }
}

// Stores the revisions not stored yet. Returns the ids of every stored one still to work (new ones,
// and earlier copies whose work never finished), oldest revision first.
export async function storeRevisions(
  db: Db,
  connection: Pick<Connection, 'id' | 'organizationId' | 'propertyId' | 'provider'>,
  fetched: readonly FetchedRevision[],
): Promise<string[]> {
  if (fetched.length === 0) return []
  await db
    .insert(channelEvents)
    .values(
      fetched.map(({ summary, raw }) => ({
        organizationId: connection.organizationId,
        propertyId: connection.propertyId,
        connectionId: connection.id,
        provider: connection.provider,
        providerRevisionId: summary.providerRevisionId,
        providerBookingId: summary.providerBookingId,
        kind: summary.kind,
        channelName: summary.channelName,
        channelReference: summary.channelReference,
        revisionAt: summary.revisionAt,
        raw,
      })),
    )
    .onConflictDoNothing({
      target: [channelEvents.connectionId, channelEvents.providerRevisionId],
    })
  const rows = await db
    .select({ id: channelEvents.id, result: channelEvents.result, at: channelEvents.revisionAt })
    .from(channelEvents)
    .where(
      and(
        eq(channelEvents.connectionId, connection.id),
        inArray(
          channelEvents.providerRevisionId,
          fetched.map((f) => f.summary.providerRevisionId),
        ),
      ),
    )
  return rows
    .filter((row) => row.result === 'pending')
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
    .map((row) => row.id)
}

// NDPA: a worked revision keeps the guest's details (name, email, phone, notes) for CHANNEL_LOG_DAYS
// days, like the sync log; after that only what the booking was (channel, reference, dates, rooms,
// prices, result) stays. The reservation itself keeps the guest as any booking does. Revisions still
// being worked are left alone. Group by group, like every other query on these tables.
export async function purgeOldGuestDetails(
  db: Pick<Database, 'selectDistinct' | 'update'>,
  now = new Date(),
) {
  const before = new Date(now.getTime() - CHANNEL_LOG_DAYS * 86_400_000)
  const groups = await db
    .selectDistinct({ organizationId: channelConnections.organizationId })
    .from(channelConnections)
  let total = 0
  for (const { organizationId } of groups) {
    const done = await db
      .update(channelEvents)
      .set({
        raw: sql`(${channelEvents.raw} - 'customer' - 'notes') || '{"guest_removed": true}'::jsonb`,
        updatedAt: now,
      })
      .where(
        and(
          eq(channelEvents.organizationId, organizationId),
          lt(channelEvents.receivedAt, before),
          notInArray(channelEvents.result, ['pending', 'waiting']),
          sql`not (${channelEvents.raw} ? 'guest_removed')`,
        ),
      )
      .returning({ id: channelEvents.id })
    total += done.length
  }
  return total
}
