// The Rate calendar's channel status line and Channels › Sync log (spec: flow 3, 4): whoever reads
// the rate calendar at the hotel. The line says not connected, nothing mapped, up to date (and
// since when), sending, or failing (when, and when it retries). The log lists each push, newest
// first, with what it covered and how it went; filters by result and date.
import {
  type ChannelLog,
  type ChannelLogInput,
  type ChannelPushRow,
  type ChannelStatus,
  channelLogInputSchema,
  pageOffset,
  RATES_READERS,
} from '@vento/shared'
import { and, count, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import { ariChanges, channelPushes, type PushRange } from '../db/schema/channels.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, can, requireListableHotel } from '../tenancy/access.ts'
import { mappedPairs } from './ari.ts'
import { type ChannelDeps, requireChannelsRead } from './context.ts'
import { connectionOf } from './settings.ts'

type Db = ChannelDeps['db']

async function timeZoneOf(db: Pick<Db, 'select'>, propertyId: string) {
  const [row] = await db
    .select({ timeZone: properties.timeZone })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return row?.timeZone ?? 'Africa/Lagos'
}

export async function channelStatus(
  deps: Pick<ChannelDeps, 'db'>,
  access: Access,
  input: { propertyId: string },
): Promise<ChannelStatus> {
  const off = (timeZone = 'Africa/Lagos'): ChannelStatus => ({
    state: 'off',
    canEdit: false,
    lastSuccessAt: null,
    failedAt: null,
    retryAt: null,
    timeZone,
  })
  // The calendar asks on every load: a switched-off module or no rates access shows no line.
  if (!access.features.includes('booking_engine')) return off()
  if (!RATES_READERS.some((permission) => can(access, permission))) return off()
  requireChannelsRead(access)
  const hotel = await requireListableHotel(deps.db, access, input.propertyId)
  const timeZone = await timeZoneOf(deps.db, hotel.id)
  const base = {
    canEdit: can(access, 'rates.edit'),
    lastSuccessAt: null,
    failedAt: null,
    retryAt: null,
    timeZone,
  }
  const connection = await connectionOf(deps.db, access, hotel.id)
  if (!connection?.connected) return { ...base, state: 'not_connected' }
  const lastSuccessAt = connection.lastSuccessAt?.toISOString() ?? null
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  if ((await mappedPairs(deps.db, scope)).length === 0) {
    return { ...base, lastSuccessAt, state: 'nothing_mapped' }
  }
  const open = await deps.db
    .select({
      status: channelPushes.status,
      updatedAt: channelPushes.updatedAt,
      nextAttemptAt: channelPushes.nextAttemptAt,
    })
    .from(channelPushes)
    .where(
      and(
        eq(channelPushes.organizationId, access.organizationId),
        eq(channelPushes.propertyId, hotel.id),
        inArray(channelPushes.status, ['queued', 'sending', 'retrying']),
      ),
    )
  const retrying = open.filter((row) => row.status === 'retrying')
  if (retrying.length > 0) {
    const failedAt = new Date(
      retrying.reduce((late, row) => Math.max(row.updatedAt.getTime(), late), 0),
    )
    const retryAt = retrying.reduce<Date | null>(
      (soon, row) =>
        row.nextAttemptAt && (!soon || row.nextAttemptAt < soon) ? row.nextAttemptAt : soon,
      null,
    )
    return {
      ...base,
      state: 'failing',
      lastSuccessAt,
      failedAt: failedAt.toISOString(),
      retryAt: retryAt?.toISOString() ?? null,
    }
  }
  // A push that gave up after 24 hours and nothing has succeeded since.
  const [lastFailed] = await deps.db
    .select({ finishedAt: channelPushes.finishedAt })
    .from(channelPushes)
    .where(
      and(
        eq(channelPushes.organizationId, access.organizationId),
        eq(channelPushes.propertyId, hotel.id),
        eq(channelPushes.status, 'failed'),
      ),
    )
    .orderBy(desc(channelPushes.finishedAt))
    .limit(1)
  if (
    lastFailed?.finishedAt &&
    (!connection.lastSuccessAt || lastFailed.finishedAt > connection.lastSuccessAt)
  ) {
    return {
      ...base,
      state: 'failing',
      lastSuccessAt,
      failedAt: lastFailed.finishedAt.toISOString(),
    }
  }
  const [waiting] = await deps.db
    .select({ id: ariChanges.id })
    .from(ariChanges)
    .where(
      and(
        eq(ariChanges.organizationId, access.organizationId),
        eq(ariChanges.propertyId, hotel.id),
        isNull(ariChanges.pushId),
      ),
    )
    .limit(1)
  if (waiting || open.length > 0) return { ...base, state: 'sending', lastSuccessAt }
  return { ...base, state: 'up_to_date', lastSuccessAt }
}

function rowOf(
  row: typeof channelPushes.$inferSelect,
  typeNames: ReadonlyMap<string, string>,
): ChannelPushRow {
  const ranges: PushRange[] =
    row.kind === 'full_resync' && row.ranges.length === 0 ? [] : row.ranges
  const all = row.kind === 'full_resync' || ranges.some((range) => range.roomTypeId === null)
  const ids = [...new Set(ranges.flatMap((range) => (range.roomTypeId ? [range.roomTypeId] : [])))]
  const names = ids.map((id) => typeNames.get(id) ?? 'A removed room type').sort()
  const kinds = new Set(ranges.map((range) => range.kind))
  return {
    id: row.id,
    at: (row.finishedAt ?? row.startedAt ?? row.createdAt).toISOString(),
    kind: row.kind,
    status: row.status,
    roomTypes: all ? 'All room types' : names.join(', '),
    from: row.fromDate,
    to: row.toDate,
    what:
      row.kind === 'full_resync'
        ? ['availability', 'rates', 'restrictions']
        : (['availability', 'rates', 'restrictions'] as const).filter((kind) => kinds.has(kind)),
    attempts: row.attempts,
    message: row.message,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    values: row.status === 'sent' ? row.valuesSent : null,
    providerTaskIds: row.providerTaskIds,
    requestedByName: row.requestedByName,
  }
}

export async function listPushes(
  deps: Pick<ChannelDeps, 'db'>,
  access: Access,
  input: ChannelLogInput,
): Promise<ChannelLog> {
  requireChannelsRead(access)
  const ask = channelLogInputSchema.parse(input)
  const hotel = await requireListableHotel(deps.db, access, ask.propertyId)
  const timeZone = await timeZoneOf(deps.db, hotel.id)
  const localDay = sql`(${channelPushes.createdAt} at time zone ${timeZone})::date`
  const filters: (SQL | undefined)[] = [
    eq(channelPushes.organizationId, access.organizationId),
    eq(channelPushes.propertyId, hotel.id),
    ask.status ? eq(channelPushes.status, ask.status) : undefined,
    ask.from ? sql`${localDay} >= ${ask.from}::date` : undefined,
    ask.to ? sql`${localDay} <= ${ask.to}::date` : undefined,
  ]
  const where = and(...filters)
  const [rows, [total], types] = await Promise.all([
    deps.db
      .select()
      .from(channelPushes)
      .where(where)
      .orderBy(desc(channelPushes.createdAt), desc(channelPushes.id))
      .limit(ask.pageSize)
      .offset(pageOffset(ask)),
    deps.db.select({ n: count() }).from(channelPushes).where(where),
    deps.db
      .select({ id: roomTypes.id, name: roomTypes.name })
      .from(roomTypes)
      .where(
        and(
          eq(roomTypes.organizationId, access.organizationId),
          eq(roomTypes.propertyId, hotel.id),
        ),
      ),
  ])
  const typeNames = new Map(types.map((type) => [type.id, type.name]))
  return {
    items: rows.map((row) => rowOf(row, typeNames)),
    page: ask.page,
    pageSize: ask.pageSize,
    total: total?.n ?? 0,
    timeZone,
  }
}
