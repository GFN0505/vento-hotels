// Guest inbox against the test database (spec: docs/specs/stage-4-whatsapp-inbox.md, "Tests"):
// Meta's signed webhook bringing messages in (new, replay, unknown number, a photo, STOP), the
// profile link on a unique match only, replies inside the 24-hour window and the follow-up template
// outside it, one send per key, statuses, Try again, unread, take over / hand back / assign with
// audit and the confirm rule, assignees at the hotel only, quick replies, a booking from the chat,
// Delete chat, retention, the switch off, another group and an Ikeja-only member.
import { createHmac } from 'node:crypto'
import {
  type Assignee,
  addDays,
  type Conversation,
  type InboxList,
  maskPhone,
  newId,
  type QuickReplies,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversationMessages, conversations, deletedChatMessages } from '../db/schema/inbox.ts'
import { guests, reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { book, DAY, type KoraBooking, koraBooking } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { deleteOldConversations } from './delete.ts'

const url = process.env.TEST_DATABASE_URL
// Unique per run: other suites in the same database connect their own hotels to a number.
const VI_NUMBER = `1065${Date.now().toString().slice(-11)}`
const HOUR = 60 * 60 * 1000

describe.skipIf(!url)('guest inbox', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraBooking
  let ikejaGm: Person
  let phoneSeq = 100
  const freshPhone = () => `234803555${String(phoneSeq++).padStart(4, '0')}`

  type Answer<T> = {
    status: number
    data: T & { message?: string; data?: Record<string, unknown> }
  }
  const call = <T>(cookie: string, path: string, input: unknown) =>
    t.rpc<T>(cookie, `inbox/${path}`, input) as Promise<Answer<T>>
  const list = (cookie: string, input: Record<string, unknown> = { propertyId: k.vi.id }) =>
    call<InboxList>(cookie, 'list', input)
  const open = (cookie: string, conversationId: string) =>
    call<Conversation>(cookie, 'open', { conversationId })
  const send = (cookie: string, conversationId: string, text: string, key = newId()) =>
    call<Conversation>(cookie, 'send', { conversationId, idempotencyKey: key, text })

  // Meta's webhook payload (Cloud API docs, "messages" field), signed with the app secret.
  async function meta(value: Record<string, unknown>, secret = 'test-meta-app-secret') {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '102290129340398', changes: [{ field: 'messages', value }] }],
    })
    return t.app.request('/webhooks/messages/whatsapp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
      },
      body,
    })
  }
  const inbound = (
    from: string,
    text: string,
    extra: { id?: string; type?: string; name?: string; numberId?: string; at?: Date } = {},
  ) =>
    meta({
      messaging_product: 'whatsapp',
      metadata: {
        display_phone_number: '15550783881',
        phone_number_id: extra.numberId ?? VI_NUMBER,
      },
      contacts: [{ profile: { name: extra.name ?? 'Ada Okafor' }, wa_id: from }],
      messages: [
        {
          from,
          id: extra.id ?? `wamid.${newId()}`,
          timestamp: String(Math.floor((extra.at?.getTime() ?? Date.now()) / 1000)),
          type: extra.type ?? 'text',
          ...(extra.type && extra.type !== 'text'
            ? { image: { id: '1' } }
            : { text: { body: text } }),
        },
      ],
    })
  const chatOf = async (from: string) => {
    const [row] = await t.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.propertyId, k.vi.id), eq(conversations.guestPhone, `+${from}`)))
    if (!row) throw new Error('no conversation')
    return row
  }
  const messagesOf = (conversationId: string) =>
    t.db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
  const newChat = async (name = 'Ada Okafor') => {
    const from = freshPhone()
    await inbound(from, 'Hi, do you have a room for 20–22 Dec?', { name })
    return chatOf(from)
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    for (const feature of ['booking_engine', 'guests_sales']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    // Another group with the inbox on too: its answers are "not found", never "switched off".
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
    // Victoria Island on its own number (the memory provider), Ikeja on Demo WhatsApp.
    const saved = await t.rpc<{ message?: string }>(k.gm.cookie, 'guestMessages/saveChannels', {
      propertyId: k.vi.id,
      whatsappPhoneNumberId: VI_NUMBER,
      whatsappBusinessAccountId: '102290129340398',
      whatsappToken: 'EAAG-kora-vi-inbox-token',
      reviewLink: '',
    })
    if (saved.status !== 200) throw new Error(`channels failed: ${saved.data.message}`)
    const demo = await t.rpc<{ message?: string }>(
      ikejaGm.cookie,
      'guestMessages/useDemoWhatsApp',
      {
        propertyId: k.ikeja.id,
      },
    )
    if (demo.status !== 200) throw new Error(`demo failed: ${demo.data.message}`)
  }, 120_000)

  describe('messages in', () => {
    it('stores a guest message once in a conversation for their number, unread', async () => {
      const from = freshPhone()
      const id = `wamid.${newId()}`
      expect((await inbound(from, 'Hi, do you have a room for 20–22 Dec?', { id })).status).toBe(
        200,
      )
      expect((await inbound(from, 'Hi, do you have a room for 20–22 Dec?', { id })).status).toBe(
        200,
      )
      const chat = await chatOf(from)
      expect(chat).toMatchObject({ unread: 1, whatsappName: 'Ada Okafor', guestId: null })
      expect(await messagesOf(chat.id)).toHaveLength(1)
      // The last 7 digits find it; fewer don't (privacy gaps).
      const page = await list(k.frontDesk.cookie, { propertyId: k.vi.id, search: from.slice(-7) })
      expect(page.data.items[0]).toMatchObject({
        guestName: 'Ada Okafor',
        unread: 1,
        handler: null,
        hotelName: 'Kora Victoria Island',
        lastPreview: 'Hi, do you have a room for 20–22 Dec?',
      })
    })

    it('ignores a bad signature and a number no hotel has', async () => {
      expect((await meta({}, 'wrong')).status).toBe(401)
      const stranger = freshPhone()
      expect((await inbound(stranger, 'Hello', { numberId: '999000999000' })).status).toBe(200)
      const stray = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.guestPhone, `+${stranger}`))
      expect(stray).toHaveLength(0)
    })

    it('routes nothing to an unconfirmed number, and an unconfirmed claim blocks nobody', async () => {
      const number = `1066${Date.now().toString().slice(-11)}`
      t.whatsapp.refuseToken = 'EAAG-squatter'
      try {
        const squat = await t.rpc<{ channels: { whatsapp: { status: string } } }>(
          k.owner.cookie,
          'guestMessages/saveChannels',
          {
            propertyId: k.ph.id,
            whatsappPhoneNumberId: number,
            whatsappBusinessAccountId: '102290129340399',
            whatsappToken: 'EAAG-squatter',
            reviewLink: '',
          },
        )
        expect(squat.data.channels.whatsapp.status).toBe('failed')
      } finally {
        t.whatsapp.refuseToken = null
      }
      const from = freshPhone()
      await inbound(from, 'Hello', { numberId: number })
      const dropped = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.guestPhone, `+${from}`))
      expect(dropped).toHaveLength(0)
      const [other] = await t.db
        .select({ organizationId: properties.organizationId })
        .from(properties)
        .where(eq(properties.id, k.otherHotel.id))
      await switchFeature(t.db, other?.organizationId ?? '', {
        feature: 'guests_sales',
        to: 'on',
        reason: 'Tests',
      })
      const owner = await t.rpc<{ channels: { whatsapp: { status: string } } }>(
        k.other.cookie,
        'guestMessages/saveChannels',
        {
          propertyId: k.otherHotel.id,
          whatsappPhoneNumberId: number,
          whatsappBusinessAccountId: '102290129340400',
          whatsappToken: 'EAAG-the-real-owner',
          reviewLink: '',
        },
      )
      expect(owner.data.channels.whatsapp.status).toBe('connected')
    })

    it('stores a photo as a line saying so, without downloading it', async () => {
      const from = freshPhone()
      await inbound(from, '', { type: 'image' })
      const [message] = await messagesOf((await chatOf(from)).id)
      expect(message).toMatchObject({
        kind: 'media',
        body: 'Sent a photo · open WhatsApp to see it',
      })
    })

    it('leaves out reactions and messages older than the 12 months Vento keeps', async () => {
      const from = freshPhone()
      await inbound(from, '', { type: 'reaction' })
      await inbound(from, 'From last year', { at: new Date(Date.now() - 400 * 24 * HOUR) })
      const rows = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.guestPhone, `+${from}`))
      expect(rows).toHaveLength(0)
    })

    it('links a new chat to the only profile with that number, never to one of two', async () => {
      const stay = { roomTypeId: k.types.stq.id, ratePlanId: k.bar.id }
      const guest = (phone: string, lastName: string) => ({
        guest: {
          kind: 'new',
          fields: { firstName: 'Kofi', lastName, phone: `+${phone}`, nationality: 'GH' },
        },
      })
      const one = freshPhone()
      const two = freshPhone()
      const dates = { arrival: addDays(DAY, 30), departure: addDays(DAY, 31) }
      await book(
        t,
        k.frontDesk.cookie,
        k.vi.id,
        [{ ...stay, ...dates }],
        guest(one, 'Mensah') as never,
      )
      await book(
        t,
        k.frontDesk.cookie,
        k.vi.id,
        [{ ...stay, ...dates }],
        guest(two, 'Ansah') as never,
      )
      await book(
        t,
        k.frontDesk.cookie,
        k.vi.id,
        [{ ...stay, ...dates }],
        guest(two, 'Boateng') as never,
      )
      await inbound(one, 'Hello again')
      await inbound(two, 'Hello again')
      expect((await chatOf(one)).guestId).not.toBeNull()
      expect((await chatOf(two)).guestId).toBeNull()
      const view = await open(k.frontDesk.cookie, (await chatOf(one)).id)
      expect(view.data.guest).toMatchObject({ firstName: 'Kofi', lastName: 'Mensah' })
      expect(view.data.guestName).toBe('Kofi Mensah')
    })

    it('keeps STOP working and shows it in the chat', async () => {
      const from = freshPhone()
      await inbound(from, 'STOP')
      const [message] = await messagesOf((await chatOf(from)).id)
      expect(message).toMatchObject({ direction: 'in', body: 'STOP' })
    })
  })

  describe('replies', () => {
    it('sends a reply once per key and records Meta’s statuses', async () => {
      const chat = await newChat()
      const key = newId()
      const first = await send(k.frontDesk.cookie, chat.id, 'Yes, we have Deluxe rooms.', key)
      expect(first.status).toBe(200)
      expect(
        (await send(k.frontDesk.cookie, chat.id, 'Yes, we have Deluxe rooms.', key)).status,
      ).toBe(200)
      const sent = t.whatsapp.texts.filter((m) => m.to === chat.guestPhone)
      expect(sent).toHaveLength(1)
      const mine = first.data.messages.at(-1)
      expect(mine).toMatchObject({ direction: 'out', status: 'sent', by: 'Chiamaka Eze' })
      const id = sent[0]?.id ?? ''
      await meta({ statuses: [{ id, status: 'delivered' }] })
      await meta({ statuses: [{ id, status: 'read' }] })
      const after = await open(k.frontDesk.cookie, chat.id)
      expect(after.data.messages.at(-1)?.status).toBe('read')
    })

    it('refuses free text after 24 hours and sends the follow-up template once approved', async () => {
      const chat = await newChat()
      const stale = new Date(Date.now() - 25 * HOUR)
      await t.db
        .update(conversations)
        .set({ lastInboundAt: stale })
        .where(eq(conversations.id, chat.id))
      const refused = await send(k.frontDesk.cookie, chat.id, 'Hello Ada')
      expect(refused.status).toBe(400)
      expect(refused.data.message).toBe(
        "Over 24 hours since Ada's last message. WhatsApp only allows an approved template now.",
      )
      const setFollowUp = (status: 'pending' | 'approved') =>
        t.db
          .update(guestMessageSettings)
          .set({ whatsappFollowUpStatus: status })
          .where(eq(guestMessageSettings.propertyId, k.vi.id))
      await setFollowUp('pending')
      const follow = () =>
        call<Conversation>(k.frontDesk.cookie, 'sendFollowUp', {
          conversationId: chat.id,
          idempotencyKey: newId(),
        })
      expect((await follow()).status).toBe(400)
      await setFollowUp('approved')
      const sent = await follow()
      expect(sent.status).toBe(200)
      expect(t.whatsapp.sent.at(-1)).toMatchObject({
        to: chat.guestPhone,
        template: 'vento_follow_up',
        parameters: ['Ada', 'Kora Victoria Island'],
      })
      expect(sent.data.window.open).toBe(false)
    })

    it('shows a refused send as Failed with the reason, and Try again sends it', async () => {
      const chat = await newChat()
      t.whatsapp.refuseNextText = 'Message undeliverable'
      const failed = await send(k.frontDesk.cookie, chat.id, 'Hello Ada')
      const message = failed.data.messages.at(-1)
      expect(message).toMatchObject({ status: 'failed', reason: 'Message undeliverable' })
      const again = await call<Conversation>(k.frontDesk.cookie, 'retry', {
        messageId: message?.id,
      })
      expect(again.data.messages.at(-1)).toMatchObject({
        id: message?.id,
        status: 'sent',
        reason: null,
      })
    })
  })

  describe('a reply whose sender stopped', () => {
    it('turns a reply stuck in Sending into Failed "Check before sending again", and Try again sends it', async () => {
      const chat = await newChat()
      const [stuck] = await t.db
        .insert(conversationMessages)
        .values({
          organizationId: chat.organizationId,
          propertyId: chat.propertyId,
          conversationId: chat.id,
          direction: 'out',
          kind: 'text',
          body: 'Yes, a Deluxe King is free.',
          status: 'sending',
          idempotencyKey: newId(),
          at: new Date(Date.now() - 5 * 60_000),
          updatedAt: new Date(Date.now() - 5 * 60_000),
        })
        .returning()
      // A send still in flight (under 2 minutes) is left alone.
      const [fresh] = await t.db
        .insert(conversationMessages)
        .values({
          organizationId: chat.organizationId,
          propertyId: chat.propertyId,
          conversationId: chat.id,
          direction: 'out',
          kind: 'text',
          body: 'One moment.',
          status: 'sending',
          idempotencyKey: newId(),
        })
        .returning()
      const view = await open(k.frontDesk.cookie, chat.id)
      const byId = (id?: string) => view.data.messages.find((m) => m.id === id)
      expect(byId(stuck?.id)).toMatchObject({
        status: 'failed',
        reason: 'Check before sending again',
      })
      expect(byId(fresh?.id)).toMatchObject({ status: 'sending' })
      const sentBefore = t.whatsapp.texts.length
      const again = await call<Conversation>(k.frontDesk.cookie, 'retry', { messageId: stuck?.id })
      expect(again.data.messages.find((m) => m.id === stuck?.id)).toMatchObject({ status: 'sent' })
      expect(t.whatsapp.texts.length).toBe(sentBefore + 1)
    })
  })

  describe('unread and handling', () => {
    it('counts unread chats until anyone opens one', async () => {
      const chat = await newChat()
      const before = await call<{ unread: number }>(k.gm.cookie, 'unread', { propertyId: k.vi.id })
      expect(before.data.unread).toBeGreaterThan(0)
      await open(k.frontDesk.cookie, chat.id)
      const after = await call<{ unread: number }>(k.gm.cookie, 'unread', { propertyId: k.vi.id })
      expect(after.data.unread).toBe(before.data.unread - 1)
      const unread = await list(k.gm.cookie, { propertyId: k.vi.id, filter: 'unread' })
      expect(unread.data.items.map((c) => c.id)).not.toContain(chat.id)
    })

    it('takes over, asks before taking it from someone, hands back and assigns, audited', async () => {
      const chat = await newChat()
      await call(k.frontDesk.cookie, 'takeOver', { conversationId: chat.id })
      const clash = await call(k.gm.cookie, 'takeOver', { conversationId: chat.id })
      expect(clash.status).toBe(409)
      expect(clash.data.message).toBe('Chiamaka Eze is handling this. Take over?')
      const taken = await call<Conversation>(k.gm.cookie, 'takeOver', {
        conversationId: chat.id,
        from: k.frontDesk.memberId,
      })
      expect(taken.data.handler?.name).toBe('Tunde Bello')
      const [audit] = (await auditFor(t, k.orgId, 'conversation.taken_over', chat.id)).filter(
        (e) => e.actorName === 'Tunde Bello',
      )
      expect(audit?.before).toMatchObject({ handler: { name: 'Chiamaka Eze' } })
      await call(k.gm.cookie, 'handBack', { conversationId: chat.id })
      expect(await auditFor(t, k.orgId, 'conversation.handed_back', chat.id)).toHaveLength(1)
      const assigned = await call<Conversation>(k.gm.cookie, 'assign', {
        conversationId: chat.id,
        memberId: k.frontDesk.memberId,
      })
      expect(assigned.data.handler?.name).toBe('Chiamaka Eze')
      const [given] = await auditFor(t, k.orgId, 'conversation.assigned', chat.id)
      expect(given?.after).toMatchObject({ handler: { name: 'Chiamaka Eze' } })
      const mine = await list(k.frontDesk.cookie, { propertyId: k.vi.id, filter: 'mine' })
      expect(mine.data.items.map((c) => c.id)).toContain(chat.id)
    })

    it('assigns only to people who answer chats at that hotel', async () => {
      const chat = await newChat()
      const people = await call<Assignee[]>(k.gm.cookie, 'assignees', { conversationId: chat.id })
      const names = people.data.map((p) => p.name)
      expect(names).toEqual(
        expect.arrayContaining(['Chiamaka Eze', 'Tunde Bello', 'Adaeze Okafor']),
      )
      // Musa works at Ikeja; Halima is a cashier (no Answer guest chats).
      expect(names).not.toContain('Musa Ikeja')
      expect(names).not.toContain('Halima Yusuf')
      const refused = await call(k.gm.cookie, 'assign', {
        conversationId: chat.id,
        memberId: ikejaGm.memberId,
      })
      expect(refused.status).toBe(400)
    })

    it('shows a chat as Unassigned once its handler loses the hotel', async () => {
      const chat = await newChat()
      await call(k.gm.cookie, 'assign', { conversationId: chat.id, memberId: k.sade.memberId })
      await limitTo(t, k.owner, k.sade, [k.ikeja.id])
      try {
        const view = await open(k.gm.cookie, chat.id)
        expect(view.data.handler).toBeNull()
        const free = await list(k.gm.cookie, { propertyId: k.vi.id, filter: 'unassigned' })
        expect(free.data.items.map((c) => c.id)).toContain(chat.id)
      } finally {
        await limitTo(t, k.owner, k.sade, [k.vi.id, k.ikeja.id])
      }
    })
  })

  describe('quick replies', () => {
    const replies = (cookie: string, propertyId = k.vi.id) =>
      call<QuickReplies>(cookie, 'quickReplies', { propertyId })
    const save = (cookie: string, input: Record<string, unknown>) =>
      call<QuickReplies>(cookie, 'saveQuickReply', { propertyId: k.vi.id, ...input })

    it('starts with the five defaults and is changed only with Set up guest messages', async () => {
      const start = await replies(k.frontDesk.cookie)
      expect(start.data.items.map((r) => r.title)).toEqual([
        'Rooms and prices',
        'Directions',
        'Check-in time',
        'How to pay',
        'Booking confirmed',
      ])
      expect(start.data.canEdit).toBe(false)
      expect(
        (await save(k.frontDesk.cookie, { title: 'Parking', text: 'We have parking.' })).status,
      ).toBe(403)
      const saved = await save(k.gm.cookie, {
        title: 'Parking',
        text: 'Free parking at {hotel_name}.',
      })
      expect(saved.data.items).toHaveLength(6)
      const [audit] = await auditFor(t, k.orgId, 'quick_reply.changed')
      expect(audit).toMatchObject({ actorName: 'Tunde Bello', after: { title: 'Parking' } })
    })

    it('fills only guest first name and hotel name, and keeps 30 at most', async () => {
      const bad = await save(k.gm.cookie, { title: 'Rate', text: 'Your rate is {total}.' })
      expect(bad.status).toBe(400)
      let count = (await replies(k.gm.cookie)).data.items.length
      while (count < 30) {
        count = (await save(k.gm.cookie, { title: `Reply ${count}`, text: 'Thank you.' })).data
          .items.length
      }
      const over = await save(k.gm.cookie, { title: 'One more', text: 'Thank you.' })
      expect(over.status).toBe(400)
      expect(over.data.message).toBe('A hotel can have 30 quick replies. Delete one first.')
      const last = (await replies(k.gm.cookie)).data.items.at(-1)
      const after = await call<QuickReplies>(k.gm.cookie, 'deleteQuickReply', { id: last?.id })
      expect(after.data.items).toHaveLength(29)
    })
  })

  describe('a booking from a chat', () => {
    it('books with source WhatsApp, links the new guest and adds a Booked line', async () => {
      const chat = await newChat()
      const stay = {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: addDays(DAY, 25),
        departure: addDays(DAY, 27),
      }
      const fields = {
        firstName: 'Ada',
        lastName: 'Okafor',
        phone: chat.guestPhone ?? undefined,
        nationality: 'NG',
      }
      const wrong = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'phone',
        conversationId: chat.id,
        guest: { kind: 'new', fields },
      })
      expect(wrong.status).toBe(400)
      const booked = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'whatsapp',
        conversationId: chat.id,
        guest: { kind: 'new', fields },
      })
      expect(booked.status).toBe(200)
      const [reservation] = await t.db
        .select()
        .from(reservations)
        .where(eq(reservations.id, booked.data.id))
      expect(reservation?.source).toBe('whatsapp')
      const view = await open(k.frontDesk.cookie, chat.id)
      expect(view.data.messages.at(-1)).toMatchObject({
        direction: 'system',
        text: `Booked ${booked.data.number}`,
        reservation: { id: booked.data.id, number: booked.data.number },
      })
      expect(view.data.guest?.id).toBe(reservation?.guestId)
    })

    it('masks the chat number and books with it from the server (D45)', async () => {
      const chat = await newChat()
      const full = chat.guestPhone ?? ''
      const view = await open(k.frontDesk.cookie, chat.id)
      expect(view.data.maskedPhone).toBe(maskPhone(full))
      expect(JSON.stringify(view.data)).not.toContain(full.slice(1))
      const stay = {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: addDays(DAY, 33),
        departure: addDays(DAY, 34),
      }
      const fields = { firstName: 'Ifeoma', lastName: 'Chukwu', nationality: 'NG' }
      // Without the chat, a guest with no phone or email is refused.
      const alone = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'whatsapp',
        guest: { kind: 'chat', fields } as never,
      })
      expect(alone.status).toBe(400)
      const booked = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'whatsapp',
        conversationId: chat.id,
        guest: { kind: 'chat', fields } as never,
      })
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const [row] = await t.db
        .select({ phone: guests.phone })
        .from(reservations)
        .innerJoin(guests, eq(guests.id, reservations.guestId))
        .where(eq(reservations.id, booked.data.id))
      expect(row?.phone).toBe(full)
      // Another hotel's member can't take the number through a chat they can't open.
      const elsewhere = await book(t, ikejaGm.cookie, k.ikeja.id, [stay], {
        source: 'whatsapp',
        conversationId: chat.id,
        guest: { kind: 'chat', fields } as never,
      })
      expect(elsewhere.status).not.toBe(200)
    })
  })

  it('refuses to link a booking to a chat for someone who books but doesn’t answer chats', async () => {
    const chat = await newChat()
    const set = (allowed: boolean) =>
      t.rpc(k.owner.cookie, 'permissions/set', {
        role: 'revenue_manager',
        permission: 'inbox.answer',
        allowed,
        reason: 'Revenue doesn’t answer guest chats here',
      })
    await set(false)
    try {
      const booked = await book(
        t,
        k.sade.cookie,
        k.vi.id,
        [
          {
            roomTypeId: k.types.stq.id,
            ratePlanId: k.bar.id,
            arrival: addDays(DAY, 30),
            departure: addDays(DAY, 31),
          },
        ],
        {
          source: 'whatsapp',
          conversationId: chat.id,
          guest: {
            kind: 'new',
            fields: {
              firstName: 'Ada',
              lastName: 'Okafor',
              phone: chat.guestPhone ?? undefined,
              nationality: 'NG',
            },
          },
        },
      )
      expect(booked.status).toBe(403)
      expect(await messagesOf(chat.id)).toHaveLength(1)
    } finally {
      await set(true)
    }
  })

  describe('deleting and keeping', () => {
    it('deletes a chat with a reason, leaving only the audit event', async () => {
      const chat = await newChat()
      const del = (cookie: string, reason: string) =>
        call(cookie, 'delete', { conversationId: chat.id, reason })
      expect((await del(k.frontDesk.cookie, 'Guest asked')).status).toBe(403)
      expect((await del(k.gm.cookie, '')).status).toBe(400)
      expect((await del(k.gm.cookie, 'Guest asked us to delete the chat')).status).toBe(200)
      expect(await messagesOf(chat.id)).toHaveLength(0)
      const [audit] = await auditFor(t, k.orgId, 'conversation.deleted', chat.id)
      expect(audit?.reason).toBe('Guest asked us to delete the chat')
      expect(audit?.before).toMatchObject({ messages: 1, hotel: 'Kora Victoria Island' })
      expect(JSON.stringify(audit)).not.toContain(chat.guestPhone)
      expect(JSON.stringify(audit)).not.toContain('20–22 Dec')
      expect((await open(k.gm.cookie, chat.id)).status).toBe(404)
    })

    it('drops Meta replaying a deleted chat’s message, keeping only its id', async () => {
      const from = freshPhone()
      const id = `wamid.${newId()}`
      await inbound(from, 'Please forget me', { id })
      const chat = await chatOf(from)
      const del = await call(k.gm.cookie, 'delete', {
        conversationId: chat.id,
        reason: 'Guest asked us to delete the chat',
      })
      expect(del.status).toBe(200)
      await inbound(from, 'Please forget me', { id })
      const rows = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.guestPhone, `+${from}`))
      expect(rows).toHaveLength(0)
      const kept = await t.db
        .select()
        .from(deletedChatMessages)
        .where(eq(deletedChatMessages.providerMessageId, id))
      expect(kept).toHaveLength(1)
      expect(JSON.stringify(kept)).not.toContain('forget')
      // A new message from the same guest starts a new chat.
      await inbound(from, 'Hello again')
      expect((await chatOf(from)).unread).toBe(1)
    })

    it('deletes chats 12 months after their last message, once', async () => {
      const chat = await newChat()
      const old = new Date(Date.now() - 366 * 24 * HOUR)
      await t.db
        .update(conversations)
        .set({ lastMessageAt: old })
        .where(eq(conversations.id, chat.id))
      expect(await deleteOldConversations(t.db)).toBeGreaterThanOrEqual(1)
      expect(await deleteOldConversations(t.db)).toBe(0)
      expect(await messagesOf(chat.id)).toHaveLength(0)
    })
  })

  describe('scoping and the switch', () => {
    it('answers another group’s chat as not found', async () => {
      const chat = await newChat()
      expect((await open(k.other.cookie, chat.id)).status).toBe(404)
      const reply = await send(k.other.cookie, chat.id, 'Hello')
      expect(reply.status).toBe(404)
      expect((await call(k.other.cookie, 'takeOver', { conversationId: chat.id })).status).toBe(404)
    })

    it('shows an Ikeja-only member Ikeja’s chats only, and counts only those', async () => {
      const vi = await newChat()
      const demo = await call<{ conversationId: string }>(ikejaGm.cookie, 'demoMessage', {
        propertyId: k.ikeja.id,
      })
      expect(demo.status).toBe(200)
      const all = await list(ikejaGm.cookie, {})
      expect(all.data.items.every((c) => c.propertyId === k.ikeja.id)).toBe(true)
      expect(all.data.items.map((c) => c.id)).toContain(demo.data.conversationId)
      expect((await open(ikejaGm.cookie, vi.id)).status).toBe(404)
      expect((await list(ikejaGm.cookie, { propertyId: k.vi.id })).status).toBe(404)
      const count = await call<{ unread: number }>(ikejaGm.cookie, 'unread', {
        propertyId: k.vi.id,
      })
      expect(count.data.unread).toBe(0)
      // Typed words are what the guest writes (round 3 N12).
      const typed = await call<{ conversationId: string }>(ikejaGm.cookie, 'demoMessage', {
        propertyId: k.ikeja.id,
        text: 'Do you have a room for 20–22 Dec?',
      })
      const said = await messagesOf(typed.data.conversationId)
      expect(said.at(-1)?.body).toBe('Do you have a room for 20–22 Dec?')
      // A demo message is only for a hotel on Demo WhatsApp.
      expect((await call(k.owner.cookie, 'demoMessage', { propertyId: k.vi.id })).status).toBe(404)
    })

    it('turns the inbox off with the booking engine switch, and stores nothing while off', async () => {
      const chat = await newChat()
      await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'off', reason: 'Tests' })
      try {
        const off = await open(k.gm.cookie, chat.id)
        expect(off.status).toBe(403)
        expect(off.data.data?.code).toBe('FEATURE_OFF')
        const from = freshPhone()
        await inbound(from, 'Hello')
        const stored = await t.db
          .select()
          .from(conversations)
          .where(eq(conversations.guestPhone, `+${from}`))
        expect(stored).toHaveLength(0)
        const badge = await call<{ unread: number }>(k.gm.cookie, 'unread', {})
        expect(badge.data.unread).toBe(0)
      } finally {
        await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'on', reason: 'Tests' })
      }
    })
  })
})
