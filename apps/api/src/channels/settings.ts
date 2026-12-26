// Rates & channels › Channels (spec: flow 1, 2, 5, 6): connect the hotel to Channex (or Demo channels
// on local and test servers), map each room type × rate plan to the channels the provider reports,
// ask for a full resync, disconnect with a reason. rates.edit at the hotel, behind booking_engine.
// The provider is asked outside any transaction; the key is sealed and never returned, logged or
// audited ("••••4f2a" only). Every change is audited; another group's or hotel's ids are not found.
import { isDeepStrictEqual } from 'node:util'
import { ORPCError } from '@orpc/server'
import {
  type ChannelSettings as ChannelSettingsView,
  type ConnectChannelsInput,
  connectChannelsSchema,
  type DisconnectChannelsInput,
  demoProviderRatePlanId,
  demoProviderRoomTypeId,
  disconnectChannelsSchema,
  type SaveChannelMappingInput,
  saveChannelMappingSchema,
} from '@vento/shared'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import {
  ariChanges,
  channelConnections,
  channelMappings,
  channelPushes,
  type StoredChannel,
  type StoredProviderRooms,
} from '../db/schema/channels.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { NOT_ANSWERING, WRONG_CREDENTIALS } from '../integrations/channels/channex/client.ts'
import {
  type ChannelCredentials,
  ChannelProviderRejected,
} from '../integrations/channels/provider.ts'
import { newWebhookToken, openSecret, sealSecret } from '../paystack/secrets.ts'
import {
  holdRatesProperty,
  loadRatesProperty,
  type RatesProperty,
  type Tx,
} from '../rates/context.ts'
import { loadRoomTypes } from '../rates/guards.ts'
import type { Access } from '../tenancy/access.ts'
import { type ChannelDeps, nudgePush, providerOf, requireChannelsEdit } from './context.ts'

type Db = ChannelDeps['db']
type Reader = Pick<Db, 'select'>
type ConnectionRow = typeof channelConnections.$inferSelect

const scopeOf = (access: Access, propertyId: string) => ({
  organizationId: access.organizationId,
  propertyId,
})

export async function connectionOf(db: Reader, access: Access, propertyId: string) {
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.organizationId, access.organizationId),
        eq(channelConnections.propertyId, propertyId),
      ),
    )
  return row ?? null
}

// Where Channex sends booking events for the hotel: the token in the path is the only key.
export const webhookUrlOf = (deps: ChannelDeps, token: string) =>
  `${(deps.channels.publicBaseUrl ?? '').replace(/\/$/, '')}/webhooks/channels/${token}`

const keyHint = (row: Pick<ConnectionRow, 'apiKeyLast4'>) =>
  row.apiKeyLast4 ? `••••${row.apiKeyLast4}` : null

async function readSettings(
  deps: ChannelDeps,
  db: Reader,
  access: Access,
  hotel: RatesProperty,
): Promise<ChannelSettingsView> {
  const scope = scopeOf(access, hotel.id)
  const [connection, types, plans, mapping] = await Promise.all([
    connectionOf(db, access, hotel.id),
    loadRoomTypes(db, scope, true),
    db
      .select({
        id: ratePlans.id,
        name: ratePlans.name,
        code: ratePlans.code,
        archivedAt: ratePlans.archivedAt,
        bookableBy: ratePlans.bookableBy,
        sortOrder: ratePlans.sortOrder,
      })
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.organizationId, access.organizationId),
          eq(ratePlans.propertyId, hotel.id),
        ),
      )
      .orderBy(ratePlans.sortOrder, ratePlans.name),
    db
      .select()
      .from(channelMappings)
      .where(
        and(
          eq(channelMappings.organizationId, access.organizationId),
          eq(channelMappings.propertyId, hotel.id),
        ),
      ),
  ])
  const mappedTypes = new Set(mapping.map((row) => row.roomTypeId))
  const mappedPlans = new Set(mapping.map((row) => row.ratePlanId))
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    demoAllowed: deps.channels.demoAllowed,
    connection: connection
      ? {
          provider: connection.provider,
          connected: connection.connected,
          providerPropertyId: connection.providerPropertyId,
          keyHint: keyHint(connection),
          connectedAt: connection.connectedAt?.toISOString() ?? null,
          connectedByName: connection.connectedByName,
          disconnectedAt: connection.disconnectedAt?.toISOString() ?? null,
          disconnectReason: connection.disconnectReason,
          channels: connection.channels,
          providerRooms: connection.providerRooms,
          webhookUrl:
            connection.provider === 'channex' && connection.webhookTokenSealed
              ? webhookUrlOf(deps, openSecret(connection.webhookTokenSealed))
              : null,
        }
      : null,
    // Active types, and archived ones still on the mapping ("Archived · not sent").
    roomTypes: types
      .filter((type) => !type.archived || mappedTypes.has(type.id))
      .map((type) => ({ id: type.id, name: type.name, archived: type.archived })),
    // Plans anyone can book (never corporate-only), and archived ones still on the mapping.
    ratePlans: plans
      .filter(
        (plan) => plan.bookableBy === 'anyone' && (!plan.archivedAt || mappedPlans.has(plan.id)),
      )
      .map((plan) => ({
        id: plan.id,
        name: plan.name,
        code: plan.code,
        archived: plan.archivedAt !== null,
      })),
    mapping: mapping.map((row) => ({
      channelId: row.channelId,
      roomTypeId: row.roomTypeId,
      ratePlanId: row.ratePlanId,
      on: row.on,
      providerRoomTypeId: row.providerRoomTypeId,
      providerRatePlanId: row.providerRatePlanId,
    })),
  }
}

