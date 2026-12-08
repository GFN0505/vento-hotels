// Booking revisions arrive (Stage 4 brick 5): who a channel acts as, and storing each revision raw
// before anything is done with it, once per provider revision (a replay is a no-op).
import { type Feature, PERMISSION_KEYS, type Permission, type PermissionRule } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { type channelConnections, channelEvents } from '../../db/schema/channels.ts'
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
