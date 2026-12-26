// Channel manager: connect and send (Stage 4 brick 4, spec: docs/specs/stage-4-channel-send.md).
// A hotel connects to one channel-manager provider (Channex, decision 0039; Demo channels on local
// and test servers), maps each room type and rate plan to the channels the provider reports, and
// every change to availability, rates or restrictions is pushed after its transaction commits. The
// sync log lists each push; the Rate calendar shows a status line.
import { z } from 'zod'
import { calendarDateSchema } from './dates.ts'
import { idSchema } from './ids.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'

export const CHANNEL_PROVIDERS = ['channex', 'demo'] as const
export type ChannelProviderKind = (typeof CHANNEL_PROVIDERS)[number]
export const CHANNEL_PROVIDER_LABELS: Record<ChannelProviderKind, string> = {
  channex: 'Channex',
  demo: 'Demo channels',
}

// What a change touched. Rates and restrictions go to the provider in the same call; they're kept
// apart so the sync log can say which.
export const ARI_CHANGE_KINDS = ['availability', 'rates', 'restrictions'] as const
export type AriChangeKind = (typeof ARI_CHANGE_KINDS)[number]
export const ARI_CHANGE_KIND_LABELS: Record<AriChangeKind, string> = {
  availability: 'availability',
  rates: 'rates',
  restrictions: 'restrictions',
}

export const CHANNEL_PUSH_KINDS = ['change', 'full_resync'] as const
export type ChannelPushKind = (typeof CHANNEL_PUSH_KINDS)[number]
export const CHANNEL_PUSH_KIND_LABELS: Record<ChannelPushKind, string> = {
  change: 'Change',
  full_resync: 'Full resync',
}

export const CHANNEL_PUSH_STATUSES = [
  'queued',
  'sending',
  'sent',
  'retrying',
  'failed',
  'covered',
] as const
export type ChannelPushStatus = (typeof CHANNEL_PUSH_STATUSES)[number]
export const CHANNEL_PUSH_STATUS_LABELS: Record<ChannelPushStatus, string> = {
  queued: 'Waiting',
  sending: 'Sending',
  sent: 'Sent',
  retrying: 'Retrying',
  failed: 'Failed',
  covered: 'Covered by a later push',
}
export function channelPushTone(
  status: ChannelPushStatus,
): 'emerald' | 'rose' | 'amber' | 'slate' | 'blue' {
  if (status === 'sent') return 'emerald'
  if (status === 'failed') return 'rose'
  if (status === 'retrying') return 'amber'
  if (status === 'sending' || status === 'queued') return 'blue'
  return 'slate'
}

// Configuration (spec: "Full resync sends 500 days", as Channex's certification asks): the window
// every push covers, from the hotel's business date.
export const CHANNEL_WINDOW_DAYS = 500
// A changed hotel is pushed at most once per this many seconds (the job's debounce).
export const CHANNEL_DEBOUNCE_SECONDS = 5
// Rates and restrictions are grouped: they go once nobody has changed one for this many seconds, or
// this long after the first one waiting, so edits to several plans are one call (Channex asks for
// it). Availability never waits for them.
export const CHANNEL_RATES_QUIET_SECONDS = 45
export const CHANNEL_RATES_MAX_WAIT_SECONDS = 180
// After a failed push: retry at 1, 5, 15 and 60 minutes, then hourly, for 24 hours from the first
// failure. Each retry reads the values again.
export const CHANNEL_RETRY_MINUTES = [1, 5, 15, 60] as const
export const CHANNEL_RETRY_FOR_HOURS = 24
// The GM and revenue managers are told after this many failed attempts in a row.
export const CHANNEL_ALERT_AFTER = 3
// Sync log rows are kept this long.
export const CHANNEL_LOG_DAYS = 90

// Minutes until the next attempt after `attempts` failed ones, or null when the 24 hours are up.
export function nextRetryAt(attempts: number, firstFailedAt: Date, now: Date): Date | null {
  const minutes = CHANNEL_RETRY_MINUTES[attempts - 1] ?? 60
  const next = new Date(now.getTime() + minutes * 60_000)
  const end = firstFailedAt.getTime() + CHANNEL_RETRY_FOR_HOURS * 3_600_000
  return next.getTime() > end ? null : next
}

// Seconds until the waiting rate and restriction changes go (0: now), from when the first and the
// last of them were made.
export function ratesWaitSeconds(first: Date, last: Date, now: Date): number {
  const due = Math.min(
    last.getTime() + CHANNEL_RATES_QUIET_SECONDS * 1000,
    first.getTime() + CHANNEL_RATES_MAX_WAIT_SECONDS * 1000,
  )
  return Math.max(0, Math.ceil((due - now.getTime()) / 1000))
}

export const channelsHotelSchema = z.object({ propertyId: idSchema })

export const connectChannelsSchema = z
  .object({
    propertyId: idSchema,
    provider: z.enum(CHANNEL_PROVIDERS),
    providerPropertyId: z.string().trim().max(80).optional(),
    apiKey: z.string().trim().max(200).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.provider !== 'channex') return
    if (!value.providerPropertyId || !/^[0-9a-f-]{36}$/i.test(value.providerPropertyId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['providerPropertyId'],
        message: 'Paste the Channex property id (36 characters, from the Vento team).',
      })
    }
    if (!value.apiKey || value.apiKey.length < 20) {
      ctx.addIssue({
        code: 'custom',
        path: ['apiKey'],
        message: 'Paste the Channex API key.',
      })
    }
  })
export type ConnectChannelsInput = z.input<typeof connectChannelsSchema>

