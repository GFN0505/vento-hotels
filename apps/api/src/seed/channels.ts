// The demo's channel manager (spec: docs/specs/stage-4-channel-send.md, "Demo seed"): Kora Victoria
// Island connected to Demo channels two days ago, with Booking.com, Expedia and Airbnb mapped for
// every room type and BAR. The sync log as if Vento had been sending since: the full resync after
// Connect, an Executive King availability change, a BAR price change that failed once and went
// through on its retry a minute later, and a Deluxe King change a few minutes ago. Kora Ikeja is
// not connected. Safe to run on a group that has no connection yet (the one-off checks that first).
import { addDays, demoProviderRatePlanId, demoProviderRoomTypeId } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { everything, windowFrom } from '../channels/push.ts'
import {
  channelConnections,
  channelMappings,
  channelPushes,
  type PushRange,
} from '../db/schema/channels.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { DEMO_CHANNELS, DEMO_FAILURE } from '../integrations/channels/mock/provider.ts'
import type { Tx } from '../reservations/context.ts'

type Context = { organizationId: string; vi: string; actor: Actor }

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export async function seedChannels(tx: Tx, context: Context, now = new Date()): Promise<string[]> {
  const { organizationId, vi, actor } = context
  const scope = { organizationId, propertyId: vi }
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, vi))
  if (!hotel) throw new Error('The demo needs Kora Victoria Island')
  const types = await tx
    .select({ id: roomTypes.id, code: roomTypes.code, name: roomTypes.name })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.organizationId, organizationId),
        eq(roomTypes.propertyId, vi),
        isNull(roomTypes.archivedAt),
      ),
    )
  const [bar] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(
      and(
        eq(ratePlans.organizationId, organizationId),
        eq(ratePlans.propertyId, vi),
        eq(ratePlans.code, 'BAR'),
        isNull(ratePlans.archivedAt),
      ),
    )
  if (!bar || types.length === 0) throw new Error('The demo needs room types and BAR at VI')

  const connectedAt = new Date(now.getTime() - 2 * 24 * HOUR)
  const [connection] = await tx
    .insert(channelConnections)
    .values({
      ...scope,
      provider: 'demo',
      connected: true,
      providerPropertyId: `demo-${vi}`,
      channels: [...DEMO_CHANNELS],
      connectedAt,
      connectedByName: actor.userName,
      lastSuccessAt: new Date(now.getTime() - 12 * MINUTE),
      createdAt: connectedAt,
      updatedAt: connectedAt,
    })
    .returning({ id: channelConnections.id })
  if (!connection) throw new Error('connection not saved')
  await tx.insert(channelMappings).values(
    DEMO_CHANNELS.flatMap((channel) =>
      types.map((type) => ({
        ...scope,
        channelId: channel.id,
        roomTypeId: type.id,
        ratePlanId: bar.id,
        on: true,
        providerRoomTypeId: demoProviderRoomTypeId(type.id),
        providerRatePlanId: demoProviderRatePlanId(type.id, bar.id),
        createdAt: connectedAt,
        updatedAt: connectedAt,
      })),
    ),
  )
  await recordAudit(tx, actor, {
    action: 'channel_connection.connected',
    entityType: 'channel_connection',
    entityId: connection.id,
    propertyId: vi,
    businessDate: hotel.businessDate,
    before: null,
    after: {
      provider: 'demo',
      providerPropertyId: `demo-${vi}`,
      key: null,
      channels: DEMO_CHANNELS.map((channel) => channel.name),
    },
  })

  const typeId = (code: string) => types.find((type) => type.code === code)?.id ?? null
  const today = hotel.businessDate
  const change = (
    kind: PushRange['kind'],
    code: string | null,
    from: string,
    to: string,
  ): PushRange => ({
    kind,
    roomTypeId: code ? typeId(code) : null,
    ratePlanId: kind === 'availability' ? null : bar.id,
    from,
    to,
  })
  const at = (msAgo: number) => new Date(now.getTime() - msAgo)
  const pushes: (typeof channelPushes.$inferInsert)[] = [
    {
      kind: 'full_resync' as const,
      ranges: everything(windowFrom(today)),
      fromDate: today,
      toDate: windowFrom(today).to,
      requestedByName: actor.userName,
      valuesSent: types.length * 38,
      startedAt: at(2 * 24 * HOUR - 8_000),
      finishedAt: at(2 * 24 * HOUR - 21_000),
    },
    {
      kind: 'change' as const,
      ranges: [change('availability', 'EXK', today, addDays(today, 2))],
      fromDate: today,
      toDate: addDays(today, 2),
      valuesSent: 1,
      startedAt: at(3 * HOUR),
      finishedAt: at(3 * HOUR - 2_000),
    },
    {
      // Failed once (the provider was down), sent on its retry a minute later.
      kind: 'change' as const,
      ranges: [change('rates', null, addDays(today, 7), addDays(today, 13))],
      fromDate: addDays(today, 7),
      toDate: addDays(today, 13),
      attempts: 2,
      message: DEMO_FAILURE,
      firstFailedAt: at(50 * MINUTE),
      valuesSent: types.length,
      startedAt: at(49 * MINUTE),
      finishedAt: at(49 * MINUTE - 2_000),
    },
    {
      kind: 'change' as const,
      ranges: [change('availability', 'DLK', today, today)],
      fromDate: today,
      toDate: today,
      valuesSent: 1,
      startedAt: at(12 * MINUTE + 2_000),
      finishedAt: at(12 * MINUTE),
    },
  ].map((push) => ({
    ...scope,
    connectionId: connection.id,
    status: 'sent' as const,
    attempts: 1,
    ...push,
    createdAt: push.startedAt,
    updatedAt: push.finishedAt,
  }))
  await tx.insert(channelPushes).values(pushes)

  return [
    'Kora Victoria Island is on Demo channels: Booking.com, Expedia and Airbnb, every room type on BAR (Rates & channels › Channels)',
    'Its sync log shows a BAR price push that failed once and went through on its retry; Kora Ikeja is not connected',
  ]
}
