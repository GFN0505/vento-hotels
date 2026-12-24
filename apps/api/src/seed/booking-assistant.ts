// The demo's booking assistant (spec: docs/specs/stage-4-booking-assistant.md, "Demo seed"), at
// Kora Victoria Island: on with the mock model, a "What guests should know" text and a daily limit
// of 300. Two chats answered by the real assistant turn (the mock model, the booking site's live
// quote, Demo WhatsApp and Demo Instagram, so nothing leaves the machine): Chinedu on WhatsApp
// asking about the 10th to 12th of next month, answered with prices and a booking link; @kemi.weekends on Instagram
// asking for a discount for a wedding party, handed over, unread and with no handler. Runs after the
// group is saved, since a turn writes in its own transactions as it does on a server.
import { ASSISTANT_RULES } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { replyToChat } from '../assistant/reply.ts'
import { type Actor, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { assistantSettings } from '../db/schema/assistant.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import { MockAssistantModel } from '../integrations/assistant/mock.ts'
import { MemoryEmailProvider } from '../providers/email.ts'
import { DEMO_INSTAGRAM_GUESTS, MemoryInstagramProvider } from '../providers/instagram.ts'
import { MemorySmsProvider } from '../providers/sms.ts'
import { MemoryWhatsAppProvider } from '../providers/whatsapp.ts'

// Always a stay ahead with prices loaded: the 10th to 12th of next month (a fixed "20–22 Dec" went
// into the past and the demo chat stopped quoting a price).
const STAY_ASKED = (() => {
  const now = new Date()
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 10))
  return `10–12 ${next.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`
})()

export const DEMO_WHAT_TO_KNOW = [
  'Parking: free and guarded, about 40 cars, in front of the hotel.',
  'Airport pickup: ₦35,000 each way from Murtala Muhammed Airport; ask the front desk a day ahead.',
  'Pool: 7am to 9pm, free for guests. Gym: open 24 hours.',
  'Power: 24-hour light; the generator takes over in seconds.',
  'Directions: on Adeola Odeku Street, Victoria Island, five minutes from Eko Atlantic.',
  'Children under 5 stay free in their parents’ room.',
].join('\n')

type Context = {
  organizationId: string
  vi: string
  // Tunde Bello, GM at Victoria Island: he turned the assistant on.
  tunde: Actor
}

// Memory providers only: the seed's assistant never reaches Meta, Termii or Anthropic.
function demoMessages(): MessagingSettings {
  return {
    email: new MemoryEmailProvider(),
    sms: new MemorySmsProvider(),
    whatsapp: new MemoryWhatsAppProvider(),
    demoWhatsApp: new MemoryWhatsAppProvider(),
    instagram: new MemoryInstagramProvider(),
    demoInstagram: new MemoryInstagramProvider(),
    demoAllowed: true,
    emailFromAddress: 'bookings@mail.vento.test',
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:5180',
    linkSecret: 'demo-seed-link-secret-never-used-for-real-links',
    webhooks: {},
    // As on a local server (VENTO_ALL_FEATURES): every module on.
    allFeatures: true,
    assistant: new MockAssistantModel(),
  }
}

export async function seedBookingAssistant(db: Database, context: Context): Promise<string[]> {
  const { organizationId, vi } = context
  // A paid add-on, off by default: on for the demo group.
  await switchFeature(db, organizationId, {
    feature: 'booking_assistant',
    to: 'on',
    reason: 'Demo: the booking assistant for the walkthrough',
  })
  const now = Date.now()
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000)
  const kemi = DEMO_INSTAGRAM_GUESTS[2]
  const chats = await db.transaction(async (tx) => {
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, vi))
    if (!hotel) throw new Error('The demo needs Kora Victoria Island')
    await tx.insert(assistantSettings).values({
      organizationId,
      propertyId: vi,
      on: true,
      whatToKnow: DEMO_WHAT_TO_KNOW,
      dailyCap: ASSISTANT_RULES.dailyCapDefault,
      updatedByMemberId: context.tunde.memberId,
    })
    const event = {
      entityType: 'assistant',
      entityId: vi,
      propertyId: vi,
      businessDate: hotel.businessDate,
    }
    await recordAudit(tx, context.tunde, {
      ...event,
      action: 'assistant.turned_on',
      before: { on: false },
      after: { on: true },
    })
    await recordAudit(tx, context.tunde, {
      ...event,
      action: 'assistant.settings_changed',
      before: { whatToKnowLength: 0, dailyCap: ASSISTANT_RULES.dailyCapDefault },
      after: {
        whatToKnowLength: DEMO_WHAT_TO_KNOW.length,
        dailyCap: ASSISTANT_RULES.dailyCapDefault,
      },
    })

    const ask = `Hi, do you have a room for ${STAY_ASKED}? 2 adults. Is breakfast included?`
    const [whatsapp] = await tx
      .insert(conversations)
      .values({
        organizationId,
        propertyId: vi,
        channel: 'whatsapp',
        guestPhone: '+2348090000301',
        whatsappName: 'Chinedu Okeke',
        lastMessageAt: at(3),
        lastInboundAt: at(3),
        lastPreview: ask,
        lastDirection: 'in',
        unread: 1,
      })
      .returning({ id: conversations.id })
    const discount = 'Can you do ₦60k instead? We’re 15 people for a wedding.'
    const [instagram] = await tx
      .insert(conversations)
      .values({
        organizationId,
        propertyId: vi,
        channel: 'instagram',
        instagramId: kemi.id,
        instagramName: kemi.name,
        instagramUsername: kemi.username,
        lastMessageAt: at(8),
        lastInboundAt: at(8),
        lastPreview: discount,
        lastDirection: 'in',
        unread: 1,
      })
      .returning({ id: conversations.id })
    if (!whatsapp || !instagram) throw new Error('The assistant’s demo chats weren’t created')
    await tx.insert(conversationMessages).values([
      {
        organizationId,
        propertyId: vi,
        conversationId: whatsapp.id,
        channel: 'whatsapp',
        direction: 'in',
        kind: 'text',
        body: ask,
        status: 'received',
        providerMessageId: 'wamid.demo-seed-assistant-1',
        at: at(3),
      },
      {
        organizationId,
        propertyId: vi,
        conversationId: instagram.id,
        channel: 'instagram',
        direction: 'in',
        kind: 'text',
        body: discount,
        status: 'received',
        providerMessageId: 'aWdfZAG1-demo-seed-kemi-1',
        at: at(8),
      },
    ])
    return { whatsapp: whatsapp.id, instagram: instagram.id }
  })

  const deps = { db, messages: demoMessages() }
  const quoted = await replyToChat(deps, chats.whatsapp)
  const handed = await replyToChat(deps, chats.instagram)
  return [
    `Booking assistant on at Kora Victoria Island (mock model, Rates & channels › Booking assistant): Chinedu Okeke on WhatsApp asked about ${STAY_ASKED} and got ${quoted?.outcome === 'answered' ? 'live prices and a booking link' : 'an answer'}; @kemi.weekends on Instagram asked for a discount for a wedding and was ${handed?.outcome === 'handed_over' ? 'handed over (unread, no handler)' : 'answered'}. Send a demo message in Guest inbox to see it answer`,
  ]
}
