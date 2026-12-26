// Guests › Messages › Templates (spec: flow 1–2): each hotel's three messages (on or off, email
// subject and text, SMS text; the WhatsApp wording is Meta's approved template, shown read-only
// with its status), the channels card (reply-to, review link; the SMS sender ID is set by the
// Vento team, sender.ts, the hotel's WhatsApp
// number with its token sealed), Check connection and Send me a test. Brick 7's Instagram account
// is saved and checked in instagram-settings.ts and read out here. Set up guest messages
// (guest_messages.setup), a personal sign-in, behind guests_sales. Every change is audited, never
// with the token in it. Another group's or another hotel's ids answer "not found".
import { ORPCError } from '@orpc/server'
import {
  DEFAULT_SMS_SENDER,
  DEFAULT_TEMPLATES,
  FOLLOW_UP_TEMPLATE,
  formatPhone,
  GUEST_MESSAGE_KIND_LABELS,
  GUEST_MESSAGE_KINDS,
  GUEST_MESSAGE_ON_BY_DEFAULT,
  type GuestMessageChannel,
  type GuestMessageKind,
  type GuestMessageSettings,
  SAMPLE_VALUES,
  type SaveGuestMessageChannelsInput,
  type SaveGuestMessageTemplateInput,
  type SendTestMessageInput,
  type SendTestResult,
  saveGuestMessageChannelsSchema,
  saveGuestMessageTemplateSchema,
  sendTestMessageSchema,
  TEST_SENDS_PER_HOUR,
  WHATSAPP_TEMPLATES,
  type WhatsAppTemplateStatus,
} from '@vento/shared'
import { and, count, eq, gt, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { users } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { guestMessageSettings, guestMessageTemplates } from '../db/schema/guest-messages.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedQuickReplies } from '../inbox/quick-replies.ts'
import { sealSecret } from '../paystack/secrets.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import type { Tx } from '../reservations/context.ts'
import { type Access, propertyScope } from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import { type MessageDeps, requireMessageSetup } from './context.ts'
import { hotelAddress, hotelSettings, templateTexts } from './facts.ts'
import { deliver, whatsappCredentials } from './send.ts'

type Db = MessageDeps['db']
type Reader = Pick<Db, 'select' | 'execute'>
type SettingsRow = typeof guestMessageSettings.$inferSelect

export async function hotelOf(db: Reader, access: Access, propertyId: string) {
  const [row] = await db
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      archivedAt: properties.archivedAt,
      addressLine1: properties.addressLine1,
      area: properties.area,
      state: properties.state,
      checkInTime: properties.checkInTime,
      emailSender: properties.emailSender,
      emailFromAddress: properties.emailFromAddress,
    })
    .from(properties)
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  if (!row) throw hotelNotFound()
  if (row.archivedAt) throw hotelArchived()
  return row
}
export type Hotel = Awaited<ReturnType<typeof hotelOf>>

async function templatesOf(db: Reader, access: Access, propertyId: string) {
  const rows = await db
    .select()
    .from(guestMessageTemplates)
    .where(
      and(
        eq(guestMessageTemplates.organizationId, access.organizationId),
        eq(guestMessageTemplates.propertyId, propertyId),
      ),
    )
  return new Map(rows.map((row) => [row.kind, row]))
}

function missingOf(
  deps: MessageDeps,
  settings: SettingsRow | null,
  templates: Awaited<ReturnType<typeof templatesOf>>,
): string[] {
  const missing: string[] = []
  const on = GUEST_MESSAGE_KINDS.filter((kind) => templates.get(kind)?.on)
  if (on.length === 0) missing.push('Nothing is on yet. Turn on the messages guests should get.')
  if (settings?.whatsappStatus !== 'connected') {
    missing.push("WhatsApp isn't connected: messages to phones go by SMS.")
  } else {
    for (const kind of on) {
      if (templates.get(kind)?.whatsappStatus !== 'approved') {
        missing.push(
          `${GUEST_MESSAGE_KIND_LABELS[kind]} isn't approved on WhatsApp yet: it goes by SMS until it is.`,
        )
      }
    }
  }
  if (!settings?.reviewLink) missing.push('Add your review link: review requests wait for it.')
  if (!settings?.replyTo) missing.push('Add the email guests’ replies should go to.')
  if (!deps.messages.sms.ready) missing.push("SMS isn't set up on this server yet.")
  return missing
}