export async function getChannelSettings(
  deps: ChannelDeps,
  access: Access,
  input: { propertyId: string },
): Promise<ChannelSettingsView> {
  requireChannelsEdit(access)
  const hotel = await loadRatesProperty(deps.db, access, input.propertyId)
  return readSettings(deps, deps.db, access, hotel)
}

// --- Connect --------------------------------------------------------------------------------------

const credentialsProblem = (message: string, field?: string) =>
  new ORPCError('BAD_REQUEST', {
    message,
    data: { code: 'PROVIDER_REJECTED', ...(field ? { field } : {}) },
  })

// Asks the provider whether the property answers to the key, and what it has: its channels, room
// types and rate plans. Outside any transaction.
async function askProvider(
  deps: ChannelDeps,
  provider: 'channex' | 'demo',
  credentials: ChannelCredentials,
): Promise<{ channels: StoredChannel[]; rooms: StoredProviderRooms }> {
  const client = providerOf(deps.channels, provider)
  try {
    await client.checkConnection(credentials)
    const [channels, rooms] = await Promise.all([
      client.listChannels(credentials),
      client.listProviderRooms(credentials),
    ])
    return { channels, rooms }
  } catch (error) {
    if (error instanceof ChannelProviderRejected) {
      throw credentialsProblem(
        error.message === WRONG_CREDENTIALS ? WRONG_CREDENTIALS : error.message,
        'providerPropertyId',
      )
    }
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: NOT_ANSWERING,
      data: { code: 'PROVIDER_UNAVAILABLE' },
    })
  }
}

// A full resync for the hotel, unless one is already waiting. Returns whether one was added.
export async function queueResync(
  tx: Tx,
  connection: Pick<ConnectionRow, 'id' | 'organizationId' | 'propertyId'>,
  requestedByName: string,
): Promise<boolean> {
  const [waiting] = await tx
    .select({ id: channelPushes.id })
    .from(channelPushes)
    .where(
      and(
        eq(channelPushes.propertyId, connection.propertyId),
        eq(channelPushes.kind, 'full_resync'),
        eq(channelPushes.status, 'queued'),
      ),
    )
  if (waiting) return false
  await tx.insert(channelPushes).values({
    organizationId: connection.organizationId,
    propertyId: connection.propertyId,
    connectionId: connection.id,
    kind: 'full_resync',
    status: 'queued',
    requestedByName,
  })
  return true
}

async function lockConnection(tx: Tx, access: Access, propertyId: string) {
  const [row] = await tx
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.organizationId, access.organizationId),
        eq(channelConnections.propertyId, propertyId),
      ),
    )
    .for('update')
  return row ?? null
}

export const CHANNEX_PROPERTY_TAKEN = 'That Channex property is already connected to another hotel.'

const channexPropertyTaken = () =>
  new ORPCError('BAD_REQUEST', {
    message: CHANNEX_PROPERTY_TAKEN,
    data: { code: 'PROVIDER_PROPERTY_TAKEN', field: 'providerPropertyId' },
  })

