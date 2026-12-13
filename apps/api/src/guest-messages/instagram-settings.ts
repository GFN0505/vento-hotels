// The Instagram block on Guest messages › Channels (Stage 4 brick 7, spec: "Connection"): the
// hotel's Instagram professional account id and access token (sealed like WhatsApp's, shown only
// as ••••last4, never logged or audited), Check connection through Meta's profile call (it shows
// "@korahotels_vi"), and Demo Instagram on local servers. One hotel per account: a second hotel
// can't claim it. Set up guest messages; every change is `guest_messages.channel_changed`.
import { ORPCError } from '@orpc/server'
import {
  type GuestMessageSettings,
  type SaveInstagramInput,
  saveInstagramSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { instagramCredentials, instagramProvider } from '../inbox/instagram.ts'
import { seedQuickReplies } from '../inbox/quick-replies.ts'
import { sealSecret } from '../paystack/secrets.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type MessageDeps, requireMessageSetup } from './context.ts'
import { hotelSettings } from './facts.ts'
import { type Hotel, hotelOf, lockSettings, readSettings } from './settings.ts'

type SettingsRow = typeof guestMessageSettings.$inferSelect

const accountTaken = () =>
  new ORPCError('CONFLICT', {
    message: 'Another hotel already uses this Instagram account.',
    data: { code: 'ACCOUNT_TAKEN', field: 'instagramAccountId' },
  })

// What the audit event shows: never the token, only whether one is saved and its last four.
const instagramFacts = (row: SettingsRow) => ({
  instagramDemo: row.instagramDemo,
  instagramAccountId: row.instagramAccountId,
  instagramToken: row.instagramTokenLast4 ? `••••${row.instagramTokenLast4}` : null,
})

async function auditInstagram(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  before: SettingsRow,
  after: SettingsRow,
) {
  const b = instagramFacts(before)
  const a = instagramFacts(after)
  const tokenReplaced = before.instagramTokenSealed !== after.instagramTokenSealed
  if (JSON.stringify(b) === JSON.stringify(a) && !tokenReplaced) return
  await recordAudit(tx, access, {
    action: 'guest_messages.channel_changed',
    entityType: 'guest_message_settings',
    entityId: after.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: { channel: 'instagram', ...b },
    after: { channel: 'instagram', ...a, tokenReplaced },
  })
}

// The account's changes in one transaction; true when Meta should be asked afterwards.
async function writeInstagram(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  ask: ReturnType<typeof saveInstagramSchema.parse>,
): Promise<boolean> {
  const row = await lockSettings(tx, access, hotel.id)
  const accountId = ask.instagramAccountId ?? null
  if (accountId && !ask.instagramToken && !row.instagramTokenSealed) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Paste the access token from Meta.',
      data: { field: 'instagramToken' },
    })
  }
  if (accountId) {
    const [taken] = await tx
      .select({ id: guestMessageSettings.id })
      .from(guestMessageSettings)
      .where(
        and(
          eq(guestMessageSettings.instagramAccountId, accountId),
          // Only a hotel Meta confirmed holds an account: an unconfirmed claim blocks nobody.
          eq(guestMessageSettings.instagramStatus, 'connected'),
        ),
      )
    if (taken && taken.id !== row.id) throw accountTaken()
  }
  const changed = accountId !== row.instagramAccountId || Boolean(ask.instagramToken)
  // Typing an account replaces Demo Instagram; leaving it blank keeps Demo, or clears a real one.
  const values = accountId
    ? {
        instagramDemo: false,
        instagramAccountId: accountId,
        ...(ask.instagramToken
          ? {
              instagramTokenSealed: sealSecret(ask.instagramToken),
              instagramTokenLast4: ask.instagramToken.slice(-4),
            }
          : {}),
        ...(changed ? { instagramStatus: 'failed' as const, instagramProblem: 'Checking…' } : {}),
      }
    : row.instagramDemo
      ? {}
      : {
          instagramAccountId: null,
          instagramTokenSealed: null,
          instagramTokenLast4: null,
          instagramUsername: null,
          instagramStatus: 'not_set_up' as const,
          instagramProblem: null,
          instagramCheckedAt: null,
        }
  const [after] = await tx
    .update(guestMessageSettings)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(guestMessageSettings.id, row.id))
    .returning()
  if (!after) throw new Error('Instagram settings not saved')
  await auditInstagram(tx, access, hotel, row, after)
  return Boolean(accountId) && changed
}