export async function readSettings(
  deps: MessageDeps,
  db: Reader,
  access: Access,
  hotel: Hotel,
): Promise<GuestMessageSettings> {
  const [settings, templates] = await Promise.all([
    hotelSettings(db, access.organizationId, hotel.id),
    templatesOf(db, access, hotel.id),
  ])
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    templates: GUEST_MESSAGE_KINDS.map((kind) => {
      const row = templates.get(kind)
      return {
        kind,
        on: row?.on ?? GUEST_MESSAGE_ON_BY_DEFAULT.has(kind),
        emailSubject: row?.emailSubject ?? DEFAULT_TEMPLATES[kind].emailSubject,
        emailText: row?.emailText ?? DEFAULT_TEMPLATES[kind].emailText,
        smsText: row?.smsText ?? DEFAULT_TEMPLATES[kind].smsText,
        whatsapp: { ...WHATSAPP_TEMPLATES[kind], status: row?.whatsappStatus ?? 'not_set_up' },
      }
    }),
    channels: {
      emailFrom: `${hotel.name} <${deps.messages.emailFromAddress}>`,
      replyTo: settings?.replyTo ?? null,
      smsSenderId: settings?.smsSenderId ?? DEFAULT_SMS_SENDER,
      reviewLink: settings?.reviewLink ?? null,
      whatsapp: {
        status: settings?.whatsappStatus ?? 'not_set_up',
        demo: settings?.whatsappDemo ?? false,
        phoneNumberId: settings?.whatsappPhoneNumberId ?? null,
        businessAccountId: settings?.whatsappBusinessAccountId ?? null,
        tokenHint: settings?.whatsappTokenLast4 ? `••••${settings.whatsappTokenLast4}` : null,
        displayPhone: settings?.whatsappDisplayPhone ?? null,
        checkedAt: settings?.whatsappCheckedAt?.toISOString() ?? null,
        problem: settings?.whatsappProblem ?? null,
        followUp: {
          name: settings?.whatsappFollowUpTemplate ?? FOLLOW_UP_TEMPLATE.name,
          language: settings?.whatsappFollowUpLanguage ?? FOLLOW_UP_TEMPLATE.language,
          status: settings?.whatsappFollowUpStatus ?? 'not_set_up',
        },
      },
      instagram: {
        status: settings?.instagramStatus ?? 'not_set_up',
        demo: settings?.instagramDemo ?? false,
        accountId: settings?.instagramAccountId ?? null,
        tokenHint: settings?.instagramTokenLast4 ? `••••${settings.instagramTokenLast4}` : null,
        username: settings?.instagramUsername ?? null,
        checkedAt: settings?.instagramCheckedAt?.toISOString() ?? null,
        problem: settings?.instagramProblem ?? null,
      },
    },
    missing: missingOf(deps, settings, templates),
    demoAllowed: deps.messages.demoAllowed,
  }
}

export async function getMessageSettings(
  deps: MessageDeps,
  access: Access,
  input: { propertyId: string },
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  return readSettings(deps, deps.db, access, await hotelOf(deps.db, access, input.propertyId))
}

const templateFacts = (row: {
  on: boolean
  emailSubject: string
  emailText: string
  smsText: string
}) => ({
  on: row.on,
  emailSubject: row.emailSubject,
  emailText: row.emailText,
  smsText: row.smsText,
})