// One Channex property feeds one hotel (any group's): two hotels on it would overwrite each other.
// The partial unique index is the last line; this answers in words first.
async function requireFreeChannexProperty(
  tx: Tx,
  propertyId: string,
  credentials: ChannelCredentials,
) {
  const [taken] = await tx
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.provider, 'channex'),
        eq(channelConnections.providerPropertyId, credentials.providerPropertyId),
        eq(channelConnections.connected, true),
        ne(channelConnections.propertyId, propertyId),
      ),
    )
    .limit(1)
  if (taken) throw channexPropertyTaken()
}

const notConnected = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Connect a channel manager first.',
    data: { code: 'NOT_CONNECTED' },
  })

export async function connectChannels(
  deps: ChannelDeps,
  access: Access,
  input: ConnectChannelsInput,
): Promise<ChannelSettingsView> {
  requireChannelsEdit(access)
  const ask = connectChannelsSchema.parse(input)
  if (ask.provider === 'demo' && !deps.channels.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo channels are for local servers only.' })
  }
  const found = await loadRatesProperty(deps.db, access, ask.propertyId)
  const credentials: ChannelCredentials =
    ask.provider === 'demo'
      ? { providerPropertyId: `demo-${found.id}`, apiKey: '' }
      : { providerPropertyId: ask.providerPropertyId ?? '', apiKey: ask.apiKey ?? '' }
  const reported = await askProvider(deps, ask.provider, credentials)
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, found.id)
    const before = await lockConnection(tx, access, hotel.id)
    if (ask.provider === 'channex') await requireFreeChannexProperty(tx, hotel.id, credentials)
    const now = new Date()
    // Stage 4 brick 5: Channex's webhook address, kept across reconnects so it needn't be set again.
    const webhook =
      ask.provider === 'channex' && !before?.webhookTokenHash ? newWebhookToken() : null
    const values = {
      ...(webhook
        ? { webhookTokenHash: webhook.hash, webhookTokenSealed: sealSecret(webhook.token) }
        : {}),
      provider: ask.provider,
      connected: true,
      providerPropertyId: credentials.providerPropertyId,
      apiKeySealed: ask.provider === 'channex' ? sealSecret(credentials.apiKey) : null,
      apiKeyLast4: ask.provider === 'channex' ? credentials.apiKey.slice(-4) : null,
      channels: reported.channels,
      providerRooms: reported.rooms,
      connectedAt: now,
      connectedByName: access.userName,
      disconnectedAt: null,
      disconnectReason: null,
      failedAttempts: 0,
      alertedAt: null,
      pushingSince: null,
      updatedAt: now,
    }
    const [connection] = await tx
      .insert(channelConnections)
      .values({ ...scopeOf(access, hotel.id), ...values })
      .onConflictDoUpdate({ target: channelConnections.propertyId, set: values })
      .returning()
      .catch((error: unknown) => {
        // Another hotel connected the same Channex property at the same moment.
        if (isUniqueViolation(error)) throw channexPropertyTaken()
        throw error
      })
    if (!connection) throw new Error('connection not saved')
    // Another provider or property: the old provider's ids mean nothing there.
    if (
      before &&
      (before.provider !== connection.provider ||
        before.providerPropertyId !== connection.providerPropertyId)
    ) {
      await tx
        .update(channelMappings)
        .set({ providerRoomTypeId: null, providerRatePlanId: null, on: false, updatedAt: now })
        .where(eq(channelMappings.propertyId, hotel.id))
    }
    await recordAudit(tx, access, {
      action: 'channel_connection.connected',
      entityType: 'channel_connection',
      entityId: connection.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: before
        ? {
            provider: before.provider,
            connected: before.connected,
            providerPropertyId: before.providerPropertyId,
            key: keyHint(before),
          }
        : null,
      after: {
        provider: connection.provider,
        providerPropertyId: connection.providerPropertyId,
        key: keyHint(connection),
        channels: reported.channels.map((channel) => channel.name),
      },
    })
    await queueResync(tx, connection, access.userName)
    return hotel
  })
  nudgePush(deps.queue, hotel.id)
  return readSettings(deps, deps.db, access, hotel)
}

// --- Refresh --------------------------------------------------------------------------------------

const namesOf = (row: Pick<ConnectionRow, 'channels' | 'providerRooms'>) => ({
  channels: row.channels.map((channel) => channel.name),
  roomTypes: row.providerRooms.roomTypes.map((type) => type.title),
  ratePlans: row.providerRooms.ratePlans.map((plan) => plan.title),
})