export async function saveInstagram(
  deps: MessageDeps,
  access: Access,
  input: SaveInstagramInput,
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  const ask = saveInstagramSchema.parse(input)
  let result: { hotel: Hotel; check: boolean }
  try {
    result = await deps.db.transaction(async (tx) => {
      const hotel = await hotelOf(tx, access, ask.propertyId)
      return { hotel, check: await writeInstagram(tx, access, hotel, ask) }
    })
  } catch (error) {
    // Two hotels saving the same account at once: the unique index decides.
    if (isUniqueViolation(error)) throw accountTaken()
    throw error
  }
  // Meta is asked after the save commits: a slow answer never holds the row.
  if (result.check) await runInstagramCheck(deps, access, result.hotel)
  return readSettings(deps, deps.db, access, result.hotel)
}

// "kora_ikeja" from "Kora Ikeja": Demo Instagram's handle when the hotel has none yet.
const demoUsername = (hotelName: string) =>
  hotelName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')

// Asks Meta (or Demo) whose account the token opens, and records it.
async function runInstagramCheck(deps: MessageDeps, access: Access, hotel: Hotel) {
  const settings = await hotelSettings(deps.db, access.organizationId, hotel.id)
  if (!settings || (!settings.instagramDemo && !settings.instagramAccountId)) return
  let outcome: { status: 'connected' | 'failed'; problem: string | null; username: string | null }
  try {
    const { username } = await instagramProvider(deps.messages, settings).check(
      instagramCredentials(settings),
    )
    outcome = {
      status: 'connected',
      problem: null,
      username: settings.instagramDemo
        ? (settings.instagramUsername ?? demoUsername(hotel.name))
        : username || null,
    }
  } catch (error) {
    const problem =
      error instanceof ProviderRejected
        ? error.message
        : "Meta didn't answer. Try again in a minute."
    outcome = { status: 'failed', problem, username: settings.instagramUsername }
  }
  try {
    await deps.db.transaction(async (tx) => {
      await tx
        .update(guestMessageSettings)
        .set({
          instagramStatus: outcome.status,
          instagramProblem: outcome.problem,
          instagramUsername: outcome.username,
          instagramCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(guestMessageSettings.id, settings.id))
      // The guest inbox's default quick replies, when the hotel's first chat channel connects.
      if (outcome.status === 'connected' && settings.instagramStatus !== 'connected') {
        await seedQuickReplies(tx, access.organizationId, hotel.id)
      }
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    // Another hotel had Meta confirm this account first: it keeps it.
    await deps.db
      .update(guestMessageSettings)
      .set({
        instagramStatus: 'failed',
        instagramProblem: 'Another hotel already uses this Instagram account.',
        instagramCheckedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, settings.id))
  }
}

export async function checkInstagram(
  deps: MessageDeps,
  access: Access,
  input: { propertyId: string },
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  const hotel = await hotelOf(deps.db, access, input.propertyId)
  await runInstagramCheck(deps, access, hotel)
  return readSettings(deps, deps.db, access, hotel)
}

// Demo Instagram (local servers only, like Demo WhatsApp): connected, nothing leaves the server.
export async function useDemoInstagram(
  deps: MessageDeps,
  access: Access,
  input: { propertyId: string },
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  if (!deps.messages.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo Instagram is for local servers only.' })
  }
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, input.propertyId)
    const row = await lockSettings(tx, access, hotel.id)
    const [after] = await tx
      .update(guestMessageSettings)
      .set({
        instagramDemo: true,
        instagramAccountId: null,
        instagramTokenSealed: null,
        instagramTokenLast4: null,
        instagramUsername: null,
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, row.id))
      .returning()
    if (after) await auditInstagram(tx, access, hotel, row, after)
    return hotel
  })
  await runInstagramCheck(deps, access, hotel)
  return readSettings(deps, deps.db, access, hotel)
}