export async function saveTemplate(
  deps: MessageDeps,
  access: Access,
  input: SaveGuestMessageTemplateInput,
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  const ask = saveGuestMessageTemplateSchema.parse(input)
  return deps.db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, ask.propertyId)
    const [existing] = await tx
      .select()
      .from(guestMessageTemplates)
      .where(
        and(
          eq(guestMessageTemplates.organizationId, access.organizationId),
          eq(guestMessageTemplates.propertyId, hotel.id),
          eq(guestMessageTemplates.kind, ask.kind),
        ),
      )
      .for('update')
    const before = existing
      ? templateFacts(existing)
      : { on: GUEST_MESSAGE_ON_BY_DEFAULT.has(ask.kind), ...DEFAULT_TEMPLATES[ask.kind] }
    const after = templateFacts(ask)
    if (existing) {
      await tx
        .update(guestMessageTemplates)
        .set({ ...after, updatedAt: new Date() })
        .where(eq(guestMessageTemplates.id, existing.id))
    } else {
      await tx.insert(guestMessageTemplates).values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        kind: ask.kind,
        ...after,
        // A hotel already connected (or on Demo) learns the template's status at its next check.
        whatsappStatus: await connectedStatus(tx, access, hotel.id),
      })
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await recordAudit(tx, access, {
        action: 'guest_messages.template_changed',
        entityType: 'guest_message_template',
        entityId: existing?.id ?? null,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { kind: ask.kind, ...before },
        after: { kind: ask.kind, ...after },
      })
    }
    return readSettings(deps, tx, access, hotel)
  })
}

// Demo WhatsApp approves every template at once.
async function connectedStatus(
  tx: Reader,
  access: Access,
  propertyId: string,
): Promise<WhatsAppTemplateStatus> {
  const settings = await hotelSettings(tx, access.organizationId, propertyId)
  return settings?.whatsappDemo && settings.whatsappStatus === 'connected'
    ? 'approved'
    : 'not_set_up'
}

const channelFacts = (row: SettingsRow | null) => ({
  replyTo: row?.replyTo ?? null,
  smsSenderId: row?.smsSenderId ?? DEFAULT_SMS_SENDER,
  reviewLink: row?.reviewLink ?? null,
  whatsappDemo: row?.whatsappDemo ?? false,
  whatsappPhoneNumberId: row?.whatsappPhoneNumberId ?? null,
  whatsappBusinessAccountId: row?.whatsappBusinessAccountId ?? null,
  // Whether a token is saved, and its last four: never the token.
  whatsappToken: row?.whatsappTokenLast4 ? `••••${row.whatsappTokenLast4}` : null,
  whatsappFollowUpTemplate: row?.whatsappFollowUpTemplate ?? FOLLOW_UP_TEMPLATE.name,
  whatsappFollowUpLanguage: row?.whatsappFollowUpLanguage ?? FOLLOW_UP_TEMPLATE.language,
})

export async function lockSettings(tx: Tx, access: Access, propertyId: string) {
  await tx
    .insert(guestMessageSettings)
    .values({ organizationId: access.organizationId, propertyId })
    .onConflictDoNothing({ target: guestMessageSettings.propertyId })
  const [row] = await tx
    .select()
    .from(guestMessageSettings)
    .where(
      and(
        eq(guestMessageSettings.organizationId, access.organizationId),
        eq(guestMessageSettings.propertyId, propertyId),
      ),
    )
    .for('update')
  if (!row) throw hotelNotFound()
  return row
}

const numberTaken = () =>
  new ORPCError('CONFLICT', {
    message: 'Another hotel already uses this WhatsApp number.',
    data: { code: 'NUMBER_TAKEN', field: 'whatsappPhoneNumberId' },
  })

