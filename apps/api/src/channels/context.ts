// What the channel manager needs from the server (Stage 4 brick 4): Channex, Demo channels (local
// and test servers only) and the job queue that wakes the push. Built once in server.ts; tests pass
// the memory ones. Also who may do what: rates.edit for setup, rate calendar readers for the status
// line and the sync log, behind the booking_engine switch (decision 0021).
import { ORPCError } from '@orpc/server'
import { RATES_READERS } from '@vento/shared'
import type { Database } from '../db/client.ts'
import type { DemoChannelsProvider } from '../integrations/channels/mock/provider.ts'
import type { ChannelProvider } from '../integrations/channels/provider.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { reportError } from '../observability/errors.ts'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type ChannelSettings = {
  channex: ChannelProvider
  demo: DemoChannelsProvider
  // Demo channels may be connected (and pushed to) here: local servers and tests only.
  demoAllowed: boolean
  // VENTO_ALL_FEATURES: the push job reads the booking_engine switch as the API does.
  allFeatures?: boolean
  // PUBLIC_BASE_URL: the hotel's webhook address for Channex (Stage 4 brick 5).
  publicBaseUrl?: string
}

export type ChannelDeps = { db: Database; channels: ChannelSettings; queue?: JobQueue | undefined }

export const EDIT_ONLY = 'Only a revenue manager, GM or the owner can set up channels. Ask your GM.'

export function requireChannelsEdit(access: Access): void {
  requireFeature(access, 'booking_engine')
  requirePermission(access, 'rates.edit', EDIT_ONLY)
}

// The status line and the sync log: whoever reads the rate calendar.
export function requireChannelsRead(access: Access): void {
  requireFeature(access, 'booking_engine')
  if (!RATES_READERS.some((permission) => can(access, permission))) {
    throw new ORPCError('FORBIDDEN', { message: "You don't have access to rates. Ask your GM." })
  }
}

export function providerOf(channels: ChannelSettings, kind: 'channex' | 'demo'): ChannelProvider {
  return kind === 'demo' ? channels.demo : channels.channex
}

// Wakes the push job after a commit (Save mapping, Full resync, Connect). Changes from bookings and
// rate edits wake it through Postgres NOTIFY instead (changes.ts). Never fails the request.
export function nudgePush(queue: JobQueue | undefined, propertyId: string): void {
  if (!queue) return
  queue.send('channels.push', { propertyId }).catch((error: unknown) => reportError(error, 'nudge'))
}
