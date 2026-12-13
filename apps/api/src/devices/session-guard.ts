// Server-side rules for PIN sessions on shared devices (decision 0022). The browser locks the
// device when idle, but the server can't rely on that: power and internet cuts, reloads and copied
// cookies all happen. Checked on every API call made in a PIN session.
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { sessions } from '../db/schema/auth.ts'
import { devices } from '../db/schema/tenancy.ts'
import { deviceSecretFrom, hashSecret, idleSecondsFor } from './service.ts'

// A PIN session lasts a shift at most.
export const PIN_SESSION_HOURS = 12
// Slack on top of the device's idle time for clocks and slow networks.
const IDLE_GRACE_SECONDS = 30
// Activity is written at most this often, to keep busy tablets cheap.
const ACTIVITY_WRITE_SECONDS = 15

const signedOut = (why: string) =>
  new ORPCError('UNAUTHORIZED', { message: why, data: { code: 'DEVICE_SESSION_ENDED' } })

// Reads the app makes on its own, without anyone touching the device: the waiting screen's poll and
// the bell's count (spec stage-1-approvals.md). They are still checked, but don't keep a waiting
// shared PC awake, so it still locks after its idle time. The tape chart refreshes itself every 30
// seconds (brick 7); opening it is activity through the rest of the page's requests.
export const BACKGROUND_PROCEDURES: ReadonlySet<string> = new Set([
  'approvals.get',
  'approvals.count',
  // The bell's alerts count, polled with the approvals count (Stage 2 brick 6).
  'notifications.count',
  'tapeChart.get',
  // The Rate calendar's channel status line refreshes every 30 seconds (Stage 4 brick 4).
  'channels.status',
  // The front desk lists refresh every 30 seconds while open (brick 8).
  'frontDesk.list',
  // The folio page and the check-out sheet watch for a transfer confirmed elsewhere (brick 10);
  // opening a folio (folios.get) and the sheet (checkOut.prepare) still count as activity.
  'folios.watch',
  // The Paystack waiting sheet and card poll their request every 3 seconds (brick 11b).
  'paymentRequests.get',
  // The maintenance board refreshes every 5 seconds while open (Stage 2 brick 7).
  'workOrders.board',
  // Room checks due refresh every minute on My rooms and Room checks (Stage 2 brick 8).
  'roomChecks.due',
  // The guest inbox's list refreshes every 15 seconds while open, and the nav badge with it
  // (Stage 4 brick 6).
  'inbox.list',
  'inbox.unread',
])

export async function guardDeviceSession(
  db: Database,
  session: { id: string; createdAt: Date; deviceId: string },
  headers: Headers,
  options: { background?: boolean } = {},
): Promise<void> {
  const [row] = await db
    .select({
      tokenHash: devices.tokenHash,
      kind: devices.kind,
      revokedAt: devices.revokedAt,
      activeAt: sessions.deviceActiveAt,
    })
    .from(sessions)
    .innerJoin(devices, eq(devices.id, sessions.deviceId))
    .where(eq(sessions.id, session.id))

  const end = async (why: string) => {
    await db.delete(sessions).where(eq(sessions.id, session.id))
    throw signedOut(why)
  }
  if (!row || row.revokedAt) return end('This device was removed. Ask a manager.')

  // The session only works on the device it was made on: a copied cookie is useless elsewhere.
  const secret = deviceSecretFrom(headers)
  if (!secret || hashSecret(secret) !== row.tokenHash) return end('Sign in on the shared device')

  const now = Date.now()
  if (now - session.createdAt.getTime() > PIN_SESSION_HOURS * 60 * 60 * 1000) {
    return end('Your shift session ended. Sign in again with your PIN.')
  }
  const last = (row.activeAt ?? session.createdAt).getTime()
  if (now - last > (idleSecondsFor(row.kind) + IDLE_GRACE_SECONDS) * 1000) {
    return end('Signed out after inactivity')
  }
  if (!options.background && now - last > ACTIVITY_WRITE_SECONDS * 1000) {
    await db
      .update(sessions)
      .set({ deviceActiveAt: new Date(now) })
      .where(eq(sessions.id, session.id))
  }
}