export async function saveChannels(
  deps: MessageDeps,
  access: Access,
  input: SaveGuestMessageChannelsInput,
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  const ask = saveGuestMessageChannelsSchema.parse(input)
  const { hotel, check } = await deps.db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, ask.propertyId)
    const row = await lockSettings(tx, access, hotel.id)
    const wantsWhatsApp = Boolean(ask.whatsappPhoneNumberId)
    if (wantsWhatsApp && !ask.whatsappBusinessAccountId) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Enter the WhatsApp business account id too.',
        data: { field: 'whatsappBusinessAccountId' },
      })
    }
    if (wantsWhatsApp && !ask.whatsappToken && !row.whatsappTokenSealed) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Paste the access token from Meta.',
        data: { field: 'whatsappToken' },
      })
    }
    const [taken] = wantsWhatsApp
      ? await tx
          .select({ id: guestMessageSettings.id })
          .from(guestMessageSettings)
          .where(
            and(
              eq(guestMessageSettings.whatsappPhoneNumberId, ask.whatsappPhoneNumberId ?? ''),
              // Only a hotel Meta confirmed holds a number: an unconfirmed claim blocks nobody.
              eq(guestMessageSettings.whatsappStatus, 'connected'),
            ),
          )
      : []
    if (taken && taken.id !== row.id) throw numberTaken()
    const followUp = {
      whatsappFollowUpTemplate: ask.whatsappFollowUpTemplate ?? FOLLOW_UP_TEMPLATE.name,
      whatsappFollowUpLanguage: ask.whatsappFollowUpLanguage ?? FOLLOW_UP_TEMPLATE.language,
    }
    const followUpChanged =
      followUp.whatsappFollowUpTemplate !== row.whatsappFollowUpTemplate ||
      followUp.whatsappFollowUpLanguage !== row.whatsappFollowUpLanguage
    const whatsappChanged =
      (ask.whatsappPhoneNumberId ?? null) !== row.whatsappPhoneNumberId ||
      (ask.whatsappBusinessAccountId ?? null) !== row.whatsappBusinessAccountId ||
      Boolean(ask.whatsappToken)
    // Typing a number replaces Demo WhatsApp; leaving it blank keeps Demo, or clears a real one.
    const whatsapp = wantsWhatsApp
      ? {
          whatsappDemo: false,
          whatsappPhoneNumberId: ask.whatsappPhoneNumberId ?? null,
          whatsappBusinessAccountId: ask.whatsappBusinessAccountId ?? null,
          ...(ask.whatsappToken
            ? {
                whatsappTokenSealed: sealSecret(ask.whatsappToken),
                whatsappTokenLast4: ask.whatsappToken.slice(-4),
              }
            : {}),
          ...(whatsappChanged
            ? { whatsappStatus: 'failed' as const, whatsappProblem: 'Checking…' }
            : {}),
        }
      : row.whatsappDemo
        ? {}
        : {
            whatsappPhoneNumberId: null,
            whatsappBusinessAccountId: null,
            whatsappTokenSealed: null,
            whatsappTokenLast4: null,
            whatsappDisplayPhone: null,
            whatsappStatus: 'not_set_up' as const,
            whatsappProblem: null,
            whatsappCheckedAt: null,
          }
    const [after] = await tx
      .update(guestMessageSettings)
      .set({
        replyTo: ask.replyTo ?? null,
        reviewLink: ask.reviewLink ?? null,
        ...whatsapp,
        ...followUp,
        // A renamed template is unknown until the next check.
        ...(followUpChanged ? { whatsappFollowUpStatus: 'not_set_up' as const } : {}),
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, row.id))
      .returning()
    if (!after) throw new Error('message settings not saved')
    if (!wantsWhatsApp && !row.whatsappDemo) await setTemplateStatuses(tx, access, hotel.id, null)
    await auditChannels(tx, access, hotel, row, after)
    const connected = row.whatsappStatus === 'connected' || row.whatsappDemo
    return {
      hotel,
      check: (wantsWhatsApp && whatsappChanged) || (followUpChanged && connected),
    }
  })
  // Meta is asked after the save commits: a slow answer never holds the row.
  if (check) await runCheck(deps, access, hotel.id)
  return readSettings(deps, deps.db, access, hotel)
}

async function auditChannels(
  tx: Tx,
  access: Access,
  hotel: Hotel,
  before: SettingsRow,
  after: SettingsRow,
) {
  const b = channelFacts(before)
  const a = channelFacts(after)
  if (
    JSON.stringify(b) === JSON.stringify(a) &&
    before.whatsappTokenSealed === after.whatsappTokenSealed
  ) {
    return
  }
  await recordAudit(tx, access, {
    action: 'guest_messages.channel_changed',
    entityType: 'guest_message_settings',
    entityId: after.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: b,
    after: { ...a, tokenReplaced: before.whatsappTokenSealed !== after.whatsappTokenSealed },
  })
}

async function setTemplateStatuses(
  tx: Pick<Db, 'insert' | 'update'>,
  access: Access,
  propertyId: string,
  statuses: Record<string, WhatsAppTemplateStatus> | null,
) {
  for (const kind of GUEST_MESSAGE_KINDS) {
    const status = statuses?.[WHATSAPP_TEMPLATES[kind].name] ?? 'not_set_up'
    await tx
      .insert(guestMessageTemplates)
      .values({
        organizationId: access.organizationId,
        propertyId,
        kind,
        // Not the column's default (off): a hotel connecting WhatsApp keeps its messages on.
        on: GUEST_MESSAGE_ON_BY_DEFAULT.has(kind),
        whatsappStatus: status,
        ...DEFAULT_TEMPLATES[kind],
      })
      .onConflictDoUpdate({
        target: [guestMessageTemplates.propertyId, guestMessageTemplates.kind],
        set: { whatsappStatus: status, updatedAt: new Date() },
      })
  }
}

