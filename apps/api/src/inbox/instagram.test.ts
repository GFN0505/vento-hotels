// Instagram in the guest inbox against the test database (spec:
// docs/specs/stage-4-instagram-inbox.md, "Tests"): Meta's signed Instagram webhook (new, replay,
// unknown account, a photo, a story reply, a reaction, an echo from the Instagram app and of
// Vento's own reply, an unsend, a read receipt), the profile call and its fallback, replies inside
// 24 hours, with HUMAN_AGENT up to 7 days and refused after, the channel filter, a booking with
// source Instagram, Delete chat's tombstone, the connection on Guest messages (audit, one hotel per
// account, a refused token), Demo Instagram, another group and an Ikeja-only member.
import { createHmac } from 'node:crypto'
import {
  addDays,
  type Conversation,
  type GuestMessageSettings,
  type InboxList,
  newId,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { conversationMessages, conversations } from '../db/schema/inbox.ts'
import { reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { book, DAY, type KoraBooking, koraBooking } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
// Unique per run: other suites in the same database connect their own hotels to an account.
const VI_ACCOUNT = `1784${Date.now().toString().slice(-11)}`
const HOUR = 60 * 60 * 1000

describe.skipIf(!url)('guest inbox on Instagram', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraBooking
  let ikejaGm: Person
  let seq = 0
  // A guest's Instagram-scoped id the memory provider knows (name and @username), or doesn't.
  const freshGuest = (profile = true) => {
    const id = `9200${Date.now().toString().slice(-9)}${String(seq++).padStart(3, '0')}`
    if (profile) t.instagram.profiles.set(id, { name: 'Tolu Adeyemi', username: 'tolu.travels' })
    return id
  }

  type Answer<T> = {
    status: number
    data: T & { message?: string; data?: Record<string, unknown> }
  }
  const call = <T>(cookie: string, path: string, input: unknown) =>
    t.rpc<T>(cookie, `inbox/${path}`, input) as Promise<Answer<T>>
  const open = (cookie: string, conversationId: string) =>
    call<Conversation>(cookie, 'open', { conversationId })
  const send = (cookie: string, conversationId: string, text: string) =>
    call<Conversation>(cookie, 'send', { conversationId, idempotencyKey: newId(), text })

  // Meta's Instagram messaging webhook, signed with the app secret.
  async function meta(messaging: unknown[], secret = 'test-meta-app-secret', object = 'instagram') {
    const body = JSON.stringify({
      object,
      entry: [{ id: VI_ACCOUNT, time: Date.now(), messaging }],
    })
    return t.app.request('/webhooks/messages/instagram', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
      },
      body,
    })
  }
  const dm = (
    from: string,
    message: Record<string, unknown>,
    extra: { account?: string; at?: Date } = {},
  ) =>
    meta([
      {
        sender: { id: from },
        recipient: { id: extra.account ?? VI_ACCOUNT },
        timestamp: extra.at?.getTime() ?? Date.now(),
        message: { mid: `aWdfZAG1${newId()}`, ...message },
      },
    ])
  const chatOf = async (guestId: string) => {
    const [row] = await t.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.propertyId, k.vi.id), eq(conversations.instagramId, guestId)))
    if (!row) throw new Error('no conversation')
    return row
  }
  const messagesOf = (conversationId: string) =>
    t.db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(conversationMessages.at)
  // The profile call runs after the webhook answers (a job on servers; here, without waiting).
  const profiled = async (guestId: string) => {
    await expect.poll(async () => (await chatOf(guestId)).instagramUsername).toBe('tolu.travels')
    return chatOf(guestId)
  }
  const newChat = async (at?: Date) => {
    const guest = freshGuest()
    await dm(guest, { text: 'How much is a Deluxe this weekend?' }, at ? { at } : {})
    return { guest, chat: await profiled(guest) }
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
    const saved = await t.rpc<GuestMessageSettings & { message?: string }>(
      k.gm.cookie,
      'guestMessages/saveInstagram',
      { propertyId: k.vi.id, instagramAccountId: VI_ACCOUNT, instagramToken: 'IGAA-kora-vi-token' },
    )
    if (saved.status !== 200) throw new Error(`instagram failed: ${saved.data.message}`)
  }, 120_000)

  describe('connection', () => {
    it('connects with Meta’s profile call and audits it without the token', async () => {
      const settings = await t.rpc<GuestMessageSettings>(k.gm.cookie, 'guestMessages/settings', {
        propertyId: k.vi.id,
      })
      expect(settings.data.channels.instagram).toMatchObject({
        status: 'connected',
        accountId: VI_ACCOUNT,
        tokenHint: '••••oken',
        username: 'korahotels_vi',
      })
      const [event] = await auditFor(t, k.orgId, 'guest_messages.channel_changed')
      expect(event?.after).toMatchObject({
        channel: 'instagram',
        instagramAccountId: VI_ACCOUNT,
        instagramToken: '••••oken',
        tokenReplaced: true,
      })
      expect(JSON.stringify(event)).not.toContain('IGAA-kora-vi-token')
    })

    it('lets only one hotel claim an account, and says a refused token in words', async () => {
      const taken = await t.rpc<{ message: string }>(
        k.owner.cookie,
        'guestMessages/saveInstagram',
        {
          propertyId: k.ikeja.id,
          instagramAccountId: VI_ACCOUNT,
          instagramToken: 'IGAA-another',
        },
      )
      expect(taken.status).toBe(409)
      expect(taken.data.message).toBe('Another hotel already uses this Instagram account.')
      t.instagram.refuseToken = 'IGAA-expired'
      try {
        const refused = await t.rpc<GuestMessageSettings>(
          k.owner.cookie,
          'guestMessages/saveInstagram',
          {
            propertyId: k.ph.id,
            // Its own prefix: swapping VI_ACCOUNT's last digit for a 9 was VI_ACCOUNT itself one run
            // in ten, and the save then answered 409 instead of the refusal.
            instagramAccountId: `1786${Date.now().toString().slice(-11)}`,
            instagramToken: 'IGAA-expired',
          },
        )
        expect(refused.data.channels.instagram).toMatchObject({
          status: 'failed',
          problem: 'The access token was refused. Paste a new one.',
        })
      } finally {
        t.instagram.refuseToken = null
      }
    })

    it('routes nothing to an unconfirmed account, and an unconfirmed claim blocks nobody', async () => {
      const account = `1785${Date.now().toString().slice(-11)}`
      t.instagram.refuseToken = 'IGAA-squatter'
      try {
        const squat = await t.rpc<GuestMessageSettings>(
          k.owner.cookie,
          'guestMessages/saveInstagram',
          {
            propertyId: k.ph.id,
            instagramAccountId: account,
            instagramToken: 'IGAA-squatter',
          },
        )
        expect(squat.data.channels.instagram.status).toBe('failed')
      } finally {
        t.instagram.refuseToken = null
      }
      const guest = freshGuest()
      expect((await dm(guest, { text: 'Hello' }, { account })).status).toBe(200)
      const dropped = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.instagramId, guest))
      expect(dropped).toHaveLength(0)
      const owner = await t.rpc<GuestMessageSettings>(
        k.owner.cookie,
        'guestMessages/saveInstagram',
        {
          propertyId: k.ikeja.id,
          instagramAccountId: account,
          instagramToken: 'IGAA-the-real-owner',
        },
      )
      expect(owner.data.channels.instagram.status).toBe('connected')
      await dm(guest, { text: 'Hello again' }, { account })
      const [routed] = await t.db
        .select({ propertyId: conversations.propertyId })
        .from(conversations)
        .where(eq(conversations.instagramId, guest))
      expect(routed?.propertyId).toBe(k.ikeja.id)
    })

    it('answers the verify handshake with Meta’s challenge', async () => {
      const ok = await t.app.request(
        '/webhooks/messages/instagram?hub.mode=subscribe&hub.verify_token=test-meta-verify&hub.challenge=1158201444',
      )
      expect(await ok.text()).toBe('1158201444')
    })
  })

  describe('messages in', () => {
    it('stores a DM once, unread, with the guest’s name and @username from Instagram', async () => {
      const guest = freshGuest()
      const mid = `aWdfZAG1${newId()}`
      expect((await dm(guest, { mid, text: 'How much is a Deluxe this weekend?' })).status).toBe(
        200,
      )
      expect((await dm(guest, { mid, text: 'How much is a Deluxe this weekend?' })).status).toBe(
        200,
      )
      const chat = await chatOf(guest)
      expect(chat).toMatchObject({
        channel: 'instagram',
        guestPhone: null,
        unread: 1,
        instagramName: 'Tolu Adeyemi',
        instagramUsername: 'tolu.travels',
      })
      expect(await messagesOf(chat.id)).toHaveLength(1)
      const view = await open(k.frontDesk.cookie, chat.id)
      expect(view.data).toMatchObject({
        channel: 'instagram',
        maskedPhone: null,
        guestName: 'Tolu Adeyemi',
        instagramUsername: 'tolu.travels',
        window: { open: true, state: 'open' },
      })
    })

    it('shows "Instagram guest" when Meta won’t give the profile', async () => {
      const guest = freshGuest(false)
      await dm(guest, { text: 'Hello' })
      const view = await open(k.frontDesk.cookie, (await chatOf(guest)).id)
      expect(view.data.guestName).toBe('Instagram guest')
    })

    it('ignores a bad signature, another object and an account no hotel has', async () => {
      expect((await meta([], 'wrong')).status).toBe(401)
      const guest = freshGuest()
      expect((await dm(guest, { text: 'Hello' }, { account: '17840000000000' })).status).toBe(200)
      const page = await meta(
        [
          {
            sender: { id: guest },
            recipient: { id: VI_ACCOUNT },
            message: { mid: 'm.x', text: 'Hi' },
          },
        ],
        undefined,
        'page',
      )
      expect(page.status).toBe(200)
      const stray = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.instagramId, guest))
      expect(stray).toHaveLength(0)
    })

    it('stores a photo and a story reply as lines, and leaves out a reaction', async () => {
      const { guest, chat } = await newChat()
      await dm(guest, { attachments: [{ type: 'image', payload: { url: 'https://x.invalid/1' } }] })
      await dm(guest, { text: 'Is this the rooftop?', reply_to: { story: { id: '1', url: 'u' } } })
      await meta([
        {
          sender: { id: guest },
          recipient: { id: VI_ACCOUNT },
          timestamp: Date.now(),
          reaction: { mid: 'aWdfZAG1x', action: 'react', reaction: 'love', emoji: '❤' },
        },
      ])
      const bodies = (await messagesOf(chat.id)).map((m) => m.body)
      expect(bodies).toEqual([
        'How much is a Deluxe this weekend?',
        'Sent a photo · open Instagram to see it',
        'Replied to your story: Is this the rooftop?',
      ])
    })

    it('keeps a reply sent from the Instagram app, and not an echo of Vento’s own', async () => {
      const { guest, chat } = await newChat()
      const echo = (mid: string, text: string) =>
        meta([
          {
            sender: { id: VI_ACCOUNT },
            recipient: { id: guest },
            timestamp: Date.now(),
            message: { mid, text, is_echo: true },
          },
        ])
      await echo(`aWdfZAG1${newId()}`, 'Yes, ₦185,000 a night.')
      await send(k.frontDesk.cookie, chat.id, 'Breakfast is included.')
      const ours = t.instagram.texts.at(-1)
      await echo(ours?.id ?? '', 'Breakfast is included.')
      const out = (await messagesOf(chat.id)).filter((m) => m.direction === 'out')
      expect(out.map((m) => [m.body, m.sentByName])).toEqual([
        ['Yes, ₦185,000 a night.', 'Sent from Instagram'],
        ['Breakfast is included.', 'Chiamaka Eze'],
      ])
      expect(await open(k.frontDesk.cookie, chat.id)).toMatchObject({ status: 200 })
    })

    it('removes the text of a message the guest unsends, and marks replies read', async () => {
      const guest = freshGuest()
      const mid = `aWdfZAG1${newId()}`
      await dm(guest, { mid, text: 'My number is in this message' })
      const chat = await chatOf(guest)
      await send(k.frontDesk.cookie, chat.id, 'Thank you, noted.')
      await dm(guest, { mid, is_deleted: true })
      const sent = t.instagram.texts.at(-1)?.id ?? ''
      await meta([
        {
          sender: { id: guest },
          recipient: { id: VI_ACCOUNT },
          timestamp: Date.now(),
          read: { mid: sent },
        },
      ])
      const rows = await messagesOf(chat.id)
      expect(rows.map((m) => [m.body, m.status])).toEqual([
        ['Unsent a message', 'received'],
        ['Thank you, noted.', 'read'],
      ])
    })
  })

  describe('replies', () => {
    it('sends free text inside 24 hours', async () => {
      const { chat } = await newChat()
      const sent = await send(k.frontDesk.cookie, chat.id, 'A Deluxe is ₦185,000 a night.')
      expect(sent.data.messages.at(-1)).toMatchObject({ status: 'sent' })
      expect(t.instagram.texts.at(-1)).toMatchObject({ to: chat.instagramId, humanAgent: false })
    })

    it('tags a reply between 24 hours and 7 days as a person’s, and refuses one after', async () => {
      const late = await newChat(new Date(Date.now() - 30 * HOUR))
      const view = await open(k.frontDesk.cookie, late.chat.id)
      expect(view.data.window).toMatchObject({ open: true, state: 'human_agent' })
      await send(k.frontDesk.cookie, late.chat.id, 'Following up on your question.')
      expect(t.instagram.texts.at(-1)).toMatchObject({ humanAgent: true })

      const old = await newChat(new Date(Date.now() - 8 * 24 * HOUR))
      const refused = await send(k.frontDesk.cookie, old.chat.id, 'Hello again')
      expect(refused.status).toBe(400)
      expect(refused.data.message).toBe(
        "Instagram doesn't allow replies 7 days after the guest's last message. Ask them to message again.",
      )
      const followUp = await call(k.frontDesk.cookie, 'sendFollowUp', {
        conversationId: old.chat.id,
        idempotencyKey: newId(),
      })
      expect(followUp.status).toBe(400)
    })

    it('keeps a reply to Instagram’s 1,000 characters, and shows Meta’s refusal', async () => {
      const { chat } = await newChat()
      expect((await send(k.frontDesk.cookie, chat.id, 'a'.repeat(1001))).status).toBe(400)
      // Meta counts UTF-8 bytes: 501 "é" are 1,002 bytes.
      const accents = await send(k.frontDesk.cookie, chat.id, 'é'.repeat(501))
      expect(accents.status).toBe(400)
      expect(accents.data.message).toBe('Too long for Instagram. Shorten the reply.')
      expect((await send(k.frontDesk.cookie, chat.id, 'é'.repeat(500))).status).toBe(200)
      t.instagram.refuseNextText = "This person isn't available right now."
      const failed = await send(k.frontDesk.cookie, chat.id, 'Hello')
      expect(failed.data.messages.at(-1)).toMatchObject({
        status: 'failed',
        reason: "This person isn't available right now.",
      })
    })
  })

  describe('the list and a booking', () => {
    it('filters the list by channel', async () => {
      const { chat } = await newChat()
      const list = (channel?: string) =>
        call<InboxList>(k.frontDesk.cookie, 'list', {
          propertyId: k.vi.id,
          ...(channel ? { channel } : {}),
        })
      const instagram = await list('instagram')
      expect(instagram.data.items.every((row) => row.channel === 'instagram')).toBe(true)
      expect(instagram.data.items.find((row) => row.id === chat.id)).toMatchObject({
        maskedPhone: null,
        instagramUsername: 'tolu.travels',
      })
      const whatsapp = await list('whatsapp')
      expect(whatsapp.data.items.some((row) => row.id === chat.id)).toBe(false)
      const found = await call<InboxList>(k.frontDesk.cookie, 'list', {
        propertyId: k.vi.id,
        search: '@tolu.trav',
      })
      expect(found.data.items.map((row) => row.id)).toContain(chat.id)
    })

    it('books with source Instagram and refuses another source', async () => {
      const { chat } = await newChat()
      const stay = {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: addDays(DAY, 30),
        departure: addDays(DAY, 32),
      }
      const guest = {
        kind: 'new' as const,
        fields: {
          firstName: 'Tolu',
          lastName: 'Adeyemi',
          // Instagram gives no number: the desk asks for one, or an email.
          email: 'tolu@example.com',
          nationality: 'NG',
        },
      }
      const wrong = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'whatsapp',
        conversationId: chat.id,
        guest,
      })
      expect(wrong.status).toBe(400)
      const booked = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
        source: 'instagram',
        conversationId: chat.id,
        guest,
      })
      expect(booked.status).toBe(200)
      const [reservation] = await t.db
        .select({ source: reservations.source })
        .from(reservations)
        .where(eq(reservations.id, booked.data.id))
      expect(reservation?.source).toBe('instagram')
      const view = await open(k.frontDesk.cookie, chat.id)
      expect(view.data.messages.at(-1)?.text).toBe(`Booked ${booked.data.number}`)
      const [line] = await t.db
        .select({ channel: conversationMessages.channel })
        .from(conversationMessages)
        .where(eq(conversationMessages.reservationId, booked.data.id))
      expect(line?.channel).toBe('instagram')
    })
  })

  describe('delete, scoping and demo', () => {
    it('keeps a deleted chat deleted when Meta replays its message', async () => {
      const guest = freshGuest()
      const mid = `aWdfZAG1${newId()}`
      await dm(guest, { mid, text: 'Please delete my chat' })
      const chat = await profiled(guest)
      const deleted = await call(k.gm.cookie, 'delete', {
        conversationId: chat.id,
        reason: 'Guest asked on the phone',
      })
      expect(deleted.status).toBe(200)
      const [event] = await auditFor(t, k.orgId, 'conversation.deleted', chat.id)
      expect(event?.before).toMatchObject({ channel: 'instagram', instagram: '@to••••••••••' })
      await dm(guest, { mid, text: 'Please delete my chat' })
      const back = await t.db
        .select()
        .from(conversations)
        .where(eq(conversations.instagramId, guest))
      expect(back).toHaveLength(0)
    })

    it('answers another group’s Instagram chat as not found', async () => {
      const { chat } = await newChat()
      expect((await open(k.other.cookie, chat.id)).status).toBe(404)
      expect((await send(k.other.cookie, chat.id, 'Hello')).status).toBe(404)
    })

    it('shows an Ikeja-only member none of Victoria Island’s Instagram chats', async () => {
      const { chat } = await newChat()
      const all = await call<InboxList>(ikejaGm.cookie, 'list', { channel: 'instagram' })
      expect(all.data.items.every((row) => row.propertyId === k.ikeja.id)).toBe(true)
      expect((await open(ikejaGm.cookie, chat.id)).status).toBe(404)
    })

    it('sends a demo Instagram message at a hotel on Demo Instagram', async () => {
      expect(
        (
          await call(ikejaGm.cookie, 'demoMessage', {
            propertyId: k.ikeja.id,
            channel: 'instagram',
          })
        ).status,
      ).toBe(404)
      const demo = await t.rpc<GuestMessageSettings>(
        ikejaGm.cookie,
        'guestMessages/useDemoInstagram',
        {
          propertyId: k.ikeja.id,
        },
      )
      expect(demo.data.channels.instagram).toMatchObject({ status: 'connected', demo: true })
      const sent = await call<{ conversationId: string }>(ikejaGm.cookie, 'demoMessage', {
        propertyId: k.ikeja.id,
        channel: 'instagram',
      })
      expect(sent.status).toBe(200)
      const view = await open(ikejaGm.cookie, sent.data.conversationId)
      expect(view.data).toMatchObject({ channel: 'instagram', connected: true })
      expect(view.data.instagramUsername).toBeTruthy()
      const [hotel] = await t.db
        .select({ id: properties.id })
        .from(properties)
        .where(eq(properties.id, view.data.propertyId))
      expect(hotel?.id).toBe(k.ikeja.id)
    })
  })
})
