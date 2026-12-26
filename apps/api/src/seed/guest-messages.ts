// The demo's guest messages (spec: docs/specs/stage-4-guest-messages.md, "Demo seed"): the three
// default templates on at every hotel; Kora Victoria Island with its review link, replies to the
// front desk and Demo WhatsApp connected (every template approved). The log as if Vento had been
// sending: Mr Mensah's WhatsApp pre-arrival message delivered and read (golden thread hop 3), Ada
// Okafor's site confirmation by WhatsApp and email, Ngozi Eze's confirmation not on WhatsApp and
// its SMS failed ("Number not reachable", for Send again), and a review request skipped because
// the guest asked for none. Texts are rendered from the templates, as the sender does.
import {
  addDays,
  DEFAULT_TEMPLATES,
  GUEST_MESSAGE_KINDS,
  type GuestMessageKind,
  renderTemplate,
  WHATSAPP_TEMPLATES,
} from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import {
  guestMessageSettings,
  guestMessages,
  guestMessageTemplates,
} from '../db/schema/guest-messages.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadFacts, valuesOf } from '../guest-messages/facts.ts'
import type { Tx } from '../reservations/context.ts'

type Context = { organizationId: string; vi: string; actor: Actor }

const BASE_URL = process.env.PUBLIC_BASE_URL ?? 'http://localhost:5180'
const HOUR = 60 * 60 * 1000

// A reservation at Victoria Island by its guest's name (newest first).
async function reservationOf(tx: Tx, context: Context, firstName: string, lastName: string) {
  const [row] = await tx
    .select({ id: reservations.id, arrival: reservations.arrival, bookedAt: reservations.bookedAt })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .where(
      and(
        eq(reservations.organizationId, context.organizationId),
        eq(reservations.propertyId, context.vi),
        eq(guests.firstName, firstName),
        eq(guests.lastName, lastName),
      ),
    )
    .orderBy(desc(reservations.bookedAt))
    .limit(1)
  return row ?? null
}

type Sent = {
  kind: GuestMessageKind
  channel: 'whatsapp' | 'sms' | 'email'
  status: 'sent' | 'delivered' | 'read' | 'failed'
  reason?: string
  at: Date
}

// One logged message, its text rendered from the default template with the booking's facts.
export async function logged(tx: Tx, reservationId: string, sent: Sent) {
  const facts = await loadFacts(tx, reservationId)
  if (!facts) return
  const values = valuesOf(facts, BASE_URL)
  const texts = DEFAULT_TEMPLATES[sent.kind]
  const email = sent.channel === 'email'
  const recipient = email ? facts.guest.email : facts.guest.phone
  if (!recipient) return
  const body =
    sent.channel === 'whatsapp'
      ? renderTemplate(WHATSAPP_TEMPLATES[sent.kind].text, values)
      : renderTemplate(email ? texts.emailText : texts.smsText, values)
  const later = (hours: number) => new Date(sent.at.getTime() + hours * HOUR)
  await tx
    .insert(guestMessages)
    .values({
      organizationId: facts.reservation.organizationId,
      propertyId: facts.reservation.propertyId,
      reservationId,
      guestId: facts.reservation.guestId,
      kind: sent.kind,
      channel: sent.channel,
      status: sent.status,
      reason: sent.reason ?? null,
      recipient,
      subject: email ? renderTemplate(texts.emailSubject, values) : null,
      body,
      sendAfter: sent.at,
      attempts: 1,
      providerMessageId: `demo-${sent.channel}-${reservationId.slice(-12)}-${sent.kind}`,
      sentAt: sent.at,
      deliveredAt: sent.status === 'delivered' || sent.status === 'read' ? later(0.01) : null,
      readAt: sent.status === 'read' ? later(0.5) : null,
      failedAt: sent.status === 'failed' ? later(0.01) : null,
      createdAt: sent.at,
    })
    .onConflictDoNothing()
}

// Confirmations start on (GUEST_MESSAGE_ON_BY_DEFAULT), so the demo's history and walkthrough
// bookings would each queue one to fake addresses. Off until seedGuestMessages turns them on.
export async function holdConfirmations(tx: Tx, organizationId: string, propertyId: string) {
  await tx.insert(guestMessageTemplates).values({
    organizationId,
    propertyId,
    kind: 'confirmation',
    on: false,
    ...DEFAULT_TEMPLATES.confirmation,
  })
}