// Asks Meta (or Demo) whether the number answers and which templates are approved, and records it.
async function runCheck(deps: MessageDeps, access: Access, propertyId: string) {
  const settings = await hotelSettings(deps.db, access.organizationId, propertyId)
  if (!settings || (!settings.whatsappDemo && !settings.whatsappPhoneNumberId)) return
  const provider = settings.whatsappDemo ? deps.messages.demoWhatsApp : deps.messages.whatsapp
  const credentials = whatsappCredentials(settings)
  let outcome: {
    status: 'connected' | 'failed'
    problem: string | null
    displayPhone: string | null
    statuses: Record<string, WhatsAppTemplateStatus> | null
  }
  try {
    const { displayPhone } = await provider.check(credentials)
    const statuses = await provider.templateStatuses(credentials, [
      ...GUEST_MESSAGE_KINDS.map((kind) => WHATSAPP_TEMPLATES[kind].name),
      settings.whatsappFollowUpTemplate,
    ])
    outcome = { status: 'connected', problem: null, displayPhone, statuses }
  } catch (error) {
    const problem =
      error instanceof ProviderRejected
        ? error.message
        : "Meta didn't answer. Try again in a minute."
    outcome = { status: 'failed', problem, displayPhone: null, statuses: null }
  }
  try {
    await recordCheck(deps, access, propertyId, settings, outcome)
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    // Another hotel had Meta confirm this number first: it keeps it.
    await deps.db
      .update(guestMessageSettings)
      .set({
        whatsappStatus: 'failed',
        whatsappProblem: 'Another hotel already uses this WhatsApp number.',
        whatsappCheckedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, settings.id))
  }
}

async function recordCheck(
  deps: MessageDeps,
  access: Access,
  propertyId: string,
  settings: SettingsRow,
  outcome: {
    status: 'connected' | 'failed'
    problem: string | null
    displayPhone: string | null
    statuses: Record<string, WhatsAppTemplateStatus> | null
  },
) {
  await deps.db.transaction(async (tx) => {
    await tx
      .update(guestMessageSettings)
      .set({
        whatsappStatus: outcome.status,
        whatsappProblem: outcome.problem,
        whatsappDisplayPhone: settings.whatsappDemo ? 'Demo WhatsApp' : outcome.displayPhone,
        whatsappCheckedAt: new Date(),
        whatsappFollowUpStatus:
          outcome.statuses?.[settings.whatsappFollowUpTemplate] ?? 'not_set_up',
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, settings.id))
    await setTemplateStatuses(tx, access, propertyId, outcome.statuses)
    // Stage 4 brick 6: the guest inbox's default quick replies, when WhatsApp first connects.
    if (outcome.status === 'connected' && settings.whatsappStatus !== 'connected') {
      await seedQuickReplies(tx, access.organizationId, propertyId)
    }
  })
}

export async function checkWhatsApp(
  deps: MessageDeps,
  access: Access,
  input: { propertyId: string },
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  const hotel = await hotelOf(deps.db, access, input.propertyId)
  await runCheck(deps, access, hotel.id)
  return readSettings(deps, deps.db, access, hotel)
}

// Demo WhatsApp (local servers only, like Demo Paystack): connected, every template approved,
// nothing ever leaves the server.
export async function useDemoWhatsApp(
  deps: MessageDeps,
  access: Access,
  input: { propertyId: string },
): Promise<GuestMessageSettings> {
  requireMessageSetup(access)
  if (!deps.messages.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo WhatsApp is for local servers only.' })
  }
  const hotel = await deps.db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, input.propertyId)
    const row = await lockSettings(tx, access, hotel.id)
    const [after] = await tx
      .update(guestMessageSettings)
      .set({
        whatsappDemo: true,
        whatsappPhoneNumberId: null,
        whatsappBusinessAccountId: null,
        whatsappTokenSealed: null,
        whatsappTokenLast4: null,
        updatedAt: new Date(),
      })
      .where(eq(guestMessageSettings.id, row.id))
      .returning()
    if (after) await auditChannels(tx, access, hotel, row, after)
    return hotel
  })
  await runCheck(deps, access, hotel.id)
  return readSettings(deps, deps.db, access, hotel)
}

