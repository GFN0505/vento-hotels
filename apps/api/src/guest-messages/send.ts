// The sender (spec: "Main path"): claims due rows (FOR UPDATE SKIP LOCKED, so two workers never take
// the same row), checks each is still wanted (the booking still on, the message still switched on,
// the guest not opted out), renders it and hands it to the provider, then records Sent with the
// provider's id. WhatsApp that can't reach the number falls back to SMS (a new row, the WhatsApp
// one Failed "Not on WhatsApp · SMS sent instead"). A provider hiccup is retried with backoff, up
// to GUEST_MESSAGE_RULES.maxAttempts. Recipients and texts are never logged (NDPA).
import {
  GUEST_MESSAGE_RULES,
  type GuestMessageChannel,
  type GuestMessageKind,
  type PlaceholderValues,
  REVIEW_OPT_OUT_LINE,
  renderTemplate,
  WHATSAPP_TEMPLATES,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { logger } from '../observability/log.ts'
import { openSecret } from '../paystack/secrets.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import { loadFeatures } from '../tenancy/access.ts'
import type { MessageDeps } from './context.ts'
import { loadFacts, type MessageFacts, smsSender, templateTexts, valuesOf } from './facts.ts'
import { optOutLink } from './opt-out.ts'
import { whatsappReady } from './queue.ts'

type Row = typeof guestMessages.$inferSelect
type Outcome =
  | { status: 'sent'; providerMessageId: string; recipient: string; subject?: string; body: string }
  | { status: 'skipped' | 'failed'; reason: string }
  | { status: 'fallback'; reason: string }
  | { status: 'retry' }

const STALE_CLAIM = "interval '10 minutes'"

// Works every due row; returns how many it finished (sent, failed or skipped).
export async function sendDue(deps: MessageDeps, now = new Date()): Promise<number> {
  let done = 0
  // Until nothing is due (an SMS fallback added this round goes in the next), at most 40 rounds.
  for (let round = 0; round < 40; round++) {
    const claimed = await claim(deps, now, 25)
    if (claimed.length === 0) break
    for (const row of claimed) {
      await work(deps, row, now)
      done++
    }
  }
  return done
}

async function claim(deps: MessageDeps, now: Date, limit: number): Promise<Row[]> {
  const { rows } = await deps.db.execute<{ id: string }>(sql`
    update guest_messages set claimed_at = ${now}, attempts = attempts + 1, updated_at = now()
    where id in (
      select id from guest_messages
      where status = 'queued' and send_after <= ${now}
        and (claimed_at is null or claimed_at < ${now}::timestamptz - ${sql.raw(STALE_CLAIM)})
      order by send_after
      limit ${limit}
      for update skip locked)
    returning id`)
  if (rows.length === 0) return []
  return deps.db
    .select()
    .from(guestMessages)
    .where(
      sql`${guestMessages.id} in (${sql.join(
        rows.map((r) => sql`${r.id}::uuid`),
        sql`, `,
      )})`,
    )
}

async function work(deps: MessageDeps, row: Row, now: Date): Promise<void> {
  let outcome: Outcome
  try {
    outcome = await attempt(deps, row)
  } catch (error) {
    outcome =
      error instanceof ProviderRejected
        ? error.undeliverable && row.channel === 'whatsapp'
          ? { status: 'fallback', reason: 'Not on WhatsApp · SMS sent instead' }
          : { status: 'failed', reason: error.message }
        : { status: 'retry' }
    if (!(error instanceof ProviderRejected)) {
      logger.warn({ messageId: row.id, channel: row.channel, err: error }, 'Message not sent yet')
    }
  }
  await record(deps, row, outcome, now)
}

async function record(deps: MessageDeps, row: Row, outcome: Outcome, now: Date) {
  const where = and(eq(guestMessages.id, row.id), eq(guestMessages.status, 'queued'))
  if (outcome.status === 'sent') {
    await deps.db
      .update(guestMessages)
      .set({
        status: 'sent',
        providerMessageId: outcome.providerMessageId,
        recipient: outcome.recipient,
        subject: outcome.subject ?? null,
        body: outcome.body,
        sentAt: now,
        claimedAt: null,
        reason: null,
      })
      .where(where)
    return
  }
  if (outcome.status === 'retry') {
    if (row.attempts >= GUEST_MESSAGE_RULES.maxAttempts) {
      const reason = `Couldn't reach ${row.channel === 'email' ? 'the email service' : row.channel === 'sms' ? 'the SMS service' : 'WhatsApp'}. Send again later.`
      await deps.db
        .update(guestMessages)
        .set({ status: 'failed', reason, failedAt: now, claimedAt: null })
        .where(where)
      return
    }
    // 1, 4, 9, 16 minutes.
    const wait = row.attempts * row.attempts * 60_000
    await deps.db
      .update(guestMessages)
      .set({ sendAfter: new Date(now.getTime() + wait), claimedAt: null })
      .where(where)
    return
  }
  await deps.db.transaction(async (tx) => {
    await tx
      .update(guestMessages)
      .set({
        status: outcome.status === 'skipped' ? 'skipped' : 'failed',
        reason: outcome.reason,
        failedAt: outcome.status === 'skipped' ? null : now,
        claimedAt: null,
      })
      .where(where)
    if (outcome.status === 'fallback') {
      await tx
        .insert(guestMessages)
        .values({
          organizationId: row.organizationId,
          propertyId: row.propertyId,
          reservationId: row.reservationId,
          guestId: row.guestId,
          kind: row.kind,
          channel: 'sms',
          sendAfter: now,
        })
        .onConflictDoNothing()
    }
  })
}

// Why a message no longer goes, or null when it still should.
function stillWanted(facts: MessageFacts, kind: GuestMessageKind): string | null {
  const status = facts.reservation.status
  if (status === 'cancelled' || status === 'no_show') return 'Booking cancelled'
  if (kind === 'pre_arrival' && status !== 'confirmed') return 'Checked in already'
  if (!templateTexts(facts, kind).on) return 'Switched off in Templates'
  if (kind === 'review_request') {
    if (facts.guest.optedOutAt) return 'Asked not to get review requests'
    if (!facts.settings?.reviewLink) return 'No review link set'
  }
  return null
}

async function attempt(deps: MessageDeps, row: Row): Promise<Outcome> {
  const facts = await loadFacts(deps.db, row.reservationId)
  if (!facts || !row.channel) return { status: 'skipped', reason: 'Booking not found' }
  const features = await loadFeatures(
    deps.db,
    row.organizationId,
    deps.messages.allFeatures ?? false,
  )
  if (!features.includes('guests_sales')) {
    return { status: 'skipped', reason: 'Guest messages are switched off' }
  }
  const why = stillWanted(facts, row.kind)
  if (why) return { status: 'skipped', reason: why }
  return deliver(deps, targetOf(deps, facts, row), row.channel)
}

export type Target = {
  kind: GuestMessageKind
  values: PlaceholderValues
  texts: ReturnType<typeof templateTexts>
  settings: MessageFacts['settings']
  hotelName: string
  email: string | null
  phone: string | null
  // The message's id: the email's idempotency key and its opt-out link (none for a test).
  messageId: string | null
}

export function targetOf(
  deps: MessageDeps,
  facts: MessageFacts,
  row: Pick<Row, 'id' | 'kind'>,
): Target {
  return {
    kind: row.kind,
    values: valuesOf(facts, deps.messages.publicBaseUrl),
    texts: templateTexts(facts, row.kind),
    settings: facts.settings,
    hotelName: facts.hotel.name,
    email: facts.guest.email,
    phone: facts.guest.phone,
    messageId: row.id,
  }
}

export async function deliver(
  deps: MessageDeps,
  target: Target,
  channel: GuestMessageChannel,
): Promise<Outcome> {
  const { values, texts, settings } = target
  if (channel === 'email') {
    const to = target.email
    if (!to) return { status: 'skipped', reason: 'No email' }
    const subject = renderTemplate(texts.emailSubject, values)
    let text = renderTemplate(texts.emailText, values)
    if (target.kind === 'review_request' && target.messageId) {
      text += `\n\n--\n${REVIEW_OPT_OUT_LINE} ${optOutLink(deps.messages, target.messageId)}`
    }
    const sent = await deps.messages.email.send({
      to,
      subject,
      text,
      fromName: target.hotelName,
      ...(settings?.replyTo ? { replyTo: settings.replyTo } : {}),
      ...(target.messageId ? { idempotencyKey: target.messageId } : {}),
    })
    return {
      status: 'sent',
      providerMessageId: sent?.id ?? `email-${target.messageId ?? Date.now()}`,
      recipient: to,
      subject,
      body: text,
    }
  }
  const to = target.phone
  if (!to) return { status: 'skipped', reason: 'No phone' }
  if (channel === 'sms') {
    const body = renderTemplate(texts.smsText, values)
    const sent = await deps.messages.sms.send({ to, from: smsSender(settings), text: body })
    return { status: 'sent', providerMessageId: sent.id, recipient: to, body }
  }
  // WhatsApp: the hotel's number must still be connected and the template approved.
  if (!settings || !whatsappReady(settings, texts.whatsappStatus)) {
    return { status: 'fallback', reason: "WhatsApp isn't ready · SMS sent instead" }
  }
  const template = WHATSAPP_TEMPLATES[target.kind]
  const shown = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v || '–']))
  const body = renderTemplate(template.text, shown)
  const provider = settings.whatsappDemo ? deps.messages.demoWhatsApp : deps.messages.whatsapp
  const sent = await provider.sendTemplate(whatsappCredentials(settings), {
    to,
    template: template.name,
    language: 'en',
    parameters: whatsappParameters(template.text, values),
  })
  return { status: 'sent', providerMessageId: sent.id, recipient: to, body }
}

export function whatsappCredentials(settings: NonNullable<MessageFacts['settings']>) {
  if (settings.whatsappDemo)
    return { phoneNumberId: 'demo', businessAccountId: 'demo', token: 'demo' }
  return {
    phoneNumberId: settings.whatsappPhoneNumberId ?? '',
    businessAccountId: settings.whatsappBusinessAccountId ?? '',
    // Opened only for this call, never logged.
    token: settings.whatsappTokenSealed ? openSecret(settings.whatsappTokenSealed) : '',
  }
}

// The template's {placeholders} in order, as Meta's {{1}}, {{2}}… (never empty: Meta refuses that).
export function whatsappParameters(
  text: string,
  values: Partial<Record<string, string | null>>,
): string[] {
  return [...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => values[m[1] ?? ''] || '–')
}