// What the provider has now (a channel, room type or rate plan added since Connect), on the saved
// key. The mapping stays as it is, so nothing is sent: Save mapping does that.
export async function refreshChannels(
  deps: ChannelDeps,
  access: Access,
  input: { propertyId: string },
): Promise<ChannelSettingsView> {
  requireChannelsEdit(access)
  const found = await loadRatesProperty(deps.db, access, input.propertyId)
  const asked = await connectionOf(deps.db, access, found.id)
  if (!asked?.connected) throw notConnected()
  const reported = await askProvider(deps, asked.provider, {
    providerPropertyId: asked.providerPropertyId,
    apiKey: asked.apiKeySealed ? openSecret(asked.apiKeySealed) : '',
  })
  await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, found.id)
    const before = await lockConnection(tx, access, hotel.id)
    if (!before?.connected) throw notConnected()
    // Connected to something else while the provider was answering: these lists aren't its own.
    if (
      before.provider !== asked.provider ||
      before.providerPropertyId !== asked.providerPropertyId ||
      before.apiKeySealed !== asked.apiKeySealed
    ) {
      throw new ORPCError('CONFLICT', {
        message: 'The connection changed while refreshing. Refresh again.',
      })
    }
    const after = { channels: reported.channels, providerRooms: reported.rooms }
    if (
      isDeepStrictEqual(before.channels, after.channels) &&
      isDeepStrictEqual(before.providerRooms, after.providerRooms)
    ) {
      return
    }
    await tx
      .update(channelConnections)
      .set({ ...after, updatedAt: new Date() })
      .where(eq(channelConnections.id, before.id))
    await recordAudit(tx, access, {
      action: 'channel_connection.refreshed',
      entityType: 'channel_connection',
      entityId: before.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: namesOf(before),
      after: namesOf(after),
    })
  })
  return readSettings(deps, deps.db, access, found)
}

// --- Mapping --------------------------------------------------------------------------------------

const mappingProblem = (message: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code: 'MAPPING_INVALID' } })

type RowFacts = {
  channelId: string
  roomTypeId: string
  ratePlanId: string
  on: boolean
  providerRoomTypeId: string | null
  providerRatePlanId: string | null
}
const rowKey = (row: Pick<RowFacts, 'channelId' | 'roomTypeId' | 'ratePlanId'>) =>
  `${row.channelId}:${row.roomTypeId}:${row.ratePlanId}`