// Send me a test: this message, filled with the hotel's own details and a sample booking, to the
// signed-in person's own email on file (never a typed address: that could message anyone in the
// hotel's name). At most TEST_SENDS_PER_HOUR per person and hotel, counted from the audit events
// `guest_messages.test_sent` under a lock; the message itself isn't in the log.
export async function sendTestMessage(
  deps: MessageDeps,
  access: Access,
  input: SendTestMessageInput,
): Promise<SendTestResult> {
  requireMessageSetup(access)
  const ask = sendTestMessageSchema.parse(input)
  const hotel = await hotelOf(deps.db, access, ask.propertyId)
  const [me] = await deps.db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, access.userId))
  const email = me?.email ?? null
  if (!email) {
    throw new ORPCError('BAD_REQUEST', { message: 'Add an email to your profile first.' })
  }
  await deps.db.transaction(async (tx) => {
    // One person's test sends at one hotel, one at a time.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`guest-message-test:${access.userId}:${hotel.id}`}))`,
    )
    const [recent] = await tx
      .select({ n: count() })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, access.organizationId),
          eq(auditEvents.actorUserId, access.userId),
          eq(auditEvents.propertyId, hotel.id),
          eq(auditEvents.action, 'guest_messages.test_sent'),
          gt(auditEvents.createdAt, new Date(Date.now() - 60 * 60 * 1000)),
        ),
      )
    if ((recent?.n ?? 0) >= TEST_SENDS_PER_HOUR) {
      throw new ORPCError('TOO_MANY_REQUESTS', {
        message: `That's ${TEST_SENDS_PER_HOUR} tests this hour. Try again later.`,
      })
    }
    await recordAudit(tx, access, {
      action: 'guest_messages.test_sent',
      entityType: 'guest_message_template',
      entityId: null,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: null,
      after: { kind: ask.kind, channel: 'email' },
    })
  })
  const [settings, templates, site] = await Promise.all([
    hotelSettings(deps.db, access.organizationId, hotel.id),
    templatesOf(deps.db, access, hotel.id),
    deps.db
      .select({ phone: bookingSites.phone })
      .from(bookingSites)
      .where(
        and(
          eq(bookingSites.organizationId, access.organizationId),
          eq(bookingSites.propertyId, hotel.id),
        ),
      ),
  ])
  const texts = templateTexts({ templates }, ask.kind)
  const values = {
    ...SAMPLE_VALUES,
    hotel_name: hotel.name,
    hotel_address: hotelAddress(hotel),
    hotel_phone: site[0]?.phone ? formatPhone(site[0].phone) : null,
    check_in_time: hotel.checkInTime.slice(0, 5),
    review_link: settings?.reviewLink ?? null,
  }
  const channels: GuestMessageChannel[] = ['email']
  const result: SendTestResult = { sent: [], problems: [] }
  for (const channel of channels) {
    const target = {
      organizationId: access.organizationId,
      propertyId: hotel.id,
      kind: ask.kind as GuestMessageKind,
      values,
      texts: { ...texts, emailSubject: `[Test] ${texts.emailSubject}` },
      settings,
      hotelName: hotel.name,
      fromLocalPart: hotel.emailSender,
      fromAddress: hotel.emailFromAddress,
      email,
      phone: null,
      messageId: null,
      resends: 0,
    }
    try {
      const outcome = await deliver(deps, target, channel)
      if (outcome.status === 'sent') result.sent.push(channel)
      else if ('reason' in outcome) result.problems.push(outcome.reason)
    } catch (error) {
      result.problems.push(
        error instanceof ProviderRejected
          ? `${channel === 'email' ? 'Email' : channel === 'sms' ? 'SMS' : 'WhatsApp'}: ${error.message}`
          : "The message service didn't answer. Try again in a minute.",
      )
    }
  }
  return result
}
