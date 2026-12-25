// "Send a demo message" (spec: "Demo"): on local and test servers only, for a hotel on Demo WhatsApp
// or (brick 7) Demo Instagram, a made-up guest's message goes through the same ingest as Meta's
// webhook, so the inbox, the unread badge and a booking from the chat can be tried without a phone.
import { ORPCError } from '@orpc/server'
import { type DemoMessageInput, demoMessageSchema, newId } from '@vento/shared'
import { askAssistant } from '../assistant/ask.ts'
import { hotelSettings } from '../guest-messages/facts.ts'
import { DEMO_INSTAGRAM_GUESTS } from '../providers/instagram.ts'
import { type Access, requireListableHotel } from '../tenancy/access.ts'
import { type InboxDeps, requireInbox } from './context.ts'
import { ingestMessages } from './ingest.ts'
import { ingestInstagram } from './instagram.ts'

// Made-up guests (never real people) and the questions Nigerian guests actually ask.
const GUESTS = [
  { name: 'Ifeoma Chukwu', phone: '+2348090000101' },
  { name: 'Babatunde Lawal', phone: '+2348090000102' },
  { name: 'Zainab Musa', phone: '+2348090000103' },
  { name: 'Emeka Obi', phone: '+2348090000104' },
]
const QUESTIONS = [
  'Good afternoon. Do you have a room for this weekend, Friday to Sunday?',
  'Hello, how much is your Deluxe room per night? Is breakfast included?',
  'Please is there parking at the hotel, and do you have 24-hour light?',
  'Hi, I want to book for 2 people next Tuesday. Can I pay by transfer?',
]

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T

export async function sendDemoMessage(
  deps: InboxDeps,
  access: Access,
  input: DemoMessageInput,
): Promise<{ conversationId: string }> {
  requireInbox(access)
  const ask = demoMessageSchema.parse(input)
  if (!deps.messages.demoAllowed) {
    throw new ORPCError('FORBIDDEN', { message: 'Demo messages are for local servers only.' })
  }
  // What the person typed (to try the assistant with it), else one of the usual questions.
  const text = ask.text || pick(QUESTIONS)
  const hotel = await requireListableHotel(deps.db, access, ask.propertyId)
  const settings = await hotelSettings(deps.db, access.organizationId, hotel.id)
  if (ask.channel === 'instagram') {
    if (!settings?.instagramDemo || settings.instagramStatus !== 'connected') {
      throw new ORPCError('NOT_FOUND', {
        message: 'This hotel isn’t on Demo Instagram. Turn it on in Guest messages.',
        data: { code: 'NOT_DEMO' },
      })
    }
    const guest = pick(DEMO_INSTAGRAM_GUESTS)
    const [conversationId] = await ingestInstagram(
      deps,
      { organizationId: access.organizationId, propertyId: hotel.id },
      [
        {
          sender: guest.id,
          recipient: 'demo',
          timestamp: Date.now(),
          message: { mid: `aWdfZAG1-demo-${newId()}`, text },
        },
      ],
      { allFeatures: deps.messages.allFeatures ?? false, waitForProfiles: true },
    )
    if (!conversationId) throw new Error('demo message not stored')
    askAssistant(deps.queue, [conversationId])
    return { conversationId }
  }
  if (!settings?.whatsappDemo || settings.whatsappStatus !== 'connected') {
    throw new ORPCError('NOT_FOUND', {
      message: 'This hotel isn’t on Demo WhatsApp. Turn it on in Guest messages.',
      data: { code: 'NOT_DEMO' },
    })
  }
  const guest = pick(GUESTS)
  const [conversationId] = await ingestMessages(
    deps.db,
    { organizationId: access.organizationId, propertyId: hotel.id },
    [
      {
        id: `wamid.demo-${newId()}`,
        from: guest.phone.slice(1),
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text',
        text,
        name: guest.name,
      },
    ],
    { allFeatures: deps.messages.allFeatures ?? false },
  )
  if (!conversationId) throw new Error('demo message not stored')
  askAssistant(deps.queue, [conversationId])
  return { conversationId }
}