export async function saveChannelMapping(
  deps: ChannelDeps,
  access: Access,
  input: SaveChannelMappingInput,
): Promise<ChannelSettingsView> {
  requireChannelsEdit(access)
  const ask = saveChannelMappingSchema.parse(input)
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, ask.propertyId)
    const connection = await lockConnection(tx, access, hotel.id)
    if (!connection?.connected) throw notConnected()
    const scope = scopeOf(access, hotel.id)
    const types = new Map((await loadRoomTypes(tx, scope, true)).map((type) => [type.id, type]))
    const planRows = await tx
      .select({ id: ratePlans.id, name: ratePlans.name, bookableBy: ratePlans.bookableBy })
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.organizationId, access.organizationId),
          eq(ratePlans.propertyId, hotel.id),
        ),
      )
    const plans = new Map(planRows.map((plan) => [plan.id, plan]))
    const channels = new Map(connection.channels.map((channel) => [channel.id, channel.name]))
    const providerPlans = new Map(connection.providerRooms.ratePlans.map((plan) => [plan.id, plan]))
    const providerTypes = new Set(connection.providerRooms.roomTypes.map((type) => type.id))
    const demo = connection.provider === 'demo'

    const after: RowFacts[] = []
    for (const row of ask.rows) {
      const type = types.get(row.roomTypeId)
      const plan = plans.get(row.ratePlanId)
      if (!type || !plan) {
        throw new ORPCError('NOT_FOUND', {
          message: "We couldn't find that room type or rate plan.",
        })
      }
      const channel = channels.get(row.channelId)
      if (!channel)
        throw mappingProblem('That channel isn’t on this connection. Refresh from Channex.')
      if (plan.bookableBy !== 'anyone' && row.on) {
        throw mappingProblem(
          `${plan.name} is for linked accounts and agents only: it isn't sent to channels.`,
        )
      }
      const where = `${type.name} · ${plan.name} on ${channel}`
      let providerRoomTypeId = row.providerRoomTypeId || null
      let providerRatePlanId = row.providerRatePlanId || null
      if (demo) {
        providerRoomTypeId = demoProviderRoomTypeId(type.id)
        providerRatePlanId = demoProviderRatePlanId(type.id, plan.id)
      } else if (row.on) {
        if (!providerRoomTypeId || !providerRatePlanId) {
          throw mappingProblem(`Pick the Channex room type and rate plan for ${where}.`)
        }
        const providerPlan = providerPlans.get(providerRatePlanId)
        if (!providerTypes.has(providerRoomTypeId) || !providerPlan) {
          throw mappingProblem(
            `Channex no longer has the room type or rate plan picked for ${where}. Refresh from Channex, then pick another.`,
          )
        }
        if (providerPlan.roomTypeId !== providerRoomTypeId) {
          throw mappingProblem(
            `The Channex rate plan picked for ${where} belongs to another Channex room type.`,
          )
        }
      }
      after.push({ ...row, providerRoomTypeId, providerRatePlanId })
    }
    const existing = await tx
      .select()
      .from(channelMappings)
      .where(
        and(
          eq(channelMappings.organizationId, access.organizationId),
          eq(channelMappings.propertyId, hotel.id),
        ),
      )
    const was = new Map(existing.map((row) => [rowKey(row), row]))
    // The rows sent here over the saved ones: the whole mapping as it will be.
    const whole = new Map<string, RowFacts>(existing.map((row) => [rowKey(row), row]))
    for (const row of after) whole.set(rowKey(row), row)
    requireOneToOne(
      [...whole.values()].filter((row) => row.on),
      types,
      plans,
    )
    const changed = after.filter((row) => {
      const old = was.get(rowKey(row))
      return (
        (old?.on ?? false) !== row.on ||
        (old?.providerRoomTypeId ?? null) !== row.providerRoomTypeId ||
        (old?.providerRatePlanId ?? null) !== row.providerRatePlanId
      )
    })
    const now = new Date()
    for (const row of changed) {
      // Turned off with provider ids: sent once more as closed, then never again.
      const old = was.get(rowKey(row))
      const closePending =
        !row.on && Boolean(old?.on && (old.providerRoomTypeId || old.providerRatePlanId))
      await tx
        .insert(channelMappings)
        .values({ ...scope, ...row, closePending })
        .onConflictDoUpdate({
          target: [
            channelMappings.propertyId,
            channelMappings.channelId,
            channelMappings.roomTypeId,
            channelMappings.ratePlanId,
          ],
          set: {
            on: row.on,
            // The ids it was sent under, so the close goes to the right place.
            providerRoomTypeId: closePending
              ? (old?.providerRoomTypeId ?? null)
              : row.providerRoomTypeId,
            providerRatePlanId: closePending
              ? (old?.providerRatePlanId ?? null)
              : row.providerRatePlanId,
            closePending,
            updatedAt: now,
          },
        })
    }
    if (changed.length > 0) {
      const describe = (row: RowFacts) => ({
        channel: channels.get(row.channelId) ?? row.channelId,
        roomType: types.get(row.roomTypeId)?.name ?? row.roomTypeId,
        ratePlan: plans.get(row.ratePlanId)?.name ?? row.ratePlanId,
        on: row.on,
        providerRoomTypeId: row.providerRoomTypeId,
        providerRatePlanId: row.providerRatePlanId,
      })
      await recordAudit(tx, access, {
        action: 'channel_mapping.changed',
        entityType: 'channel_connection',
        entityId: connection.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: {
          rows: changed.map((row) => {
            const old = was.get(rowKey(row))
            return old
              ? describe(old)
              : { ...describe(row), on: false, providerRoomTypeId: null, providerRatePlanId: null }
          }),
        },
        after: { rows: changed.map(describe) },
      })
    }
    await queueResync(tx, connection, access.userName)
    return hotel
  })
  nudgePush(deps.queue, hotel.id)
  return readSettings(deps, deps.db, access, hotel)
}

