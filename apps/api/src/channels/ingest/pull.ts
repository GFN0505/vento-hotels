// channels.pull (spec: "Jobs"): asks the provider for the hotel's booking revisions not yet
// acknowledged, stores each raw (card data already removed by the adapter), works them in the
// provider's order and acknowledges what was worked. Run when Channex's webhook calls, and every 5
// minutes as a backstop (and the only way when no webhook is set up). The provider is asked outside
// any transaction. Demo channels keep nothing waiting: only stored revisions due are worked.
import { CHANNEL_WAIT_MINUTES, FEATURES } from '@vento/shared'
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm'
import { channelConnections, channelEvents } from '../../db/schema/channels.ts'
import { organizationFeatures } from '../../db/schema/governance.ts'
import { ChannelProviderUnavailable } from '../../integrations/channels/provider.ts'
import { reportError } from '../../observability/errors.ts'
import { logger } from '../../observability/log.ts'
import { openSecret } from '../../paystack/secrets.ts'
import { type ChannelDeps, providerOf } from '../context.ts'
import { ackWorked, dueEvents, processEvent } from './process.ts'
import { storeRevisions } from './store.ts'

export const PULL_EVERY_MINUTES = 5

export async function pullHotel(deps: ChannelDeps, propertyId: string, now = new Date()) {
  const [connection] = await deps.db
    .select()
    .from(channelConnections)
    .where(
      and(eq(channelConnections.propertyId, propertyId), eq(channelConnections.connected, true)),
    )
  if (!connection) return { stored: 0 }
  if (connection.provider === 'demo' && !deps.channels.demoAllowed) return { stored: 0 }
  let stored = 0
  if (connection.provider !== 'demo') {
    const provider = providerOf(deps.channels, connection.provider)
    const apiKey = connection.apiKeySealed ? openSecret(connection.apiKeySealed) : ''
    try {
      const fetched = await provider.fetchRevisions({
        providerPropertyId: connection.providerPropertyId,
        apiKey,
      })
      stored = (await storeRevisions(deps.db, connection, fetched)).length
    } catch (error) {
      // Not answering now: the next pull asks again; what's stored is still worked below.
      if (!(error instanceof ChannelProviderUnavailable)) reportError(error, 'channels.pull')
      else logger.warn({ connectionId: connection.id }, 'Channel manager not answering a pull')
    }
    await deps.db
      .update(channelConnections)
      .set({ lastPulledAt: now })
      .where(eq(channelConnections.id, connection.id))
  }
  const scope = { organizationId: connection.organizationId, propertyId }
  for (const id of await dueEvents(deps.db, scope, now, CHANNEL_WAIT_MINUTES)) {
    await processEvent(deps, id, now)
  }
  await ackWorked(deps, connection.id, now)
  return { stored }
}

const ON_BY_DEFAULT = FEATURES.booking_engine.released || process.env.VENTO_ALL_FEATURES === 'true'

// Hotels to pull now: connected Channex hotels not pulled for 5 minutes, and any connected hotel
// with a stored revision due or one worked but not acknowledged. Only groups with channels on.
export async function hotelsToPull(deps: ChannelDeps, now = new Date()): Promise<string[]> {
  const stale = new Date(now.getTime() - PULL_EVERY_MINUTES * 60_000)
  const rows = await deps.db
    .select({ propertyId: channelConnections.propertyId })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.connected, true),
        sql`coalesce((select f.enabled from ${organizationFeatures} f where f.organization_id = ${channelConnections.organizationId} and f.feature = 'booking_engine'), ${deps.channels.allFeatures || ON_BY_DEFAULT})`,
        or(
          and(
            eq(channelConnections.provider, 'channex'),
            or(isNull(channelConnections.lastPulledAt), lt(channelConnections.lastPulledAt, stale)),
          ),
          sql`exists (select 1 from ${channelEvents} e where e.connection_id = ${channelConnections.id}
            and (e.result in ('pending', 'waiting')
              or (e.acked_at is null and e.result not in ('pending', 'waiting'))))`,
        ),
      ),
    )
  return rows.map((row) => row.propertyId)
}
