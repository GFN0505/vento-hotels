// Book from a chat against the test database (spec: docs/specs/stage-6-book-from-chat.md, "Tests"):
// the details list (Vento's text, the hotel's own, the safety line kept, one send per key, the
// 24-hour window), a booking from the chat sent back with a deposit, full or no link, the transfer
// account, the earlier link stopped, Paystack confirming the link with a line in the chat, the
// window closed, permissions, another chat's booking, another group and an Ikeja-only member, and no
// message asking for card or ID numbers.
import { createHmac } from 'node:crypto'
import {
  addDays,
  CHAT_SAFETY_LINE,
  type Conversation,
  DEFAULT_DETAILS_LIST,
  dec,
  newId,
  type QuickReplies,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { conversations } from '../db/schema/inbox.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { checkRequest } from '../paystack/checks.ts'
import { connect, depsOf, paid } from '../paystack/testing.ts'
import { cancel } from '../reservations/change/testing.ts'
import { book, DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const VI_NUMBER = `1066${Date.now().toString().slice(-11)}`
const HOUR = 60 * 60 * 1000
// A message that asks for a card, ID, BVN or NIN number (the safety line itself says not to).
const ASKS_FOR_SECRETS = /\b(send|share|provide|enter)\b[^.\n]*\b(card|id|bvn|nin|passport)\b/i

describe.skipIf(!url)('book from a chat', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  let phoneSeq = 100
  const freshPhone = () => `234803666${String(phoneSeq++).padStart(4, '0')}`

  type Answer<T> = { status: number; data: T & { message?: string; data?: { code?: string } } }
  const call = <T>(cookie: string, path: string, input: unknown) =>
    t.rpc<T>(cookie, `inbox/${path}`, input) as Promise<Answer<T>>

  async function inbound(from: string, text: string) {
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
                contacts: [{ profile: { name: 'Ada Okafor' }, wa_id: from }],
                messages: [
                  {
                    from,
                    id: `wamid.${newId()}`,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: text },
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    const signature = createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')
    await t.app.request('/webhooks/messages/whatsapp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${signature}` },
      body,
    })
  }
  const newChat = async () => {
    const from = freshPhone()
    await inbound(from, 'I want to book but I don’t do links')
    const [row] = await t.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.propertyId, k.vi.id), eq(conversations.guestPhone, `+${from}`)))
    if (!row) throw new Error('no conversation')
    return row
  }
  let nightOffset = 30
  const bookFrom = async (chat: { id: string; guestPhone: string | null }, nights = 2) => {
    const arrival = addDays(DAY, nightOffset)
    nightOffset += nights + 1
    const booked = await book(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      [
        {
          roomTypeId: k.types.dlk.id,
          ratePlanId: k.bar.id,
          arrival,
          departure: addDays(arrival, nights),
        },
      ],
      {
        source: 'whatsapp',
        conversationId: chat.id,
        // As the sheet sends it: the chat's number comes from the server (D45).
        guest: {
          kind: 'chat',
          fields: { firstName: 'Ada', lastName: 'Okafor', nationality: 'NG' },
        } as never,
      },
    )
    if (booked.status !== 200) throw new Error(`book failed: ${JSON.stringify(booked.data)}`)
    return booked.data
  }
  const sendBooking = (
    cookie: string,
    conversationId: string,
    reservationId: string,
    ask: 'deposit' | 'full' | 'none',
    key = newId(),
  ) =>
    call<Conversation>(cookie, 'sendBooking', {
      conversationId,
      reservationId,
      ask,
      idempotencyKey: key,
    })
  const lastText = () => t.whatsapp.texts.at(-1)?.text ?? ''
  const linksOf = (conversationId: string) =>
    t.db
      .select()
      .from(paymentRequests)
      .where(eq(paymentRequests.conversationId, conversationId))
      .orderBy(desc(paymentRequests.createdAt))

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const feature of ['booking_engine', 'guests_sales']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const [other] = await t.db
      .select({ organizationId: properties.organizationId })
      .from(properties)
      .where(eq(properties.id, k.otherHotel.id))
    await switchFeature(t.db, other?.organizationId ?? '', {
      feature: 'booking_engine',
      to: 'on',
      reason: 'Tests',
    })
    ikejaGm = await person(t, k.orgId, 'Musa Ikeja', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    const saved = await t.rpc<{ message?: string }>(k.gm.cookie, 'guestMessages/saveChannels', {
      propertyId: k.vi.id,
      whatsappPhoneNumberId: VI_NUMBER,
      whatsappBusinessAccountId: '102290129340398',
      whatsappToken: 'EAAG-kora-vi-chat-booking-token',
      reviewLink: '',
    })
    if (saved.status !== 200) throw new Error(`channels failed: ${saved.data.message}`)
    const connected = await connect(t, k)
    if (connected.status !== 200) throw new Error(`paystack failed: ${connected.data.message}`)
  }, 180_000)

  describe('the details list', () => {
    it('is Vento’s text until the hotel edits it, asks for no card or ID number, and keeps the safety line', async () => {
      const replies = await call<QuickReplies>(k.frontDesk.cookie, 'quickReplies', {
        propertyId: k.vi.id,
      })
      expect(replies.data.detailsList).toEqual({ text: DEFAULT_DETAILS_LIST, custom: false })
      for (const asked of [
        'full name',
        'Arrival and departure dates',
        'adults and children',
        'room type',
        'email (optional)',
      ]) {
        expect(DEFAULT_DETAILS_LIST.toLowerCase()).toContain(asked.toLowerCase())
      }
      expect(DEFAULT_DETAILS_LIST).toContain(CHAT_SAFETY_LINE)
      expect(DEFAULT_DETAILS_LIST.replace(CHAT_SAFETY_LINE, '')).not.toMatch(ASKS_FOR_SECRETS)
      // The details list isn't one of the 30 quick replies.
      expect(replies.data.items.some((r) => r.text === DEFAULT_DETAILS_LIST)).toBe(false)
    })

    it('sends in one click, filled, once per key, and only inside the 24 hours', async () => {
      const chat = await newChat()
      const key = newId()
      const before = t.whatsapp.texts.length
      const sent = await call<Conversation>(k.frontDesk.cookie, 'sendDetailsList', {
        conversationId: chat.id,
        idempotencyKey: key,
      })
      expect(sent.status).toBe(200)
      expect(sent.data.messages.at(-1)).toMatchObject({ direction: 'out', status: 'sent' })
      expect(lastText()).toContain('Thank you, Ada. To book you at Kora Victoria Island')
      expect(lastText()).toContain(CHAT_SAFETY_LINE)
      expect(lastText()).not.toContain('{')
      const again = await call<Conversation>(k.frontDesk.cookie, 'sendDetailsList', {
        conversationId: chat.id,
        idempotencyKey: key,
      })
      expect(again.status).toBe(200)
      expect(t.whatsapp.texts.length).toBe(before + 1)
      await t.db
        .update(conversations)
        .set({ lastInboundAt: new Date(Date.now() - 25 * HOUR) })
        .where(eq(conversations.id, chat.id))
      const late = await call<Conversation>(k.frontDesk.cookie, 'sendDetailsList', {
        conversationId: chat.id,
        idempotencyKey: newId(),
      })
      expect(late.status).toBe(400)
      expect(late.data.data?.code).toBe('WINDOW_CLOSED')
    })

    it('is changed only with Set up guest messages, keeps the safety line, audits, and resets', async () => {
      const text = `Hello {guest_first_name}! For {hotel_name}, send your name, dates and guests.\n\n${CHAT_SAFETY_LINE}`
      const refused = await call(k.frontDesk.cookie, 'saveDetailsList', {
        propertyId: k.vi.id,
        text,
      })
      expect(refused.status).toBe(403)
      const unsafe = await call(k.gm.cookie, 'saveDetailsList', {
        propertyId: k.vi.id,
        text: 'Send your name and dates.',
      })
      expect(unsafe.status).toBe(400)
      const saved = await call<QuickReplies>(k.gm.cookie, 'saveDetailsList', {
        propertyId: k.vi.id,
        text,
      })
      expect(saved.data.detailsList).toEqual({ text, custom: true })
      const [audit] = await auditFor(t, k.orgId, 'quick_reply.changed', k.vi.id)
      expect(audit).toMatchObject({ entityType: 'details_list' })
      const chat = await newChat()
      await call(k.frontDesk.cookie, 'sendDetailsList', {
        conversationId: chat.id,
        idempotencyKey: newId(),
      })
      expect(lastText()).toContain('Hello Ada! For Kora Victoria Island')
      const reset = await call<QuickReplies>(k.gm.cookie, 'saveDetailsList', {
        propertyId: k.vi.id,
      })
      expect(reset.data.detailsList).toEqual({ text: DEFAULT_DETAILS_LIST, custom: false })
      // An Ikeja-only GM can't change Victoria Island's.
      const ikeja = await call(ikejaGm.cookie, 'saveDetailsList', { propertyId: k.vi.id, text })
      expect(ikeja.status).toBe(404)
    })
  })

  describe('a booking sent back into the chat', () => {
    it('sends the confirmation, a deposit link and the transfer account, audited', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      const [reservation] = await t.db
        .select()
        .from(reservations)
        .where(eq(reservations.id, booked.id))
      expect(reservation?.source).toBe('whatsapp')
      const sent = await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'deposit')
      expect(sent.status).toBe(200)
      const [link] = await linksOf(chat.id)
      expect(link).toMatchObject({
        kind: 'checkout',
        status: 'waiting',
        shiftId: null,
        memberId: null,
        reservationId: booked.id,
      })
      // Two nights: the first night is the deposit, below the total.
      expect(dec(link?.applied ?? '0').lessThan(reservation?.quotedTotal ?? '0')).toBe(true)
      const text = lastText()
      expect(text).toContain(`Your booking at Kora Victoria Island is confirmed, Ada.`)
      expect(text).toContain(booked.number)
      expect(text).toContain('Deluxe King')
      expect(text).toContain('2 nights · 1 adult')
      expect(text).toContain('(taxes included)')
      expect(text).toContain(`https://checkout.paystack.test/${link?.reference}`)
      expect(text).toContain('deposit here')
      expect(text).toContain(`Zenith Bank 0123454471 (Kora Hospitality Ltd)`)
      expect(text).toContain(`Use ${booked.number} as the reference.`)
      expect(text).toContain(CHAT_SAFETY_LINE)
      expect(text.replace(CHAT_SAFETY_LINE, '')).not.toMatch(ASKS_FOR_SECRETS)
      expect(sent.data.messages.at(-1)).toMatchObject({ direction: 'out', status: 'sent' })
      const [audit] = await auditFor(t, k.orgId, 'conversation.booking_sent', chat.id)
      expect(audit?.after).toMatchObject({
        reservationNumber: booked.number,
        ask: 'deposit',
        paymentRequestId: link?.id,
        transfer: true,
      })
      const [created] = await auditFor(t, k.orgId, 'payment_request.created', link?.id)
      expect(created?.after).toMatchObject({ channel: 'Guest inbox', kind: 'checkout' })
    })

    it('sends the full amount, stopping the earlier link, and Paystack confirms it with a line in the chat', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'deposit')
      await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'full')
      const [full, deposit] = await linksOf(chat.id)
      expect(deposit?.status).toBe('stopped')
      const [reservation] = await t.db
        .select()
        .from(reservations)
        .where(eq(reservations.id, booked.id))
      expect(full).toMatchObject({ status: 'waiting', applied: reservation?.quotedTotal })
      expect(lastText()).toContain('total here')
      if (!full) throw new Error('no link')
      t.paystack.transactions.set(
        full.reference,
        paid({ id: full.id, kind: 'card' }, k.orgId, full.gross),
      )
      expect(await checkRequest(depsOf(t), full.id)).toBe('recorded')
      const view = await call<Conversation>(k.frontDesk.cookie, 'open', { conversationId: chat.id })
      expect(view.data.messages.at(-1)).toMatchObject({
        direction: 'system',
        text: expect.stringMatching(/^Paid ₦[\d,.]+ · confirmed by Paystack$/),
      })
    })

    it('sends the confirmation only, still with the transfer account', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      const sent = await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'none')
      expect(sent.status).toBe(200)
      expect(await linksOf(chat.id)).toHaveLength(0)
      expect(lastText()).not.toContain('paystack')
      expect(lastText()).toContain(`To pay by transfer: Zenith Bank 0123454471`)
    })

    it('sends once per key', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      const key = newId()
      const before = t.whatsapp.texts.length
      await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'none', key)
      await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'none', key)
      expect(t.whatsapp.texts.length).toBe(before + 1)
    })

    it('posts nothing and makes no link once the 24 hours are over', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      await t.db
        .update(conversations)
        .set({ lastInboundAt: new Date(Date.now() - 25 * HOUR) })
        .where(eq(conversations.id, chat.id))
      const before = t.whatsapp.texts.length
      const late = await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'deposit')
      expect(late.status).toBe(400)
      expect(late.data.data?.code).toBe('WINDOW_CLOSED')
      expect(await linksOf(chat.id)).toHaveLength(0)
      expect(t.whatsapp.texts.length).toBe(before)
    })

    it('refuses a booking made from another chat, and a cancelled one', async () => {
      const chat = await newChat()
      const elsewhere = await newChat()
      const booked = await bookFrom(elsewhere)
      const wrong = await sendBooking(k.frontDesk.cookie, chat.id, booked.id, 'none')
      expect(wrong.status).toBe(404)
      const cancelled = await cancel(t, k.frontDesk.cookie, booked.id)
      expect(cancelled.status).toBe(200)
      const ended = await sendBooking(k.frontDesk.cookie, elsewhere.id, booked.id, 'none')
      expect(ended.status).toBe(400)
      expect(ended.data.data?.code).toBe('BOOKING_ENDED')
    })

    it('needs Answer guest chats, and stays inside the group and the member’s hotels', async () => {
      const chat = await newChat()
      const booked = await bookFrom(chat)
      const finance = await sendBooking(k.finance.cookie, chat.id, booked.id, 'none')
      expect(finance.status).toBe(403)
      const ikeja = await sendBooking(ikejaGm.cookie, chat.id, booked.id, 'none')
      expect(ikeja.status).toBe(404)
      const other = await sendBooking(k.other.cookie, chat.id, booked.id, 'none')
      expect(other.status).toBe(404)
      const details = await call(ikejaGm.cookie, 'sendDetailsList', {
        conversationId: chat.id,
        idempotencyKey: newId(),
      })
      expect(details.status).toBe(404)
    })
  })
})
