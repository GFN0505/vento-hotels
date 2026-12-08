// The one way a transaction tells channels something changed (spec: "Main path"): an `ari_change`
// row per room type (or every type) and kind, with the nights it covers, written in the same
// transaction as the change, so a rollback writes nothing. Only for hotels with a live connection:
// the insert is conditional, one statement, and takes no lock beyond the row it adds. On commit,
// Postgres delivers a NOTIFY on `vento_channels` naming the hotel, which wakes the push job
// (jobs/queue.ts); the job's minute tick catches anything a missed notification leaves behind.
import type { AriChangeKind } from '@vento/shared'
import { FEATURES } from '@vento/shared'
import { and, eq, isNotNull, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ariChanges, channelConnections, channelMappings } from '../db/schema/channels.ts'
import { organizationFeatures } from '../db/schema/governance.ts'

export const CHANNELS_NOTIFY = 'vento_channels'

export type AriChange = {
  kind: AriChangeKind
  // Null: every room type (or every rate plan) of the hotel.
  roomTypeId: string | null
  ratePlanId: string | null
  // Nights, both included.
  from: string
  to: string
}

type Executor = Pick<Database, 'execute'>

// Whether the booking engine is on when the group has no switch row of its own: released, or every
// module on (VENTO_ALL_FEATURES, local and browser tests; read as the API reads it, decision 0021).
const ON_BY_DEFAULT = FEATURES.booking_engine.released || process.env.VENTO_ALL_FEATURES === 'true'

export async function noteAriChanges(
  tx: Executor,
  scope: { organizationId: string; propertyId: string },
  changes: readonly AriChange[],
): Promise<void> {
  const rows = changes.filter((change) => change.from <= change.to)
  if (rows.length === 0) return
  await tx.execute(sql`
    with added as (
      insert into ${ariChanges} (organization_id, property_id, room_type_id, rate_plan_id, kind, from_date, to_date)
      select ${scope.organizationId}::uuid, ${scope.propertyId}::uuid, k.room_type_id, k.rate_plan_id,
        k.kind::ari_change_kind, k.from_date, k.to_date
      from unnest(
        ${sql.param(rows.map((r) => r.roomTypeId))}::uuid[],
        ${sql.param(rows.map((r) => r.ratePlanId))}::uuid[],
        ${sql.param(rows.map((r) => r.kind))}::text[],
        ${sql.param(rows.map((r) => r.from))}::date[],
        ${sql.param(rows.map((r) => r.to))}::date[]
      ) as k(room_type_id, rate_plan_id, kind, from_date, to_date)
      where exists (
        select 1 from ${channelConnections} c
        where c.organization_id = ${scope.organizationId}::uuid
          and c.property_id = ${scope.propertyId}::uuid and c.connected
      ) and coalesce((
        select f.enabled from ${organizationFeatures} f
        where f.organization_id = ${scope.organizationId}::uuid and f.feature = 'booking_engine'
      ), ${ON_BY_DEFAULT})
      returning property_id
    )
    select pg_notify(${CHANNELS_NOTIFY}, ${scope.propertyId}) from (select 1 from added limit 1) a`)
}

// Nights booked or released per room type (keys "roomTypeId:date"), as one change per type.
export function availabilityChanges(keys: Iterable<string>): AriChange[] {
  const byType = new Map<string, { from: string; to: string }>()
  for (const key of keys) {
    const [roomTypeId = '', date = ''] = key.split(':')
    const seen = byType.get(roomTypeId)
    if (!seen) byType.set(roomTypeId, { from: date, to: date })
    else {
      if (date < seen.from) seen.from = date
      if (date > seen.to) seen.to = date
    }
  }
  return [...byType].map(([roomTypeId, range]) => ({
    kind: 'availability' as const,
    roomTypeId,
    ratePlanId: null,
    ...range,
  }))
}

// A room type or rate plan archived (closing) or restored: its mapped rows are sent once more as
// closed (0 rooms, stop sell) on the next push, or that pending close is called off. The caller
// also notes an ARI change, which wakes the push.
export async function setClosing(
  tx: Pick<Database, 'update'>,
  scope: { organizationId: string; propertyId: string },
  target: { roomTypeId: string } | { ratePlanId: string },
  closing: boolean,
): Promise<void> {
  await tx
    .update(channelMappings)
    .set({ closePending: closing, updatedAt: new Date() })
    .where(
      and(
        eq(channelMappings.organizationId, scope.organizationId),
        eq(channelMappings.propertyId, scope.propertyId),
        'roomTypeId' in target
          ? eq(channelMappings.roomTypeId, target.roomTypeId)
          : eq(channelMappings.ratePlanId, target.ratePlanId),
        // Only rows that were being sent need closing; a restore calls off any pending one.
        closing
          ? and(
              eq(channelMappings.on, true),
              or(
                isNotNull(channelMappings.providerRoomTypeId),
                isNotNull(channelMappings.providerRatePlanId),
              ),
            )
          : undefined,
      ),
    )
}