// One Vento room type per provider room type, one Vento room type × plan per provider rate plan:
// otherwise two of ours would overwrite each other's values at the provider.
function requireOneToOne(
  rows: readonly RowFacts[],
  types: Map<string, { name: string }>,
  plans: Map<string, { name: string }>,
) {
  const roomOf = new Map<string, string>()
  const rateOf = new Map<string, string>()
  for (const row of rows) {
    if (!row.providerRoomTypeId || !row.providerRatePlanId) continue
    const room = roomOf.get(row.providerRoomTypeId)
    if (room && room !== row.roomTypeId) {
      throw mappingProblem(
        `${types.get(room)?.name} and ${types.get(row.roomTypeId)?.name} are picked for the same Channex room type. Each needs its own.`,
      )
    }
    roomOf.set(row.providerRoomTypeId, row.roomTypeId)
    const pair = `${row.roomTypeId}:${row.ratePlanId}`
    const rate = rateOf.get(row.providerRatePlanId)
    if (rate && rate !== pair) {
      const [typeId = '', planId = ''] = rate.split(':')
      throw mappingProblem(
        `${types.get(typeId)?.name} · ${plans.get(planId)?.name} and ${types.get(row.roomTypeId)?.name} · ${plans.get(row.ratePlanId)?.name} are picked for the same Channex rate plan. Each needs its own.`,
      )
    }
    rateOf.set(row.providerRatePlanId, pair)
  }
}

// --- Full resync, disconnect ---------------------------------------------------------------------

export async function requestResync(
  deps: ChannelDeps,
  access: Access,
  input: { propertyId: string },
): Promise<{ ok: true }> {
  requireChannelsEdit(access)
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, input.propertyId)
    const connection = await lockConnection(tx, access, hotel.id)
    if (!connection?.connected) throw notConnected()
    await queueResync(tx, connection, access.userName)
    await recordAudit(tx, access, {
      action: 'channel_sync.resync_requested',
      entityType: 'channel_connection',
      entityId: connection.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: { provider: connection.provider },
    })
    return hotel
  })
  nudgePush(deps.queue, hotel.id)
  return { ok: true }
}

export async function disconnectChannels(
  deps: ChannelDeps,
  access: Access,
  input: DisconnectChannelsInput,
): Promise<ChannelSettingsView> {
  requireChannelsEdit(access)
  const ask = disconnectChannelsSchema.parse(input)
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await holdRatesProperty(tx, access, ask.propertyId)
    const connection = await lockConnection(tx, access, hotel.id)
    if (!connection?.connected) throw notConnected()
    const now = new Date()
    await tx
      .update(channelConnections)
      .set({
        connected: false,
        disconnectedAt: now,
        disconnectReason: ask.reason,
        pushingSince: null,
        failedAttempts: 0,
        alertedAt: null,
        updatedAt: now,
      })
      .where(eq(channelConnections.id, connection.id))
    // Nothing more goes: waiting and failing pushes stop here, changes not yet sent are dropped.
    await tx
      .update(channelPushes)
      .set({
        status: 'failed',
        message: 'Stopped: the hotel was disconnected.',
        nextAttemptAt: null,
        finishedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(channelPushes.propertyId, hotel.id),
          inArray(channelPushes.status, ['queued', 'retrying', 'sending']),
        ),
      )
    await tx
      .delete(ariChanges)
      .where(
        and(
          eq(ariChanges.propertyId, hotel.id),
          eq(ariChanges.organizationId, access.organizationId),
        ),
      )
    await recordAudit(tx, access, {
      action: 'channel_connection.disconnected',
      entityType: 'channel_connection',
      entityId: connection.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: ask.reason,
      before: { connected: true, provider: connection.provider },
      after: { connected: false, provider: connection.provider },
    })
    return hotel
  })
  return readSettings(deps, deps.db, access, hotel)
}

// Demo channels only: the next push for this hotel fails (tests and the demo).
export async function demoFailNext(
  deps: ChannelDeps,
  access: Access,
  input: { propertyId: string },
): Promise<{ ok: true }> {
  requireChannelsEdit(access)
  if (!deps.channels.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo channels are for local servers only.' })
  }
  const hotel = await loadRatesProperty(deps.db, access, input.propertyId)
  const connection = await connectionOf(deps.db, access, hotel.id)
  if (connection?.provider !== 'demo' || !connection.connected) {
    throw new ORPCError('NOT_FOUND', { message: 'This hotel isn’t on Demo channels.' })
  }
  deps.channels.demo.failNextPush(connection.providerPropertyId)
  return { ok: true }
}
