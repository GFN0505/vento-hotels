// The booking assistant against the test database, with the mock model (spec:
// docs/specs/stage-4-booking-assistant.md, "Tests"): question to quote to link, and a booking from
// the link counting for WhatsApp; hand-over on a discount, a group, a complaint, a person and a
// photo; an invented price blocked; silent with a handler or after a hand-over, and Let the
// assistant answer; the switch turned off mid-turn; the daily limit; quick messages and replays;
// refusal, timeout and error; nothing about the guest in the model's request; settings and their
// audit; another group and an Ikeja-only GM; Delete chat taking the turns with it.
import { createHmac } from 'node:crypto'
import {
  ASSISTANT_LINES,
  type AssistantRecent,
  type AssistantSettings,
  addDays,
  type Conversation,
  calendarDateIn,
  newId,
  type SiteBooking,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { assistantSettings, assistantTurns } from '../db/schema/assistant.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { notifications } from '../db/schema/notifications.ts'
import { reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { AssistantUnavailable } from '../integrations/assistant/provider.ts'
import { type KoraBooking, koraBooking } from '../reservations/testing.ts'
import { createType } from '../rooms/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { handOverUnanswered, waitingChats } from './no-reply.ts'
import { replyToChat } from './reply.ts'

const url = process.env.TEST_DATABASE_URL
// Unique per run: other suites in the same database connect their own hotels to a number.
const VI_NUMBER = `1067${Date.now().toString().slice(-11)}`
const USAGE = { inputTokens: 10, outputTokens: 5 }

describe.skipIf(!url)('booking assistant', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  afterEach(() => {
    t.assistant.script = null
  })
  let k: KoraBooking
  let ikejaGm: Person
  let phoneSeq = 100
  const freshPhone = () => `234806555${String(phoneSeq++).padStart(4, '0')}`
  const slug = `kora-vi-ai-${newId().slice(-8)}`
  const today = calendarDateIn('Africa/Lagos')
  const day = (n: number) => addDays(today, n)
  const deps = () => ({ db: t.db, messages: t.messages })
  const turn = (conversationId: string, extra: { timeoutMs?: number } = {}) =>
    replyToChat({ ...deps(), ...extra }, conversationId)

  type Answer<T> = { status: number; data: T & { message?: string; data?: { code?: string } } }
  const rpc = <T>(cookie: string, path: string, input: unknown) =>
    t.rpc<T>(cookie, path, input) as Promise<Answer<T>>
  const save = (cookie: string, input: Record<string, unknown> = {}) =>
    rpc<AssistantSettings>(cookie, 'assistant/save', {
      propertyId: k.vi.id,
      on: true,
      whatToKnow: 'Parking: free, 40 cars, guarded at night.\nPool: 7am to 9pm.',
      dailyCap: 300,
      ...input,
    })

  async function inbound(
    from: string,
    text: string,
    extra: { type?: string; name?: string } = {},
  ): Promise<Response> {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '102290129340398',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '15550783881', phone_number_id: VI_NUMBER },
                contacts: [{ profile: { name: extra.name ?? 'Ada Okafor' }, wa_id: from }],
                messages: [
                  {
                    from,
                    id: `wamid.${newId()}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: extra.type ?? 'text',
                    ...(extra.type && extra.type !== 'text'
                      ? { image: { id: '1' } }
                      : { text: { body: text } }),
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    return t.app.request('/webhooks/messages/whatsapp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')}`,
      },
      body,
    })
  }
  const chatOf = async (from: string) => {
    const [row] = await t.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.propertyId, k.vi.id), eq(conversations.guestPhone, `+${from}`)))
    if (!row) throw new Error('no conversation')
    return row
  }
  const newChat = async (text: string, extra: { type?: string; name?: string } = {}) => {
    const from = freshPhone()
    await inbound(from, text, extra)
    return { from, chat: await chatOf(from) }
  }
  const messagesOf = (conversationId: string) =>
    t.db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(asc(conversationMessages.at))
  const assistantMessages = async (conversationId: string) =>
    (await messagesOf(conversationId)).filter((m) => m.byAssistant)
  const turnsOf = (conversationId: string) =>
    t.db.select().from(assistantTurns).where(eq(assistantTurns.conversationId, conversationId))
  const ask = (nights = 2) =>
    `Hi, do you have a room from ${day(10)} to ${day(10 + nights)}? 2 adults. Is breakfast included?`

  beforeAll(async () => {
    k = await koraBooking(t)
    for (const feature of ['booking_engine', 'booking_assistant', 'guests_sales']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const [other] = await t.db
      .select({ organizationId: properties.organizationId })
      .from(properties)
      .where(eq(properties.id, k.otherHotel.id))
    for (const feature of ['booking_engine', 'booking_assistant']) {
      await switchFeature(t.db, other?.organizationId ?? '', { feature, to: 'on', reason: 'Tests' })
    }
    ikejaGm = await person(t, k.orgId, 'Musa Ikeja', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    const channels = await rpc(k.gm.cookie, 'guestMessages/saveChannels', {
      propertyId: k.vi.id,
      whatsappPhoneNumberId: VI_NUMBER,
      whatsappBusinessAccountId: '102290129340398',
      whatsappToken: 'EAAG-kora-vi-assistant-token',
      reviewLink: '',
    })
    if (channels.status !== 200) throw new Error(`channels failed: ${channels.data.message}`)
  }, 120_000)

  describe('settings', () => {
    it('is off at first, and can’t be turned on while the booking site is off', async () => {
      const first = await rpc<AssistantSettings>(k.gm.cookie, 'assistant/get', {
        propertyId: k.vi.id,
      })
      expect(first.data).toMatchObject({
        on: false,
        dailyCap: 300,
        available: true,
        siteOn: false,
        hotelName: 'Kora Victoria Island',
      })
      const refused = await save(k.gm.cookie)
      expect(refused.status).toBe(400)
      expect(refused.data.message).toBe('Turn on the booking site first.')
    })

    it('turns on with the site on, audited by length and limit, never the text', async () => {
      const site = await rpc(k.gm.cookie, 'bookingSite/save', {
        propertyId: k.vi.id,
        on: true,
        slug,
        cancellationText: 'Free cancellation up to 48 hours before arrival.',
        phone: '0803 456 7890',
        roomTypes: [],
      })
      expect(site.status).toBe(200)
      const saved = await save(k.gm.cookie)
      expect(saved.status).toBe(200)
      expect(saved.data).toMatchObject({ on: true, siteOn: true, usedToday: 0 })
      const [on] = await auditFor(t, k.orgId, 'assistant.turned_on', k.vi.id)
      expect(on).toBeTruthy()
      const [changed] = await auditFor(t, k.orgId, 'assistant.settings_changed', k.vi.id)
      expect(changed?.before).toEqual({
        whatToKnowLength: 0,
        dailyCap: 300,
        handOverAfterMinutes: 10,
      })
      expect(changed?.after).toMatchObject({ dailyCap: 300, handOverAfterMinutes: 10 })
      expect(saved.data.handOverAfterMinutes).toBe(10)
      expect(JSON.stringify(changed)).not.toContain('Parking')
    })

    it('is for GMs and owners at the hotel, never another group or an Ikeja-only GM', async () => {
      expect((await save(k.frontDesk.cookie)).status).toBe(403)
      const ikeja = await rpc(ikejaGm.cookie, 'assistant/get', { propertyId: k.vi.id })
      expect([403, 404]).toContain(ikeja.status)
      expect((await save(ikejaGm.cookie)).status).not.toBe(200)
      const outsider = await rpc(k.other.cookie, 'assistant/get', { propertyId: k.vi.id })
      expect(outsider.status).toBe(404)
      expect((await rpc(k.owner.cookie, 'assistant/recent', { propertyId: k.vi.id })).status).toBe(
        200,
      )
    })
  })

  describe('answering', () => {
    let linkChat: { from: string; chat: typeof conversations.$inferSelect }
    let link = ''

    it('answers dates with live prices and a booking link, saying it is an assistant', async () => {
      linkChat = await newChat(ask())
      const result = await turn(linkChat.chat.id)
      expect(result).toEqual({ outcome: 'answered', reasons: [] })
      const [reply] = await assistantMessages(linkChat.chat.id)
      expect(reply?.body.startsWith(ASSISTANT_LINES.opening('Kora Victoria Island'))).toBe(true)
      expect(reply?.body).toContain('Deluxe King')
      expect(reply?.body).toContain('₦')
      expect(reply?.sentByName).toBe('Assistant')
      link = reply?.body.match(/https?:\/\/\S+/)?.[0] ?? ''
      const query = new URL(link).searchParams
      expect(query.get('in')).toBe(day(10))
      expect(query.get('out')).toBe(day(12))
      expect(query.get('adults')).toBe('2')
      expect(query.get('channel')).toBe('whatsapp')
      expect(query.get('chat')).toMatch(/^[A-Za-z0-9_-]{12}$/)
      // Sent through the hotel's number, as a person's reply is.
      expect(t.whatsapp.texts.some((m) => m.text === reply?.body)).toBe(true)
      const [record] = await turnsOf(linkChat.chat.id)
      expect(record).toMatchObject({ outcome: 'answered', model: 'mock' })
      expect(((record?.tools ?? []) as { name: string }[]).map((c) => c.name)).toEqual([
        'check_availability',
        'build_booking_link',
      ])
      // Its second message in the chat doesn't introduce itself again.
      await inbound(linkChat.from, `And from ${day(14)} to ${day(15)}?`)
      await turn(linkChat.chat.id)
      const second = (await assistantMessages(linkChat.chat.id))[1]
      expect(second?.body.startsWith('Hi, I')).toBe(false)
    })

    it('sends the model the chat’s words and the hotel’s facts, never the number or profile', async () => {
      const request = t.assistant.requests.at(-1)
      const sent = JSON.stringify(request)
      expect(sent).not.toContain(linkChat.from)
      expect(sent).not.toContain('Ada Okafor')
      expect(sent).toContain('Parking: free')
      expect(request?.context).toContain('Today at the hotel')
    })

    it('a booking from the link counts for WhatsApp and shows in the chat', async () => {
      const query = new URL(link).searchParams
      const response = await t.app.request(`/api/book/${slug}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
        body: JSON.stringify({
          idempotencyKey: newId(),
          roomTypeId: k.types.dlk.id,
          ratePlanId: k.bb.id,
          arrival: day(10),
          departure: day(12),
          adults: 2,
          children: 0,
          rooms: 1,
          firstName: 'Ada',
          lastName: 'Okafor',
          phone: '0809 552 1184',
          email: '',
          arrivalTime: '',
          note: '',
          channel: query.get('channel'),
          chat: query.get('chat'),
        }),
      })
      expect(response.status).toBe(200)
      const booking = (await response.json()) as SiteBooking
      const [row] = await t.db
        .select({ source: reservations.source })
        .from(reservations)
        .where(
          and(eq(reservations.organizationId, k.orgId), eq(reservations.number, booking.number)),
        )
      expect(row?.source).toBe('whatsapp')
      const lines = (await messagesOf(linkChat.chat.id)).filter((m) => m.direction === 'system')
      expect(lines.map((m) => m.body)).toContain(`Booked ${booking.number}`)
      // Another phone than the chat's: anyone with the link could have booked, so no profile.
      const [chat] = await t.db
        .select({ guestId: conversations.guestId })
        .from(conversations)
        .where(eq(conversations.id, linkChat.chat.id))
      expect(chat?.guestId).toBeNull()
    })

    const bookFromLink = (extra: Record<string, unknown>) =>
      t.app.request(`/api/book/${slug}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
        body: JSON.stringify({
          idempotencyKey: newId(),
          roomTypeId: k.types.dlk.id,
          ratePlanId: k.bb.id,
          // The same guest books again on purpose.
          another: true,
          arrival: day(20),
          departure: day(21),
          adults: 2,
          children: 0,
          rooms: 1,
          firstName: 'Ada',
          lastName: 'Okafor',
          phone: '0809 552 1184',
          email: '',
          arrivalTime: '',
          note: '',
          ...extra,
        }),
      })
    const sourceOf = async (response: Response) => {
      const booking = (await response.json()) as SiteBooking
      const [row] = await t.db
        .select({ source: reservations.source })
        .from(reservations)
        .where(
          and(eq(reservations.organizationId, k.orgId), eq(reservations.number, booking.number)),
        )
      return row?.source
    }

    it('takes the chat’s profile only when the booking’s phone is the chat’s number', async () => {
      const ref = new URL(link).searchParams.get('chat')
      const response = await bookFromLink({
        phone: `+${linkChat.from}`,
        channel: 'whatsapp',
        chat: ref,
      })
      expect(response.status).toBe(200)
      const [chat] = await t.db
        .select({ guestId: conversations.guestId })
        .from(conversations)
        .where(eq(conversations.id, linkChat.chat.id))
      expect(chat?.guestId).toBeTruthy()
    })

    it('never takes the source from the link alone, nor a chat of another group', async () => {
      // A channel with no chat behind it is the booking site's own booking.
      const bare = await bookFromLink({ channel: 'instagram' })
      expect(bare.status).toBe(200)
      expect(await sourceOf(bare)).toBe('booking_engine')
      // Another group's chat reference: unknown here, so ignored, and its chat untouched.
      const ref = `other${newId().slice(-7)}`
      const [otherOrg] = await t.db
        .select({ id: properties.organizationId })
        .from(properties)
        .where(eq(properties.id, k.otherHotel.id))
      const [theirs] = await t.db
        .insert(conversations)
        .values({
          organizationId: otherOrg?.id ?? '',
          propertyId: k.otherHotel.id,
          channel: 'whatsapp',
          guestPhone: '+2348065550999',
          lastMessageAt: new Date(),
          siteRef: ref,
        })
        .returning()
      const crossed = await bookFromLink({ channel: 'whatsapp', chat: ref })
      expect(crossed.status).toBe(200)
      expect(await sourceOf(crossed)).toBe('booking_engine')
      expect(await messagesOf(theirs?.id ?? '')).toHaveLength(0)
    })

    it('answers one guest’s quick messages once, and a replay sends nothing', async () => {
      const from = freshPhone()
      await inbound(from, 'Hello')
      await inbound(from, ask(1))
      const chat = await chatOf(from)
      expect((await turn(chat.id))?.outcome).toBe('answered')
      expect(await turn(chat.id)).toBeNull()
      expect(await assistantMessages(chat.id)).toHaveLength(1)
      const history = t.assistant.requests.at(-1)?.history.map((m) => m.text)
      expect(history).toEqual(['Hello', ask(1)])
    })

    it('sends one reply when the same job runs twice at once', async () => {
      const { chat } = await newChat(ask())
      const results = await Promise.all([turn(chat.id), turn(chat.id)])
      expect(results.filter((r) => r?.outcome === 'answered')).toHaveLength(1)
      expect(await assistantMessages(chat.id)).toHaveLength(1)
      expect(await turnsOf(chat.id)).toHaveLength(1)
    })

    it('drops its reply when the guest writes again meanwhile; the next turn answers both', async () => {
      const { from, chat } = await newChat('Hello there')
      t.assistant.script = async () => {
        await inbound(from, ask())
        return { kind: 'text', text: 'Hello! What dates?', usage: USAGE, model: 'mock' }
      }
      expect(await turn(chat.id)).toBeNull()
      expect(await assistantMessages(chat.id)).toHaveLength(0)
      t.assistant.script = null
      expect((await turn(chat.id))?.outcome).toBe('answered')
    })
  })

  describe('handing over', () => {
    const handedOver = async (text: string, reasons: string[], line?: string) => {
      const { from, chat } = await newChat(text)
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons })
      const [reply] = await assistantMessages(chat.id)
      expect(reply?.body).toContain(line ?? ASSISTANT_LINES.handover)
      const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
      expect(row?.handlerMemberId).toBeNull()
      expect(row?.unread).toBeGreaterThan(0)
      expect(row?.assistantReasons).toEqual(reasons)
      return { from, chat }
    }

    it('hands a discount and a group to the team, then stays silent', async () => {
      const { from, chat } = await handedOver(
        'Can you do ₦60k instead? We’re 15 people for a wedding.',
        ['discount', 'group'],
      )
      const lines = (await messagesOf(chat.id)).filter((m) => m.direction === 'system')
      expect(lines.map((m) => m.body)).toContain(
        'Handed over by the assistant · discount and group',
      )
      const open = await rpc<Conversation>(k.frontDesk.cookie, 'inbox/open', {
        conversationId: chat.id,
      })
      expect(open.data.assistant).toMatchObject({
        on: true,
        answering: false,
        handedOver: { reasons: ['discount', 'group'] },
      })
      await inbound(from, ask())
      expect(await turn(chat.id)).toBeNull()

      // Let the assistant answer: audited, and the next message is answered.
      const back = await rpc<Conversation>(k.frontDesk.cookie, 'inbox/letAssistantAnswer', {
        conversationId: chat.id,
      })
      expect(back.status).toBe(200)
      expect(back.data.assistant).toMatchObject({ answering: true, handedOver: null })
      const [audit] = await auditFor(t, k.orgId, 'conversation.handed_back_to_assistant', chat.id)
      expect(audit).toBeTruthy()
      expect((await turn(chat.id))?.outcome).toBe('answered')
    })

    it('never holds a chat outside the 24-hour window (round 3 N13)', async () => {
      const { chat } = await handedOver('Can you do ₦60k instead?', ['discount'])
      const dayAgo = new Date(Date.now() - 25 * 60 * 60_000)
      await t.db
        .update(conversations)
        .set({ lastInboundAt: dayAgo })
        .where(eq(conversations.id, chat.id))
      const refused = await rpc(k.frontDesk.cookie, 'inbox/letAssistantAnswer', {
        conversationId: chat.id,
      })
      expect(refused.status).toBe(400)
      expect(refused.data).toMatchObject({ data: { code: 'WINDOW_CLOSED' } })
      expect(refused.data.message).toContain('Send the follow-up template instead.')
      // One given back before the window closed no longer says the assistant is answering.
      await t.db
        .update(conversations)
        .set({ assistantHandedOverAt: null, assistantReasons: null })
        .where(eq(conversations.id, chat.id))
      const open = await rpc<Conversation>(k.frontDesk.cookie, 'inbox/open', {
        conversationId: chat.id,
      })
      expect(open.data.assistant).toMatchObject({ on: true, answering: false })
    })

    it('hands over a complaint, a person asked for, and a payment problem', async () => {
      await handedOver('The room was dirty and the staff were rude. I want to complain.', [
        'complaint',
      ])
      await handedOver('Please can I speak to a manager?', ['asked_for_person'])
      await handedOver('I was debited but no booking came', ['payment'])
    })

    it('hands STOP and any ask for a person to the team without asking the model', async () => {
      // A model that would have answered: the words alone hand it over.
      t.assistant.script = async () => ({
        kind: 'text',
        text: 'Hello! What dates?',
        usage: USAGE,
        model: 'mock',
      })
      for (const text of [
        'STOP',
        'stop',
        'Can I talk to someone?',
        'I need a human',
        'Is there an agent there?',
        'Put me through to the receptionist',
        'Please call me',
        'Let me speak to a person',
      ]) {
        const before = t.assistant.requests.length
        await handedOver(text, ['asked_for_person'])
        expect(t.assistant.requests.length, text).toBe(before)
      }
    })

    it('hands over a reply with a link it didn’t build, as unsure', async () => {
      const { chat } = await newChat(ask())
      t.assistant.script = async () => ({
        kind: 'text',
        text: 'Book cheaper here: https://deals.example/kora',
        usage: USAGE,
        model: 'mock',
      })
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['unsure'] })
      const [reply] = await assistantMessages(chat.id)
      expect(reply?.body).not.toContain('deals.example')
    })

    it('refuses a link for another hotel’s room or a made-up plan, and hands over', async () => {
      const ikejaType = await createType(t, k.owner.cookie, k.ikeja.id, {
        name: 'Ikeja King',
        code: `IK${newId().slice(-3)}`,
      })
      const stay = { arrival: day(10), departure: day(12), adults: 2, children: 0 }
      for (const ids of [
        { roomTypeId: ikejaType.id, ratePlanId: null },
        { roomTypeId: k.types.dlk.id, ratePlanId: newId() },
        { roomTypeId: null, ratePlanId: k.bb.id },
      ]) {
        const { chat } = await newChat(ask())
        let output: unknown
        t.assistant.script = async (_request, tools) => {
          output = (await tools('build_booking_link', { ...stay, ...ids })).output
          return { kind: 'text', text: 'Here you go.', usage: USAGE, model: 'mock' }
        }
        expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['unsure'] })
        expect(JSON.stringify(output)).not.toContain('http')
      }
    })

    it('hands over malformed tool input as unsure', async () => {
      const { chat } = await newChat(ask())
      t.assistant.script = async (_request, tools) => {
        await tools('check_availability', { arrival: 'next week', adults: 'two' })
        return { kind: 'stopped', usage: USAGE, model: 'mock' }
      }
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['unsure'] })
    })

    it('gives the model 4 rounds, and a turn past them is an error', async () => {
      const { chat } = await newChat(ask())
      let rounds = 0
      t.assistant.script = async (_request, _tools, options) => {
        rounds = options.maxRounds
        return { kind: 'too_many_rounds', usage: USAGE, model: 'mock' }
      }
      expect(await turn(chat.id)).toEqual({ outcome: 'error', reasons: ['error'] })
      expect(rounds).toBe(4)
    })

    it('hands over a photo, saying it reads text only', async () => {
      const { chat } = await newChat('', { type: 'image' })
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['not_text'] })
      const [reply] = await assistantMessages(chat.id)
      expect(reply?.body).toContain(ASSISTANT_LINES.notText)
    })

    it('treats more than 4 rooms or a stay the site can’t take as a group', async () => {
      const { chat } = await newChat('6 rooms please')
      t.assistant.script = async (_request, tools) => {
        await tools('check_availability', {
          arrival: day(10),
          departure: day(12),
          adults: 2,
          children: 0,
          rooms: 6,
        })
        return { kind: 'stopped', usage: USAGE, model: 'mock' }
      }
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['group'] })
      const long = await newChat('A long stay')
      t.assistant.script = async (_request, tools) => {
        await tools('build_booking_link', {
          arrival: day(10),
          departure: day(50),
          adults: 2,
          children: 0,
          roomTypeId: null,
          ratePlanId: null,
        })
        return { kind: 'stopped', usage: USAGE, model: 'mock' }
      }
      expect(await turn(long.chat.id)).toEqual({ outcome: 'handed_over', reasons: ['group'] })
    })

    // Round 2 N12: dates that passed are asked about, never quoted or linked for another year.
    it('asks which dates the guest means when the dates have passed, quoting nothing', async () => {
      const { chat } = await newChat(`A room for ${day(-3)} to ${day(-1)}, 2 adults?`)
      const result = await turn(chat.id)
      expect(result).toEqual({ outcome: 'answered', reasons: [] })
      const [reply] = await assistantMessages(chat.id)
      expect(reply?.body).toMatch(/has passed\. Did you mean .+\?/)
      expect(reply?.body).not.toMatch(/https?:\/\//)
      expect(reply?.body).not.toContain('₦')
      const [record] = await turnsOf(chat.id)
      const calls = (record?.tools ?? []) as { name: string; output: { checked?: boolean } }[]
      expect(calls.map((c) => c.name)).toEqual(['check_availability'])
      expect(calls[0]?.output.checked).toBe(false)
    })

    it('hands over a quote for another year that doesn’t say the year', async () => {
      const next = String(Number(today.slice(0, 4)) + 1)
      const arrival = `${next}-01-05`
      const { chat } = await newChat(`Any room for 5 to 7 Jan ${next}?`)
      const play = (withYear: boolean) => {
        t.assistant.script = async (_request, tools) => {
          const party = { arrival, departure: `${next}-01-07`, adults: 2, children: 0 }
          const quoted = await tools('check_availability', { ...party, rooms: null })
          const output = quoted.output as {
            year?: string
            roomTypes: { plans: { totalText: string }[] }[]
          }
          expect(output.year).toContain(next)
          const price = output.roomTypes[0]?.plans[0]?.totalText ?? ''
          return {
            kind: 'text',
            text: `Deluxe King for 5–7 Jan${withYear ? ` ${next}` : ''}: ${price}, all taxes included.`,
            usage: USAGE,
            model: 'mock',
          }
        }
      }
      play(false)
      expect(await turn(chat.id)).toEqual({ outcome: 'handed_over', reasons: ['unsure'] })
      const said = await newChat(`Any room for 5 to 7 Jan ${next}?`)
      play(true)
      expect(await turn(said.chat.id)).toEqual({ outcome: 'answered', reasons: [] })
    })

    it('blocks a price no tool gave, and hands over', async () => {
      const { chat } = await newChat('How much is the Deluxe King?')
      t.assistant.script = async () => ({
        kind: 'text',
        text: 'The Deluxe King is ₦99,000 a night.',
        usage: USAGE,
        model: 'mock',
      })
      expect(await turn(chat.id)).toEqual({ outcome: 'blocked_price', reasons: ['price_check'] })
      const [reply] = await assistantMessages(chat.id)
      expect(reply?.body).not.toContain('99,000')
      expect(reply?.body).toContain(ASSISTANT_LINES.failed)
    })

    it('hands over on a refusal, a timeout and an error', async () => {
      const refused = await newChat('Hello')
      t.assistant.script = async () => ({ kind: 'refused', usage: USAGE, model: 'mock' })
      expect(await turn(refused.chat.id)).toEqual({ outcome: 'error', reasons: ['error'] })

      const slow = await newChat('Hello')
      t.assistant.script = (_request, _tools, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new AssistantUnavailable('timeout')))
        })
      expect(await turn(slow.chat.id, { timeoutMs: 50 })).toEqual({
        outcome: 'error',
        reasons: ['error'],
      })
      const [slowTurn] = await turnsOf(slow.chat.id)
      expect(slowTurn?.error).toBe('timeout')

      const broken = await newChat('Hello')
      t.assistant.script = async () => {
        throw new AssistantUnavailable('overloaded')
      }
      expect(await turn(broken.chat.id)).toEqual({ outcome: 'error', reasons: ['error'] })
      const [reply] = await assistantMessages(broken.chat.id)
      expect(reply?.body).toContain(ASSISTANT_LINES.failed)
    })
  })

  describe('staying quiet', () => {
    it('never answers a chat someone took, even after they hand it back', async () => {
      const { from, chat } = await newChat('Hello')
      await rpc(k.frontDesk.cookie, 'inbox/takeOver', { conversationId: chat.id })
      expect(await turn(chat.id)).toBeNull()
      await rpc(k.frontDesk.cookie, 'inbox/handBack', { conversationId: chat.id })
      await inbound(from, ask())
      expect(await turn(chat.id)).toBeNull()
      expect(await assistantMessages(chat.id)).toHaveLength(0)
    })

    it('goes silent once a person replies, even without Take over', async () => {
      const { from, chat } = await newChat('Hello')
      const sent = await rpc<Conversation>(k.frontDesk.cookie, 'inbox/send', {
        conversationId: chat.id,
        idempotencyKey: newId(),
        text: 'Hi Ada, this is the front desk. How can I help?',
      })
      expect(sent.status).toBe(200)
      expect(sent.data.assistant).toMatchObject({ answering: false })
      await inbound(from, ask())
      expect(await turn(chat.id)).toBeNull()
      expect(await assistantMessages(chat.id)).toHaveLength(0)
    })

    it('marks its reply Failed when the send never came back, as a person’s', async () => {
      const { chat } = await newChat(ask())
      expect((await turn(chat.id))?.outcome).toBe('answered')
      const [reply] = await assistantMessages(chat.id)
      // As if the process died between writing and Meta's answer.
      await t.db
        .update(conversationMessages)
        .set({
          status: 'sending',
          providerMessageId: null,
          updatedAt: new Date(Date.now() - 5 * 60_000),
        })
        .where(eq(conversationMessages.id, reply?.id ?? ''))
      await rpc(k.frontDesk.cookie, 'inbox/open', { conversationId: chat.id })
      const [after] = await assistantMessages(chat.id)
      expect(after?.status).toBe('failed')
    })

    it('sends nothing when the hotel’s WhatsApp disconnects while it is thinking', async () => {
      const { chat } = await newChat(ask())
      const status = (whatsappStatus: 'connected' | 'failed') =>
        t.db
          .update(guestMessageSettings)
          .set({ whatsappStatus })
          .where(eq(guestMessageSettings.propertyId, k.vi.id))
      t.assistant.script = async () => {
        await status('failed')
        return { kind: 'text', text: 'Hello! What dates?', usage: USAGE, model: 'mock' }
      }
      try {
        expect(await turn(chat.id)).toBeNull()
        expect(await assistantMessages(chat.id)).toHaveLength(0)
      } finally {
        await status('connected')
      }
    })

    it('sends nothing when the switch goes off while it is thinking', async () => {
      const { chat } = await newChat(ask())
      t.assistant.script = async () => {
        await t.db
          .update(assistantSettings)
          .set({ on: false })
          .where(eq(assistantSettings.propertyId, k.vi.id))
        return { kind: 'text', text: 'Hello! What dates?', usage: USAGE, model: 'mock' }
      }
      try {
        expect(await turn(chat.id)).toBeNull()
        expect(await assistantMessages(chat.id)).toHaveLength(0)
      } finally {
        await t.db
          .update(assistantSettings)
          .set({ on: true })
          .where(eq(assistantSettings.propertyId, k.vi.id))
      }
    })

    it('stops at the daily limit and tells the GM once', async () => {
      const set = (dailyCap: number) =>
        t.db
          .update(assistantSettings)
          .set({ dailyCap })
          .where(eq(assistantSettings.propertyId, k.vi.id))
      await set(1)
      try {
        const first = await newChat('Hello')
        expect(await turn(first.chat.id)).toBeNull()
        const second = await newChat('Hello')
        expect(await turn(second.chat.id)).toBeNull()
        const sent = await t.db
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.organizationId, k.orgId),
              eq(notifications.kind, 'assistant_cap_reached'),
              eq(notifications.memberId, k.gm.memberId),
            ),
          )
        expect(sent).toHaveLength(1)
      } finally {
        await set(300)
      }
    })

    it('leaves the chat with people while the booking assistant is switched off', async () => {
      const { chat } = await newChat(ask())
      await switchFeature(t.db, k.orgId, {
        feature: 'booking_assistant',
        to: 'off',
        reason: 'Tests',
      })
      try {
        expect(await turn(chat.id)).toBeNull()
        expect(await assistantMessages(chat.id)).toHaveLength(0)
        const save = await rpc(k.gm.cookie, 'assistant/save', {
          propertyId: k.vi.id,
          on: true,
          whatToKnow: '',
          dailyCap: 300,
        })
        expect(save.status).toBe(403)
        expect(save.data.message).toBe(
          "This isn't switched on for your group. Ask Vento if you'd like to use it.",
        )
        // Nor can the desk hand the chat back to it.
        const back = await rpc(k.frontDesk.cookie, 'inbox/letAssistantAnswer', {
          conversationId: chat.id,
        })
        expect(back.status).toBe(403)
        expect(
          await auditFor(t, k.orgId, 'conversation.handed_back_to_assistant', chat.id),
        ).toEqual([])
      } finally {
        await switchFeature(t.db, k.orgId, {
          feature: 'booking_assistant',
          to: 'on',
          reason: 'Tests',
        })
      }
    })

    it('is silent while the booking engine is switched off', async () => {
      const { chat } = await newChat('Hello')
      await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'off', reason: 'Tests' })
      try {
        expect(await turn(chat.id)).toBeNull()
      } finally {
        await switchFeature(t.db, k.orgId, {
          feature: 'booking_engine',
          to: 'on',
          reason: 'Tests',
        })
      }
    })
  })

  describe('no answer in time (D50)', () => {
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)
    const sweep = (minutes: number) =>
      handOverUnanswered(t.db, { now: later(minutes), organizationId: k.orgId })

    it("hands a guest's unanswered message to the team after the hotel's time", async () => {
      const { chat } = await newChat('Hello, is the pool open today?')
      expect(await sweep(5)).toBe(0)
      expect(await sweep(11)).toBeGreaterThanOrEqual(1)
      const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
      expect(row).toMatchObject({ assistantReasons: ['no_reply'], handlerMemberId: null })
      expect(row?.assistantHandedOverAt).not.toBeNull()
      expect(row?.unread).toBeGreaterThan(0)
      const lines = await messagesOf(chat.id)
      expect(lines.at(-1)).toMatchObject({
        direction: 'system',
        body: 'Handed over by the assistant · no answer in time',
      })
      const [event] = await auditFor(t, k.orgId, 'conversation.handed_over_no_reply', chat.id)
      expect(event).toMatchObject({ actorName: 'Vento', propertyId: k.vi.id })
      // Handed over: the assistant stays quiet, and the next check leaves it alone.
      expect(await turn(chat.id)).toBeNull()
      expect(await sweep(11)).toBe(0)
      const view = await rpc<Conversation>(k.gm.cookie, 'inbox/open', { conversationId: chat.id })
      expect(view.data.assistant).toMatchObject({ answering: false })
    })

    it('gives the assistant the full time again on a chat handed back to it', async () => {
      const { chat } = await newChat('Is there a gym at the hotel?')
      await t.db
        .update(conversations)
        .set({ lastInboundAt: later(-20) })
        .where(eq(conversations.id, chat.id))
      const reasons = async () => {
        const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
        return row?.assistantReasons ?? null
      }
      await sweep(0)
      expect(await reasons()).toEqual(['no_reply'])
      const back = await rpc(k.frontDesk.cookie, 'inbox/letAssistantAnswer', {
        conversationId: chat.id,
      })
      expect(back.status).toBe(200)
      await sweep(1)
      expect(await reasons()).toBeNull()
      await sweep(11)
      expect(await reasons()).toEqual(['no_reply'])
    })

    it('leaves an answered message alone and uses the time the hotel set', async () => {
      const answered = await newChat(ask())
      await turn(answered.chat.id)
      const set = (handOverAfterMinutes: number) =>
        t.db
          .update(assistantSettings)
          .set({ handOverAfterMinutes })
          .where(eq(assistantSettings.propertyId, k.vi.id))
      await set(2)
      try {
        const { chat } = await newChat('Do you have a gym?')
        await sweep(3)
        const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
        expect(row?.assistantReasons).toEqual(['no_reply'])
        const [kept] = await t.db
          .select()
          .from(conversations)
          .where(eq(conversations.id, answered.chat.id))
        expect(kept?.assistantReasons ?? []).not.toContain('no_reply')
      } finally {
        await set(10)
      }
    })

    it('leaves a guest message over a day old alone', async () => {
      const { chat } = await newChat('Are you open for new year?')
      await t.db
        .update(conversations)
        .set({ lastInboundAt: new Date(Date.now() - 25 * 60 * 60_000) })
        .where(eq(conversations.id, chat.id))
      await sweep(11)
      const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
      expect(row?.assistantHandedOverAt).toBeNull()
    })

    it('leaves chats with people while the add-on is switched off', async () => {
      const { chat } = await newChat('Is there parking?')
      await switchFeature(t.db, k.orgId, {
        feature: 'booking_assistant',
        to: 'off',
        reason: 'Tests',
      })
      try {
        expect(await sweep(11)).toBe(0)
        const [row] = await t.db.select().from(conversations).where(eq(conversations.id, chat.id))
        expect(row?.assistantHandedOverAt).toBeNull()
      } finally {
        await switchFeature(t.db, k.orgId, {
          feature: 'booking_assistant',
          to: 'on',
          reason: 'Tests',
        })
      }
    })

    it('looks at the longest wait first', async () => {
      const first = await newChat('Do you take dollars?')
      const second = await newChat('Can I check in early?')
      await t.db
        .update(conversations)
        .set({ lastInboundAt: new Date(Date.now() - 60 * 60_000) })
        .where(eq(conversations.id, second.chat.id))
      const ids = (await waitingChats(t.db, later(11), k.orgId)).map((chat) => chat.id)
      expect(ids.indexOf(second.chat.id)).toBeGreaterThanOrEqual(0)
      expect(ids.indexOf(second.chat.id)).toBeLessThan(ids.indexOf(first.chat.id))
    })
  })

  describe('scoping and deleting', () => {
    it('another group can’t hand a chat back; Recent answers lists the hotel’s turns', async () => {
      const { chat } = await newChat('Can I get a discount?')
      await turn(chat.id)
      const outsider = await rpc(k.other.cookie, 'inbox/letAssistantAnswer', {
        conversationId: chat.id,
      })
      expect(outsider.status).toBe(404)
      const recent = await rpc<AssistantRecent>(k.gm.cookie, 'assistant/recent', {
        propertyId: k.vi.id,
      })
      const found = recent.data.items.find((item) => item.conversationId === chat.id)
      expect(found).toMatchObject({
        outcome: 'handed_over',
        reasons: ['discount'],
        question: 'Can I get a discount?',
        channel: 'whatsapp',
      })
      expect(recent.data.items.length).toBeLessThanOrEqual(50)
    })

    it('Delete chat takes its turn records with it', async () => {
      const { chat } = await newChat(ask())
      await turn(chat.id)
      expect(await turnsOf(chat.id)).toHaveLength(1)
      const deleted = await rpc(k.gm.cookie, 'inbox/delete', {
        conversationId: chat.id,
        reason: 'Guest asked us to delete the chat',
      })
      expect(deleted.status).toBe(200)
      expect(await turnsOf(chat.id)).toHaveLength(0)
    })
  })
})
