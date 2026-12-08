// A full resync for every connected hotel a change reaches, queued in the change's transaction:
// a tax rate added, scheduled or cancelled moves the all-in price of every night it covers, so
// those hotels send everything again. The NOTIFY wakes the push on commit, as for ARI changes.
import { and, eq, inArray, sql } from 'drizzle-orm'
import { channelConnections } from '../db/schema/channels.ts'
import { CHANNELS_NOTIFY } from './changes.ts'
import { queueResync } from './settings.ts'

type Tx = Parameters<typeof queueResync>[0]

export async function resyncHotels(
  tx: Tx,
  organizationId: string,
  propertyIds: readonly string[],
  requestedByName: string,
): Promise<void> {
  if (propertyIds.length === 0) return
  const connections = await tx
    .select({
      id: channelConnections.id,
      organizationId: channelConnections.organizationId,
      propertyId: channelConnections.propertyId,
    })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.organizationId, organizationId),
        inArray(channelConnections.propertyId, [...propertyIds]),
        eq(channelConnections.connected, true),
      ),
    )
  for (const connection of connections) {
    await queueResync(tx, connection, requestedByName)
    await tx.execute(sql`select pg_notify(${CHANNELS_NOTIFY}, ${connection.propertyId})`)
  }
}