export const channelMappingRowSchema = z.object({
  channelId: z.string().min(1).max(80),
  roomTypeId: idSchema,
  ratePlanId: idSchema,
  on: z.boolean(),
  providerRoomTypeId: z.string().max(120).nullable().optional(),
  providerRatePlanId: z.string().max(120).nullable().optional(),
})
export type ChannelMappingRowInput = z.infer<typeof channelMappingRowSchema>

export const saveChannelMappingSchema = z.object({
  propertyId: idSchema,
  rows: z.array(channelMappingRowSchema).max(2000),
})
export type SaveChannelMappingInput = z.input<typeof saveChannelMappingSchema>

export const disconnectChannelsSchema = z.object({
  propertyId: idSchema,
  reason: z.string().trim().min(3, 'Say why, in a few words').max(500),
})
export type DisconnectChannelsInput = z.input<typeof disconnectChannelsSchema>

const providerRoomSchema = z.object({ id: z.string(), title: z.string() })
const providerRatePlanSchema = z.object({
  id: z.string(),
  title: z.string(),
  roomTypeId: z.string(),
})
export const providerRoomsSchema = z.object({
  roomTypes: z.array(providerRoomSchema),
  ratePlans: z.array(providerRatePlanSchema),
})
export type ProviderRooms = z.infer<typeof providerRoomsSchema>

export const channelSchema = z.object({ id: z.string(), name: z.string() })
export type ChannelView = z.infer<typeof channelSchema>

export const channelSettingsSchema = z.object({
  propertyId: idSchema,
  hotelName: z.string(),
  // Demo channels may be picked (local and test servers only).
  demoAllowed: z.boolean(),
  connection: z
    .object({
      provider: z.enum(CHANNEL_PROVIDERS),
      connected: z.boolean(),
      providerPropertyId: z.string(),
      // "••••4f2a": never the key.
      keyHint: z.string().nullable(),
      connectedAt: z.string().nullable(),
      connectedByName: z.string().nullable(),
      disconnectedAt: z.string().nullable(),
      disconnectReason: z.string().nullable(),
      channels: z.array(channelSchema),
      providerRooms: providerRoomsSchema,
      // Stage 4 brick 5: where Channex sends booking events for this hotel (its secret is the
      // path); null for Demo channels and connections made before it.
      webhookUrl: z.string().nullable(),
    })
    .nullable(),
  roomTypes: z.array(z.object({ id: idSchema, name: z.string(), archived: z.boolean() })),
  ratePlans: z.array(
    z.object({ id: idSchema, name: z.string(), code: z.string(), archived: z.boolean() }),
  ),
  // Saved mapping rows, including those of archived room types and plans ("Archived · not sent").
  mapping: z.array(
    z.object({
      channelId: z.string(),
      roomTypeId: idSchema,
      ratePlanId: idSchema,
      on: z.boolean(),
      providerRoomTypeId: z.string().nullable(),
      providerRatePlanId: z.string().nullable(),
    }),
  ),
})
export type ChannelSettings = z.infer<typeof channelSettingsSchema>

// The Rate calendar's line: off (switch off or no access), not connected, connected with nothing
// mapped, up to date, sending, or failing (and when it retries).
export const CHANNEL_STATUS_STATES = [
  'off',
  'not_connected',
  'nothing_mapped',
  'up_to_date',
  'sending',
  'failing',
] as const
export const channelStatusSchema = z.object({
  state: z.enum(CHANNEL_STATUS_STATES),
  canEdit: z.boolean(),
  lastSuccessAt: z.string().nullable(),
  failedAt: z.string().nullable(),
  retryAt: z.string().nullable(),
  timeZone: z.string(),
})
export type ChannelStatus = z.infer<typeof channelStatusSchema>

export const channelLogInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  status: z.enum(CHANNEL_PUSH_STATUSES).optional(),
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
})
export type ChannelLogInput = z.input<typeof channelLogInputSchema>

export const channelPushRowSchema = z.object({
  id: idSchema,
  at: z.string(),
  kind: z.enum(CHANNEL_PUSH_KINDS),
  status: z.enum(CHANNEL_PUSH_STATUSES),
  // "Deluxe King, Executive King" or "All room types".
  roomTypes: z.string(),
  from: calendarDateSchema.nullable(),
  to: calendarDateSchema.nullable(),
  what: z.array(z.enum(ARI_CHANGE_KINDS)),
  attempts: z.number().int(),
  message: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  // Values sent on the last successful attempt.
  values: z.number().int().nullable(),
  // The provider's own reference for each call it accepted (Channex's task ids), for its support.
  providerTaskIds: z.array(z.string()),
  requestedByName: z.string().nullable(),
})
export type ChannelPushRow = z.infer<typeof channelPushRowSchema>

export const channelLogSchema = pageSchema(channelPushRowSchema).extend({
  timeZone: z.string(),
})
export type ChannelLog = z.infer<typeof channelLogSchema>

export const channelOkSchema = z.object({ ok: z.literal(true) })

// "Mapped" rows: on, with the provider's room type and rate plan (Demo channels fills them in).
export function mappedRowCount(
  rows: readonly {
    on: boolean
    providerRoomTypeId: string | null
    providerRatePlanId: string | null
  }[],
): number {
  return rows.filter((row) => row.on && row.providerRoomTypeId && row.providerRatePlanId).length
}

// Demo channels' provider ids for a Vento room type and plan: stable, so a remap changes nothing.
export const demoProviderRoomTypeId = (roomTypeId: string) => `demo-room-${roomTypeId}`
export const demoProviderRatePlanId = (roomTypeId: string, ratePlanId: string) =>
  `demo-rate-${roomTypeId}-${ratePlanId}`