export async function seedGuestMessages(tx: Tx, context: Context): Promise<string[]> {
  const hotels = await tx
    .select({ id: properties.id, businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.organizationId, context.organizationId))
  for (const hotel of hotels) {
    const demo = hotel.id === context.vi
    for (const kind of GUEST_MESSAGE_KINDS) {
      await tx
        .insert(guestMessageTemplates)
        .values({
          organizationId: context.organizationId,
          propertyId: hotel.id,
          kind,
          on: true,
          ...DEFAULT_TEMPLATES[kind],
          whatsappStatus: demo ? 'approved' : 'not_set_up',
        })
        .onConflictDoUpdate({
          target: [guestMessageTemplates.propertyId, guestMessageTemplates.kind],
          set: { on: true, whatsappStatus: demo ? 'approved' : 'not_set_up' },
        })
    }
  }
  const [vi] = hotels.filter((h) => h.id === context.vi)
  if (!vi) throw new Error('The demo needs Kora Victoria Island')
  const [settings] = await tx
    .insert(guestMessageSettings)
    .values({
      organizationId: context.organizationId,
      propertyId: context.vi,
      replyTo: 'frontdesk.vi@kora.example',
      smsSenderId: 'Kora',
      reviewLink: 'https://g.page/r/kora-victoria-island/review',
      whatsappStatus: 'connected',
      whatsappDemo: true,
      whatsappDisplayPhone: 'Demo WhatsApp',
      whatsappCheckedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: guestMessageSettings.id })
  if (settings) {
    await recordAudit(tx, context.actor, {
      action: 'guest_messages.channel_changed',
      entityType: 'guest_message_settings',
      entityId: settings.id,
      propertyId: context.vi,
      businessDate: vi.businessDate,
      before: null,
      after: {
        replyTo: 'frontdesk.vi@kora.example',
        smsSenderId: 'Kora',
        reviewLink: 'https://g.page/r/kora-victoria-island/review',
        whatsappDemo: true,
      },
    })
  }

  const now = Date.now()
  const lines: string[] = []
  const mensah = await reservationOf(tx, context, 'Daniel', 'Mensah')
  if (mensah) {
    // Two days before arrival at 10:00 in Lagos (09:00 UTC), or an hour ago if that's still ahead.
    const due = new Date(`${addDays(mensah.arrival, -2)}T09:00:00Z`).getTime()
    await logged(tx, mensah.id, {
      kind: 'pre_arrival',
      channel: 'whatsapp',
      status: 'read',
      at: new Date(Math.min(due, now - HOUR)),
    })
    lines.push("Guest messages: Mr Mensah's WhatsApp pre-arrival message, delivered and read")
  }
  const ada = await reservationOf(tx, context, 'Ada', 'Okafor')
  if (ada) {
    const at = new Date(Math.min(ada.bookedAt.getTime() + 40_000, now - 60_000))
    await logged(tx, ada.id, { kind: 'confirmation', channel: 'whatsapp', status: 'read', at })
    await logged(tx, ada.id, { kind: 'confirmation', channel: 'email', status: 'delivered', at })
  }
  const ngozi = await reservationOf(tx, context, 'Ngozi', 'Eze')
  if (ngozi) {
    const at = new Date(now - 2 * HOUR)
    await logged(tx, ngozi.id, {
      kind: 'confirmation',
      channel: 'whatsapp',
      status: 'failed',
      reason: 'Not on WhatsApp · SMS sent instead',
      at,
    })
    await logged(tx, ngozi.id, {
      kind: 'confirmation',
      channel: 'sms',
      status: 'failed',
      reason: 'Number not reachable',
      at: new Date(at.getTime() + 5_000),
    })
  }
  // A guest who checked out yesterday and asked for no review requests.
  const { rows } = await tx.execute<{ id: string; guest_id: string }>(sql`
    select r.id, r.guest_id from reservations r
    where r.organization_id = ${context.organizationId}::uuid and r.property_id = ${context.vi}::uuid
      and r.status = 'checked_out'
    order by r.departure desc limit 1`)
  const out = rows[0]
  if (out) {
    await tx
      .update(guests)
      .set({ reviewRequestsOptedOutAt: new Date(now - 30 * 24 * HOUR) })
      .where(eq(guests.id, out.guest_id))
    await tx
      .insert(guestMessages)
      .values({
        organizationId: context.organizationId,
        propertyId: context.vi,
        reservationId: out.id,
        guestId: out.guest_id,
        kind: 'review_request',
        channel: null,
        status: 'skipped',
        reason: 'Asked not to get review requests',
        sendAfter: new Date(now - 3 * HOUR),
        createdAt: new Date(now - 3 * HOUR),
      })
      .onConflictDoNothing()
  }
  lines.push(
    "Guest messages: Guests › Messages has the three templates on and Demo WhatsApp connected at Victoria Island; the log shows Ada Okafor's confirmation and Ngozi Eze's failed SMS to send again",
  )
  return lines
}
