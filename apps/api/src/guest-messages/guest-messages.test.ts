// Guest messages against the test database (spec: docs/specs/stage-4-guest-messages.md): the
// templates and channels (placeholders checked, the WhatsApp token sealed and never shown), each
// trigger (a desk booking, a site booking when paid, nothing for a released hold, pre-arrival in its
// window, the review request after check-out), WhatsApp with SMS when it can't, one message per
// reservation × kind × channel under concurrent senders, signed delivery webhooks, STOP and the
// email's opt-out, masking, Send again, the 12-month clean-up, another group and an Ikeja-only member.
import { createHmac } from 'node:crypto'
import {
  addDays,
  calendarDateIn,
  type GuestMessageLog,
  type GuestMessageRow,
  type GuestMessageSettings,
  newId,
  parseDomains,
  type SendTestResult,
  type SiteConfirmed,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { releaseHold } from '../booking-site/release.ts'
import {
  guestMessageEarlyStatuses,
  guestMessageSettings,
  guestMessages,
  guestMessageTemplates,
} from '../db/schema/guest-messages.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import { checkRequest } from '../paystack/checks.ts'
import { connect, depsOf, paid } from '../paystack/testing.ts'
import { DeliveryUnknown } from '../providers/email.ts'
import { book } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { optOutLink } from './opt-out.ts'
import { queueMessages } from './queue.ts'
import { redactOld, scheduleDue } from './schedule.ts'
import { CHECK_BEFORE_RESENDING, sendDue } from './send.ts'
import { setEmailSender, setSmsSender } from './sender.ts'

// Domains listed as verified in ZeptoMail for these tests (EMAIL_VERIFIED_DOMAINS).
const VERIFIED = parseDomains('korahotels.com, b.com, korahotels.example.test')

const url = process.env.TEST_DATABASE_URL
const TOKEN = 'EAAG-kora-vi-token-7f3a'

describe.skipIf(!url)('guest messages', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  const deps = { db: t.db, messages: t.messages }
  let k: KoraFolios
  let ikejaGm: Person
  const slug = `kora-msg-${newId().slice(-8)}`
  // Each hotel's own sender (decision 0049), chosen when it was added.
  const senderOf = async (propertyId: string) => {
    const [row] = await t.db
      .select({ sender: properties.emailSender })
      .from(properties)
      .where(eq(properties.id, propertyId))
    return row?.sender
  }
  const today = calendarDateIn('Africa/Lagos')
  let phoneSeq = 1000

  const settings = (cookie: string, propertyId = k.vi.id) =>
    t.rpc<GuestMessageSettings>(cookie, 'guestMessages/settings', { propertyId })
  const saveTemplate = (cookie: string, input: Record<string, unknown>) =>
    t.rpc<GuestMessageSettings & { data?: Record<string, unknown> }>(
      cookie,
      'guestMessages/saveTemplate',
      { propertyId: k.vi.id, ...input },
    )
  const turnOn = async (kind: string, propertyId = k.vi.id) => {
    const current = (await settings(k.owner.cookie, propertyId)).data.templates.find(
      (tpl) => tpl.kind === kind,
    )
    if (!current) throw new Error('no template')
    const saved = await saveTemplate(k.owner.cookie, {
      propertyId,
      kind,
      on: true,
      emailSubject: current.emailSubject,
      emailText: current.emailText,
      smsText: current.smsText,
    })
    if (saved.status !== 200) throw new Error(`template failed: ${saved.data.message}`)
  }
  const log = (cookie: string, input: Record<string, unknown> = {}) =>
    t.rpc<GuestMessageLog>(cookie, 'guestMessages/log', { propertyId: k.vi.id, ...input })
  const rowsOf = (reservationId: string) =>
    t.db
      .select()
      .from(guestMessages)
      .where(eq(guestMessages.reservationId, reservationId))
      .orderBy(guestMessages.createdAt)
  const freshPhone = () => `+23480355${String(++phoneSeq).padStart(5, '0')}`
  async function bookGuest(arrival: string, guest: { phone?: string; email?: string } = {}) {
    const booked = await book(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      [
        {
          roomTypeId: k.types.dlk.id,
          ratePlanId: k.bar.id,
          arrival,
          departure: addDays(arrival, 2),
        },
      ],
      {
        guest: {
          kind: 'new',
          fields: { firstName: 'Ada', lastName: `Okafor ${phoneSeq}`, nationality: 'NG', ...guest },
        },
      },
    )
    if (booked.status !== 200) throw new Error(`booking failed: ${booked.data.message}`)
    return booked.data
  }

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const feature of ['guests_sales', 'booking_engine']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    // Another group with the module on too: its answers are "not found", never "switched off".
    const [other] = await t.db
      .select({ organizationId: properties.organizationId })
      .from(properties)
      .where(eq(properties.id, k.otherHotel.id))
    await switchFeature(t.db, other?.organizationId ?? '', {
      feature: 'guests_sales',
      to: 'on',
      reason: 'Tests',
    })
    ikejaGm = await person(t, k.orgId, 'Musa Ikeja', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    const site = await t.rpc<{ message?: string }>(k.gm.cookie, 'bookingSite/save', {
      propertyId: k.vi.id,
      on: true,
      slug,
      cancellationText: 'Free cancellation up to 48 hours before arrival.',
      phone: '0803 456 7890',
      roomTypes: [],
    })
    if (site.status !== 200) throw new Error(`site failed: ${site.data.message}`)
  }, 120_000)

  describe('templates and channels', () => {
    it('refuses unknown placeholders, saves and audits a template; the desk and other hotels are refused', async () => {
      const read = await settings(k.gm.cookie)
      expect(read.status).toBe(200)
      expect(read.data.templates.map((tpl) => [tpl.kind, tpl.on])).toEqual([
        // Every message on by default (owner, 26 Dec 2026).
        ['confirmation', true],
        ['pre_arrival', true],
        ['review_request', true],
        // Decision 0055: on until the hotel turns them off, so a transfer booking is never silent.
        ['transfer_instructions', true],
        ['transfer_released', true],
        ['arrival_check', true],
        ['room_released', true],
      ])
      expect(read.data.missing).toContain("WhatsApp isn't connected: messages to phones go by SMS.")
      const bad = await saveTemplate(k.gm.cookie, {
        kind: 'confirmation',
        on: true,
        emailSubject: 'Hello {guest_name}',
        emailText: 'Hi',
        smsText: 'Hi',
      })
      expect(bad.status).toBe(400)
      const confirmation = read.data.templates[0]
      if (!confirmation) throw new Error('no template')
      const texts = {
        kind: 'confirmation' as const,
        emailSubject: confirmation.emailSubject,
        emailText: confirmation.emailText,
        smsText: confirmation.smsText,
      }
      const off = await saveTemplate(k.gm.cookie, { ...texts, on: false })
      expect(off.data.templates[0]?.on).toBe(false)
      const saved = await saveTemplate(k.gm.cookie, { ...texts, on: true })
      expect(saved.status).toBe(200)
      expect(saved.data.templates[0]?.on).toBe(true)
      const events = await auditFor(t, k.orgId, 'guest_messages.template_changed')
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actorName: 'Tunde Bello',
            before: expect.objectContaining({ kind: 'confirmation', on: true }),
            after: expect.objectContaining({ kind: 'confirmation', on: false }),
          }),
          expect.objectContaining({
            before: expect.objectContaining({ kind: 'confirmation', on: false }),
            after: expect.objectContaining({ kind: 'confirmation', on: true }),
          }),
        ]),
      )
      expect((await settings(k.frontDesk.cookie)).status).toBe(403)
      expect((await settings(ikejaGm.cookie)).status).toBe(404)
      expect((await settings(k.other.cookie)).status).toBe(404)
      expect((await settings(ikejaGm.cookie, k.ikeja.id)).status).toBe(200)
    })

    it('seals the WhatsApp token, never shows or audits it, and checks the connection', async () => {
      const saved = await t.rpc<GuestMessageSettings>(k.gm.cookie, 'guestMessages/saveChannels', {
        propertyId: k.vi.id,
        replyTo: 'frontdesk@kora.example',
        // Hotels can't set their own SMS sender: refused as an unknown key or ignored.
        reviewLink: 'https://g.page/r/kora-vi/review',
        whatsappPhoneNumberId: '106540352242922',
        whatsappBusinessAccountId: '102290129340398',
        whatsappToken: TOKEN,
      })
      expect(saved.status).toBe(200)
      expect(saved.data.channels.whatsapp).toMatchObject({
        status: 'connected',
        tokenHint: '••••7f3a',
        displayPhone: '+234 800 000 0000',
      })
      expect(saved.data.templates.every((tpl) => tpl.whatsapp.status === 'approved')).toBe(true)
      // Connecting WhatsApp made each message's row switched off (owner, 26 Dec 2026): they stay on.
      expect(saved.data.templates.every((tpl) => tpl.on)).toBe(true)
      expect(JSON.stringify(saved.data)).not.toContain(TOKEN)
      const [row] = await t.db
        .select()
        .from(guestMessageSettings)
        .where(eq(guestMessageSettings.propertyId, k.vi.id))
      expect(row?.whatsappTokenSealed).toBeTruthy()
      expect(row?.whatsappTokenSealed).not.toContain(TOKEN)
      const events = await auditFor(t, k.orgId, 'guest_messages.channel_changed')
      expect(JSON.stringify(events)).not.toContain(TOKEN)
      expect(events[0]?.after).toMatchObject({ smsSenderId: 'Vento', tokenReplaced: true })
      // The Vento team sets it once Termii has registered it.
      expect(
        await setSmsSender(t.db, k.orgId, {
          hotel: k.vi.id,
          sender: 'KoraVI',
          reason: 'Registered with Termii',
        }),
      ).toEqual({ hotel: 'Kora Victoria Island', sender: 'KoraVI' })
      expect((await settings(k.gm.cookie)).data.channels.smsSenderId).toBe('KoraVI')
      const [sender] = await auditFor(t, k.orgId, 'guest_messages.channel_changed')
      expect(sender).toMatchObject({
        actorName: 'Vento team',
        after: { smsSenderId: 'KoraVI' },
        reason: 'Registered with Termii',
      })
      // The other kinds on for the rest of the tests.
      await turnOn('pre_arrival')
      await turnOn('review_request')
    })

    it('sends a test only to the person’s own email, five an hour, and logs nothing', async () => {
      const before = t.email.sent.length
      const test = () =>
        t.rpc<SendTestResult>(k.gm.cookie, 'guestMessages/sendTest', {
          propertyId: k.vi.id,
          kind: 'confirmation',
          email: 'someone.else@example.com',
        })
      const sent = await test()
      expect(sent.data).toEqual({ sent: ['email'], problems: [] })
      expect(t.email.sent.at(-1)).toMatchObject({
        to: k.gm.email,
        fromName: 'Kora Victoria Island',
        // Its own sender, kept when its booking-site link was set later (not the slug).
        fromLocalPart: await senderOf(k.vi.id),
        replyTo: 'frontdesk@kora.example',
      })
      expect(t.email.sent.some((m) => m.to === 'someone.else@example.com')).toBe(false)
      expect(t.email.sent.at(-1)?.subject).toContain('[Test]')
      expect(t.email.sent.length).toBe(before + 1)
      for (let i = 0; i < 4; i++) expect((await test()).status).toBe(200)
      expect((await test()).status).toBe(429)
      expect(t.email.sent.length).toBe(before + 5)
    })

    it('sends from the hotel’s own address when it has no booking site', async () => {
      const sent = await t.rpc<SendTestResult>(ikejaGm.cookie, 'guestMessages/sendTest', {
        propertyId: k.ikeja.id,
        kind: 'confirmation',
      })
      expect(sent.data).toEqual({ sent: ['email'], problems: [] })
      const email = t.email.lastTo(ikejaGm.email)
      expect(email?.fromName).toBe(k.ikeja.name)
      expect(email?.fromLocalPart).toBe(await senderOf(k.ikeja.id))
      expect(email?.fromLocalPart).toMatch(/^kora-ikeja-gra(-\d+)?$/)
      expect(email?.fromAddress).toBeUndefined()
    })

    it('refuses personal mail services and a save that changes nothing (A1, A7)', async () => {
      const reason = 'Domain verified in ZeptoMail'
      const hotel = k.ikeja.id
      await expect(
        setEmailSender(
          t.db,
          k.orgId,
          { hotel, address: 'reservations@gmail.com', reason },
          VERIFIED,
        ),
      ).rejects.toThrow("Personal mail domains can't send for a hotel")
      await expect(
        setEmailSender(
          t.db,
          k.orgId,
          { hotel, address: 'stay@unverified.example', reason },
          VERIFIED,
        ),
      ).rejects.toThrow("unverified.example isn't verified in ZeptoMail yet")
      await setEmailSender(
        t.db,
        k.orgId,
        { hotel, address: 'stay@korahotels.com', reason },
        VERIFIED,
      )
      try {
        await expect(
          setEmailSender(
            t.db,
            k.orgId,
            { hotel, address: 'Stay@KoraHotels.com', reason },
            VERIFIED,
          ),
        ).rejects.toThrow('Nothing changed')
      } finally {
        await setEmailSender(t.db, k.orgId, { hotel, address: 'default', reason }, VERIFIED)
      }
      await setSmsSender(t.db, k.orgId, { hotel, sender: 'KoraTest', reason })
      try {
        await expect(
          setSmsSender(t.db, k.orgId, { hotel, sender: 'KoraTest', reason }),
        ).rejects.toThrow('Nothing changed')
      } finally {
        await setSmsSender(t.db, k.orgId, { hotel, sender: 'default', reason })
      }
    })

    it('finds the hotel for sms-sender and email-sender by its whole name, never a pattern', async () => {
      const reason = 'Domain verified in ZeptoMail'
      await expect(
        setEmailSender(t.db, k.orgId, { hotel: 'Kora%', address: 'a@b.com', reason }, VERIFIED),
      ).rejects.toThrow('No hotel "Kora%" in this group')
      await expect(
        setSmsSender(t.db, k.orgId, { hotel: 'kora_ikeja gra', sender: 'KoraIK', reason }),
      ).rejects.toThrow('No hotel "kora_ikeja gra" in this group')
      // A hotel named like another's booking prefix: refused, not guessed.
      const [ph] = await t.db
        .select({ name: properties.name })
        .from(properties)
        .where(eq(properties.id, k.ph.id))
      await t.db.update(properties).set({ name: 'Vi' }).where(eq(properties.id, k.ph.id))
      try {
        await expect(
          setSmsSender(t.db, k.orgId, { hotel: 'vi', sender: 'KoraVI', reason }),
        ).rejects.toThrow('"vi" matches more than one hotel. Use its id.')
        await expect(
          setEmailSender(t.db, k.orgId, { hotel: 'VI', address: 'a@b.com', reason }, VERIFIED),
        ).rejects.toThrow('matches more than one hotel')
      } finally {
        await t.db
          .update(properties)
          .set({ name: ph?.name ?? 'Kora Port Harcourt' })
          .where(eq(properties.id, k.ph.id))
      }
    })

    it('sends from the hotel’s own domain once the Vento team sets it, and back with default', async () => {
      const sendTest = async () => {
        const sent = await t.rpc<SendTestResult>(ikejaGm.cookie, 'guestMessages/sendTest', {
          propertyId: k.ikeja.id,
          kind: 'confirmation',
        })
        expect(sent.data).toEqual({ sent: ['email'], problems: [] })
        return t.email.lastTo(ikejaGm.email)
      }
      const reason = 'Domain verified in ZeptoMail'
      await expect(
        setEmailSender(t.db, k.orgId, { hotel: 'Nowhere', address: 'a@b.com', reason }, VERIFIED),
      ).rejects.toThrow('No hotel "Nowhere" in this group')
      await expect(
        setEmailSender(
          t.db,
          k.orgId,
          { hotel: k.ikeja.id, address: 'not an address', reason },
          VERIFIED,
        ),
      ).rejects.toThrow('An email address on the hotel’s own domain')
      // Found by name, whatever the capitals, as sms-sender finds it.
      const set = await setEmailSender(
        t.db,
        k.orgId,
        {
          hotel: k.ikeja.name.toUpperCase(),
          address: 'Ikeja@KoraHotels.example.test',
          reason,
        },
        VERIFIED,
      )
      expect(set).toEqual({
        hotel: k.ikeja.name,
        address: 'ikeja@korahotels.example.test',
        sender: await senderOf(k.ikeja.id),
      })
      const [event] = await auditFor(t, k.orgId, 'property.email_sender_changed', k.ikeja.id)
      expect(event).toMatchObject({
        actorName: 'Vento team',
        propertyId: k.ikeja.id,
        before: { emailFromAddress: null },
        after: { emailFromAddress: 'ikeja@korahotels.example.test' },
        reason,
      })
      expect(await sendTest()).toMatchObject({
        fromName: k.ikeja.name,
        fromAddress: 'ikeja@korahotels.example.test',
      })
      const cleared = await setEmailSender(
        t.db,
        k.orgId,
        {
          hotel: k.ikeja.id,
          address: 'default',
          reason: 'Hotel left its domain',
        },
        VERIFIED,
      )
      expect(cleared.address).toBeNull()
      const events = await auditFor(t, k.orgId, 'property.email_sender_changed', k.ikeja.id)
      expect(events.map((e) => e.after)).toContainEqual({ emailFromAddress: null })
      expect(events.map((e) => e.before)).toContainEqual({
        emailFromAddress: 'ikeja@korahotels.example.test',
      })
      const back = await sendTest()
      expect(back?.fromAddress).toBeUndefined()
      expect(back?.fromLocalPart).toBe(await senderOf(k.ikeja.id))
    })
  })

  describe('triggers and channels', () => {
    it('queues a desk booking’s confirmation with the booking and sends it once, on WhatsApp and by email', async () => {
      const phone = freshPhone()
      const booked = await bookGuest(addDays(today, 30), { phone, email: 'ada.desk@example.com' })
      const queued = await rowsOf(booked.id)
      expect(queued.map((r) => [r.kind, r.channel, r.status]).sort()).toEqual([
        ['confirmation', 'email', 'queued'],
        ['confirmation', 'whatsapp', 'queued'],
      ])
      await sendDue(deps)
      const sent = await rowsOf(booked.id)
      expect(sent.every((r) => r.status === 'sent' && r.providerMessageId)).toBe(true)
      const wa = t.whatsapp.sent.filter((m) => m.to === phone)
      expect(wa).toHaveLength(1)
      expect(wa[0]).toMatchObject({ template: 'vento_booking_confirmation', language: 'en' })
      expect(wa[0]?.parameters[0]).toBe('Kora Victoria Island')
      const email = t.email.lastTo('ada.desk@example.com')
      expect(email?.subject).toContain('is confirmed')
      // From the hotel's own address on the sending domain, not its booking-site slug.
      expect(email?.fromLocalPart).toBe(await senderOf(k.vi.id))
      expect(email?.fromLocalPart).not.toBe(slug)
      expect(email?.text).toContain(booked.number)
      // No manage link on a desk booking: that line is left out, not sent empty.
      expect(email?.text).not.toContain('Manage your booking')
      // Queued again (a retry, another job): nothing new.
      expect(
        await t.db.transaction((tx) =>
          queueMessages(tx, { reservationId: booked.id, kind: 'confirmation' }),
        ),
      ).toBe(0)
      await sendDue(deps)
      expect(t.whatsapp.sent.filter((m) => m.to === phone)).toHaveLength(1)
    })

    it('falls back to SMS when the number isn’t on WhatsApp', async () => {
      const phone = freshPhone()
      t.whatsapp.notOnWhatsApp.add(phone)
      const booked = await bookGuest(addDays(today, 31), { phone })
      await sendDue(deps)
      const rows = await rowsOf(booked.id)
      expect(rows.map((r) => [r.channel, r.status, r.reason])).toEqual([
        ['whatsapp', 'failed', 'Not on WhatsApp · SMS sent instead'],
        ['sms', 'sent', null],
      ])
      expect(t.sms.sent.filter((m) => m.to === phone)).toMatchObject([{ from: 'KoraVI' }])
    })

    it('sends each message once when two senders run at the same time', async () => {
      const phones = [freshPhone(), freshPhone(), freshPhone()]
      for (const [i, phone] of phones.entries()) await bookGuest(addDays(today, 32 + i), { phone })
      await Promise.all([sendDue(deps), sendDue(deps), sendDue(deps)])
      for (const phone of phones) {
        expect(t.whatsapp.sent.filter((m) => m.to === phone)).toHaveLength(1)
      }
    })

    it('never re-sends an SMS or WhatsApp whose worker died after calling the provider; an email goes again under its key', async () => {
      const phone = freshPhone()
      const booked = await bookGuest(addDays(today, 35), { phone, email: 'ada.dead@example.com' })
      // A worker claimed both, marked them sending, and died 11 minutes ago.
      const ago = new Date(Date.now() - 11 * 60_000)
      await t.db
        .update(guestMessages)
        .set({ claimedAt: ago, sendingAt: ago, attempts: 1 })
        .where(eq(guestMessages.reservationId, booked.id))
      await sendDue(deps)
      const rows = await rowsOf(booked.id)
      expect(rows.find((r) => r.channel === 'whatsapp')).toMatchObject({
        status: 'failed',
        reason: CHECK_BEFORE_RESENDING,
      })
      expect(t.whatsapp.sent.filter((m) => m.to === phone)).toHaveLength(0)
      const email = rows.find((r) => r.channel === 'email')
      expect(email?.status).toBe('sent')
      expect(t.email.lastTo('ada.dead@example.com')?.idempotencyKey).toBe(email?.id)
    })

    it('never re-sends a ZeptoMail email whose worker died, or whose send timed out', async () => {
      t.email.idempotent = false
      const original = t.email.send.bind(t.email)
      try {
        const dead = await bookGuest(addDays(today, 37), { email: 'ada.zdead@example.com' })
        const ago = new Date(Date.now() - 11 * 60_000)
        await t.db
          .update(guestMessages)
          .set({ claimedAt: ago, sendingAt: ago, attempts: 1 })
          .where(eq(guestMessages.reservationId, dead.id))
        await sendDue(deps)
        expect((await rowsOf(dead.id)).find((r) => r.channel === 'email')).toMatchObject({
          status: 'failed',
          reason: CHECK_BEFORE_RESENDING,
        })
        expect(t.email.lastTo('ada.zdead@example.com')).toBeUndefined()
        t.email.send = async () => {
          throw new DeliveryUnknown('ZeptoMail did not answer (TimeoutError)')
        }
        const timedOut = await bookGuest(addDays(today, 38), { email: 'ada.ztime@example.com' })
        await sendDue(deps)
        expect((await rowsOf(timedOut.id)).find((r) => r.channel === 'email')).toMatchObject({
          status: 'failed',
          reason: CHECK_BEFORE_RESENDING,
        })
      } finally {
        t.email.idempotent = true
        t.email.send = original
      }
    })

    it('applies a delivery status that arrives before the sender records the provider id', async () => {
      const phone = freshPhone()
      const booked = await bookGuest(addDays(today, 36), { phone })
      const original = t.whatsapp.sendTemplate.bind(t.whatsapp)
      t.whatsapp.sendTemplate = async (credentials, message) => {
        const sent = await original(credentials, message)
        // Meta answers the webhook faster than our write.
        const body = JSON.stringify({
          entry: [{ changes: [{ value: { statuses: [{ id: sent.id, status: 'delivered' }] } }] }],
        })
        expect((await meta(body)).status).toBe(200)
        return sent
      }
      try {
        await sendDue(deps)
      } finally {
        t.whatsapp.sendTemplate = original
      }
      const [row] = await rowsOf(booked.id)
      expect(row).toMatchObject({ channel: 'whatsapp', status: 'delivered' })
      expect(row?.deliveredAt).toBeTruthy()
      const early = await t.db
        .select()
        .from(guestMessageEarlyStatuses)
        .where(eq(guestMessageEarlyStatuses.providerMessageId, row?.providerMessageId ?? ''))
      expect(early).toHaveLength(0)
    })

    it('writes a Skipped row when the scheduler finds a message it won’t send, so it isn’t found again', async () => {
      const booked = await bookGuest(addDays(today, 37), { phone: freshPhone() })
      await t.db
        .update(guestMessageSettings)
        .set({ reviewLink: null })
        .where(eq(guestMessageSettings.propertyId, k.vi.id))
      try {
        const added = await t.db.transaction((tx) =>
          queueMessages(tx, { reservationId: booked.id, kind: 'review_request', always: true }),
        )
        expect(added).toBe(1)
      } finally {
        await t.db
          .update(guestMessageSettings)
          .set({ reviewLink: 'https://g.page/r/kora-vi/review' })
          .where(eq(guestMessageSettings.propertyId, k.vi.id))
      }
      const [skipped] = (await rowsOf(booked.id)).filter((r) => r.kind === 'review_request')
      expect(skipped).toMatchObject({ status: 'skipped', reason: 'No review link set' })
    })

    it('confirms a site booking only when its hold ends paid; a released hold sends nothing', async () => {
      expect((await connect(t, k)).status).toBe(200)
      const setPay = await t.rpc<{ message?: string }>(k.gm.cookie, 'bookingSite/setPayment', {
        propertyId: k.vi.id,
        payment: 'deposit',
        depositRule: 'first_night',
      })
      expect(setPay.status).toBe(200)
      const confirm = async (arrival: string, phone: string) => {
        const response = await t.app.request(`/api/book/${slug}/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
          body: JSON.stringify({
            idempotencyKey: newId(),
            // These tests' guests book again on purpose.
            another: true,
            roomTypeId: k.types.dlk.id,
            ratePlanId: k.bar.id,
            arrival,
            departure: addDays(arrival, 2),
            adults: 2,
            children: 0,
            rooms: 1,
            firstName: 'Ada',
            lastName: 'Site',
            phone,
          }),
        })
        const body = (await response.json()) as SiteConfirmed
        const [row] = await t.db
          .select({ id: reservations.id })
          .from(reservations)
          .where(
            and(eq(reservations.organizationId, k.orgId), eq(reservations.number, body.number)),
          )
        if (!row) throw new Error('no site booking')
        return row.id
      }
      const paidId = await confirm(addDays(today, 40), freshPhone())
      expect(await rowsOf(paidId)).toHaveLength(0)
      const [request] = await t.db
        .select()
        .from(paymentRequests)
        .where(eq(paymentRequests.reservationId, paidId))
      if (!request) throw new Error('no checkout')
      t.paystack.transactions.set(
        `vh_${request.id}`,
        paid({ id: request.id, kind: 'card' }, k.orgId, request.gross),
      )
      expect(await checkRequest(depsOf(t), request.id)).toBe('recorded')
      expect((await rowsOf(paidId)).map((r) => [r.channel, r.status])).toEqual([
        ['whatsapp', 'queued'],
      ])
      await sendDue(deps)
      const [sent] = await rowsOf(paidId)
      expect(sent?.status).toBe('sent')

      const releasedId = await confirm(addDays(today, 42), freshPhone())
      const where = { organizationId: k.orgId, propertyId: k.vi.id, reservationId: releasedId }
      expect(await releaseHold(depsOf(t), where, new Date(Date.now() + 31 * 60_000))).toBe(
        'released',
      )
      await sendDue(deps)
      expect(await rowsOf(releasedId)).toHaveLength(0)
      await t.rpc(k.gm.cookie, 'bookingSite/setPayment', { propertyId: k.vi.id, payment: 'hotel' })
    })

    it('queues pre-arrival from 10:00 two days before, and inside the window only while arrival is 12+ hours away', async () => {
      // A hotel that never saved its pre-arrival template has no row: it is on (owner, 26 Dec 2026).
      await t.db
        .delete(guestMessageTemplates)
        .where(
          and(
            eq(guestMessageTemplates.propertyId, k.vi.id),
            eq(guestMessageTemplates.kind, 'pre_arrival'),
          ),
        )
      // A month ahead, so it holds whatever today is. Lagos is UTC+1 all year.
      const arrival = addDays(today, 30)
      const at = (date: string, utcTime: string) => new Date(`${date}T${utcTime}Z`)
      const twoBefore = addDays(arrival, -2)
      const dayBefore = addDays(arrival, -1)
      const one = await bookGuest(arrival, { phone: freshPhone() })
      await scheduleDue(t.db, at(twoBefore, '08:30:00'))
      expect((await rowsOf(one.id)).filter((r) => r.kind === 'pre_arrival')).toHaveLength(0)
      // 10:30 in Lagos.
      await scheduleDue(t.db, at(twoBefore, '09:30:00'))
      expect((await rowsOf(one.id)).filter((r) => r.kind === 'pre_arrival')).toHaveLength(1)
      const late = await bookGuest(arrival, { phone: freshPhone() })
      // 03:00 on arrival day: check-in at 14:00 is 11 hours away.
      await scheduleDue(t.db, at(arrival, '02:00:00'))
      expect((await rowsOf(late.id)).filter((r) => r.kind === 'pre_arrival')).toHaveLength(0)
      // The evening before: 23 hours away.
      await scheduleDue(t.db, at(dayBefore, '14:00:00'))
      expect((await rowsOf(late.id)).filter((r) => r.kind === 'pre_arrival')).toHaveLength(1)
      // Checked in before it went: skipped.
      await t.db
        .update(reservations)
        .set({ status: 'checked_in' })
        .where(eq(reservations.id, late.id))
      await sendDue(deps, at(dayBefore, '14:01:00'))
      const [pre] = (await rowsOf(late.id)).filter((r) => r.kind === 'pre_arrival')
      expect(pre).toMatchObject({ status: 'skipped', reason: 'Checked in already' })
    })

    it('asks for a review the day after check-out from 11:00, and never after STOP on WhatsApp', async () => {
      const phone = freshPhone()
      const booked = await bookGuest(addDays(today, 50), { phone })
      const checkOut = async (id: string) => {
        await t.db
          .update(reservations)
          .set({ status: 'checked_out' })
          .where(eq(reservations.id, id))
        await t.db
          .update(stays)
          .set({
            status: 'checked_out',
            checkedOutAt: new Date('2026-12-10T10:00:00Z'),
            checkedOutByName: 'Chiamaka Eze',
            checkedOutBusinessDate: '2026-12-10',
          })
          .where(eq(stays.reservationId, id))
      }
      await checkOut(booked.id)
      await scheduleDue(t.db, new Date('2026-12-11T09:00:00Z'))
      expect((await rowsOf(booked.id)).filter((r) => r.kind === 'review_request')).toHaveLength(0)
      await scheduleDue(t.db, new Date('2026-12-11T10:30:00Z'))
      // Queued "now" by the wall clock: due at the test's clock instead, whatever today is.
      await t.db
        .update(guestMessages)
        .set({ sendAfter: new Date('2026-12-11T10:30:00Z') })
        .where(eq(guestMessages.reservationId, booked.id))
      await sendDue(deps, new Date('2026-12-11T10:31:00Z'))
      const [review] = (await rowsOf(booked.id)).filter((r) => r.kind === 'review_request')
      expect(review).toMatchObject({ channel: 'whatsapp', status: 'sent' })
      expect(t.whatsapp.sent.filter((m) => m.to === phone).at(-1)?.parameters).toContain(
        'https://g.page/r/kora-vi/review',
      )

      // The guest replies STOP: opted out, audited; their next stay gets no review request.
      const stop = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: { phone_number_id: '106540352242922' },
                  messages: [{ from: phone.slice(1), type: 'text', text: { body: 'Stop' } }],
                },
              },
            ],
          },
        ],
      })
      expect((await meta(stop)).status).toBe(200)
      const [guest] = await t.db
        .select()
        .from(guests)
        .where(and(eq(guests.organizationId, k.orgId), eq(guests.phone, phone)))
      expect(guest?.reviewRequestsOptedOutAt).toBeTruthy()
      const [event] = await auditFor(t, k.orgId, 'guest.messages_opted_out', guest?.id)
      expect(event).toMatchObject({ actorName: 'Guest' })
      const again = await book(
        t,
        k.frontDesk.cookie,
        k.vi.id,
        [
          {
            roomTypeId: k.types.dlk.id,
            ratePlanId: k.bar.id,
            arrival: addDays(today, 60),
            departure: addDays(today, 61),
          },
        ],
        { guest: { kind: 'existing', id: guest?.id ?? '' } },
      )
      expect(again.status).toBe(200)
      // Service messages still go.
      expect((await rowsOf(again.data.id)).map((r) => r.kind)).toEqual(['confirmation'])
      await checkOut(again.data.id)
      await scheduleDue(t.db, new Date('2026-12-11T10:30:00Z'))
      const [skipped] = (await rowsOf(again.data.id)).filter((r) => r.kind === 'review_request')
      expect(skipped).toMatchObject({
        status: 'skipped',
        reason: 'Asked not to get review requests',
      })
    })

    it('opts out from the review email’s link with a press, never by just opening it', async () => {
      const booked = await bookGuest(addDays(today, 70), { email: 'ada.optout@example.com' })
      const [row] = await rowsOf(booked.id)
      if (!row) throw new Error('no message')
      const link = new URL(optOutLink(t.messages, row.id))
      const opened = await t.app.request(link.pathname)
      expect(opened.status).toBe(200)
      expect(await opened.text()).toContain('Stop review requests')
      const optedOut = async () =>
        (await t.db.select().from(guests).where(eq(guests.id, row.guestId)))[0]
          ?.reviewRequestsOptedOutAt
      expect(await optedOut()).toBeNull()
      expect((await t.app.request(link.pathname, { method: 'POST' })).status).toBe(200)
      expect(await optedOut()).toBeTruthy()
      const forged = `${link.pathname.slice(0, -4)}AAAA`
      expect((await t.app.request(forged, { method: 'POST' })).status).toBe(404)
    })
  })

  async function meta(body: string, secret = 'test-meta-app-secret') {
    return t.app.request('/webhooks/messages/whatsapp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
      },
      body,
    })
  }

  describe('delivery webhooks', () => {
    let waId = ''
    let emailId = ''
    let smsId = ''
    beforeAll(async () => {
      const phone = freshPhone()
      t.whatsapp.notOnWhatsApp.delete(phone)
      const booked = await bookGuest(addDays(today, 80), { phone, email: 'ada.hooks@example.com' })
      await sendDue(deps)
      const rows = await rowsOf(booked.id)
      waId = rows.find((r) => r.channel === 'whatsapp')?.providerMessageId ?? ''
      emailId = rows.find((r) => r.channel === 'email')?.providerMessageId ?? ''
      const smsPhone = freshPhone()
      t.whatsapp.notOnWhatsApp.add(smsPhone)
      const viaSms = await bookGuest(addDays(today, 81), { phone: smsPhone })
      await sendDue(deps)
      smsId = (await rowsOf(viaSms.id)).find((r) => r.channel === 'sms')?.providerMessageId ?? ''
    })
    const statusOf = async (channel: 'whatsapp' | 'email' | 'sms', id: string) =>
      (
        await t.db
          .select()
          .from(guestMessages)
          .where(and(eq(guestMessages.channel, channel), eq(guestMessages.providerMessageId, id)))
      )[0]

    it('moves a WhatsApp message to delivered then read; a bad signature changes nothing', async () => {
      const body = (status: string) =>
        JSON.stringify({
          entry: [{ changes: [{ value: { statuses: [{ id: waId, status }] } }] }],
        })
      expect((await meta(body('delivered'), 'wrong-secret')).status).toBe(401)
      expect((await statusOf('whatsapp', waId))?.status).toBe('sent')
      expect((await meta(body('read'))).status).toBe(200)
      expect((await meta(body('delivered'))).status).toBe(200)
      expect(await statusOf('whatsapp', waId)).toMatchObject({ status: 'read' })
      // Someone else's id, or none we know: ignored.
      const unknown = JSON.stringify({
        entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.unknown', status: 'read' }] } }] }],
      })
      expect((await meta(unknown)).status).toBe(200)
      const verify = await t.app.request(
        '/webhooks/messages/whatsapp?hub.mode=subscribe&hub.verify_token=test-meta-verify&hub.challenge=42',
      )
      expect(await verify.text()).toBe('42')
    })

    it('checks Resend’s Svix signature and records a bounce', async () => {
      const body = JSON.stringify({ type: 'email.bounced', data: { email_id: emailId } })
      const id = 'msg_2x'
      const timestamp = String(Math.floor(Date.now() / 1000))
      const key = Buffer.from('test-resend-secret')
      const signature = createHmac('sha256', key)
        .update(`${id}.${timestamp}.${body}`)
        .digest('base64')
      const post = (sig: string, stamp = timestamp) =>
        t.app.request('/webhooks/messages/resend', {
          method: 'POST',
          headers: { 'svix-id': id, 'svix-timestamp': stamp, 'svix-signature': sig },
          body,
        })
      expect((await post('v1,bm9wZQ==')).status).toBe(401)
      expect((await post(`v1,${signature}`, '1000')).status).toBe(401)
      expect((await post(`v1,${signature}`)).status).toBe(200)
      expect(await statusOf('email', emailId)).toMatchObject({
        status: 'failed',
        reason: 'Email bounced',
      })
    })

    it('checks ZeptoMail’s producer-signature; delivered then opened, a repeat changes nothing', async () => {
      const booked = await bookGuest(addDays(today, 82), { email: 'ada.zepto@example.com' })
      await sendDue(deps)
      const id = (await rowsOf(booked.id)).find((r) => r.channel === 'email')?.providerMessageId
      if (!id) throw new Error('no email')
      const event = (name: string) =>
        JSON.stringify({
          event_name: [name],
          event_message: [{ request_id: id, event_data: [{ object: name, details: [{}] }] }],
          webhook_request_id: 'wh-1',
        })
      const post = (body: string, key = 'test-zeptomail-key', ts = Date.now()) => {
        const s = encodeURIComponent(createHmac('sha256', key).update(body).digest('base64'))
        return t.app.request('/webhooks/messages/zeptomail', {
          method: 'POST',
          headers: { 'producer-signature': `ts=${ts}; s=${s}; s-algorithm=HmacSHA256` },
          body,
        })
      }
      expect((await post(event('email_delivered'), 'wrong-key')).status).toBe(401)
      expect(
        (await post(event('email_delivered'), undefined, Date.now() - 10 * 60_000)).status,
      ).toBe(401)
      expect((await statusOf('email', id))?.status).toBe('sent')
      expect((await post(event('email_delivered'))).status).toBe(200)
      const delivered = await statusOf('email', id)
      expect(delivered?.status).toBe('delivered')
      expect((await post(event('email_delivered'))).status).toBe(200)
      expect((await statusOf('email', id))?.deliveredAt).toEqual(delivered?.deliveredAt)
      // A late hard bounce can't move a delivered message back; the open moves it on.
      expect((await post(event('hardbounce'))).status).toBe(200)
      expect((await post(event('email_open'))).status).toBe(200)
      expect((await post(event('email_open'))).status).toBe(200)
      expect((await statusOf('email', id))?.status).toBe('read')
    })

    it('records a ZeptoMail hard bounce as Email bounced', async () => {
      const booked = await bookGuest(addDays(today, 83), { email: 'ada.bounce@example.com' })
      await sendDue(deps)
      const id = (await rowsOf(booked.id)).find((r) => r.channel === 'email')?.providerMessageId
      const body = JSON.stringify({
        event_name: ['hardbounce'],
        event_message: [
          {
            request_id: id,
            event_data: [{ object: 'hardbounce', details: [{ reason: 'Mailbox does not exist' }] }],
          },
        ],
      })
      const s = encodeURIComponent(
        createHmac('sha256', 'test-zeptomail-key').update(body).digest('base64'),
      )
      const posted = await t.app.request('/webhooks/messages/zeptomail', {
        method: 'POST',
        headers: { 'producer-signature': `ts=${Date.now()};s=${s};s-algorithm=HmacSHA256` },
        body,
      })
      expect(posted.status).toBe(200)
      expect(await statusOf('email', id ?? '')).toMatchObject({
        status: 'failed',
        reason: 'Email bounced',
      })
    })

    it('maps each message in a ZeptoMail batch from its own object: a bounce and an open', async () => {
      const ids: string[] = []
      for (const [i, address] of ['ada.batch1@example.com', 'ada.batch2@example.com'].entries()) {
        const booked = await bookGuest(addDays(today, 84 + i), { email: address })
        await sendDue(deps)
        ids.push(
          (await rowsOf(booked.id)).find((r) => r.channel === 'email')?.providerMessageId ?? '',
        )
      }
      const body = JSON.stringify({
        event_name: ['hardbounce', 'email_open'],
        event_message: [
          {
            request_id: ids[0],
            event_data: [{ object: 'hardbounce', details: [{ reason: 'No such user' }] }],
          },
          { request_id: ids[1], event_data: [{ object: 'email_open', details: [{}] }] },
        ],
      })
      const s = encodeURIComponent(
        createHmac('sha256', 'test-zeptomail-key').update(body).digest('base64'),
      )
      const posted = await t.app.request('/webhooks/messages/zeptomail', {
        method: 'POST',
        headers: { 'producer-signature': `ts=${Date.now()}; s=${s}; s-algorithm=HmacSHA256` },
        body,
      })
      expect(posted.status).toBe(200)
      expect(await statusOf('email', ids[0] ?? '')).toMatchObject({
        status: 'failed',
        reason: 'Email bounced',
      })
      expect((await statusOf('email', ids[1] ?? ''))?.status).toBe('read')
    })

    it('checks Termii’s signature and records "Number not reachable"', async () => {
      const body = JSON.stringify({ message_id: smsId, status: 'Message Failed', type: 'sms' })
      const sign = (secret: string) => createHmac('sha512', secret).update(body).digest('hex')
      const post = (sig: string) =>
        t.app.request('/webhooks/messages/termii', {
          method: 'POST',
          headers: { 'x-termii-signature': sig },
          body,
        })
      expect((await post(sign('wrong'))).status).toBe(401)
      expect((await post(sign('test-termii-secret'))).status).toBe(200)
      expect(await statusOf('sms', smsId)).toMatchObject({
        status: 'failed',
        reason: 'Number not reachable',
      })
    })

    it('opts out on a Termii STOP only for the groups whose sender ID sent to that number', async () => {
      const row = await statusOf('sms', smsId)
      if (!row?.recipient) throw new Error('no sms')
      const optedOut = async () =>
        (await t.db.select().from(guests).where(eq(guests.id, row.guestId)))[0]
          ?.reviewRequestsOptedOutAt
      const inbound = (receiver: string) =>
        JSON.stringify({
          type: 'inbound',
          status: 'Received',
          // As Termii may send it: no +, with spaces.
          sender: row.recipient?.slice(1).replace(/(\d{3})(\d{3})/, '$1 $2 '),
          receiver,
          message: ' STOP ',
        })
      const post = (body: string) =>
        t.app.request('/webhooks/messages/termii', {
          method: 'POST',
          headers: {
            'x-termii-signature': createHmac('sha512', 'test-termii-secret')
              .update(body)
              .digest('hex'),
          },
          body,
        })
      expect((await post(inbound('OtherHotel'))).status).toBe(200)
      expect(await optedOut()).toBeNull()
      expect((await post(inbound('KoraVI'))).status).toBe(200)
      expect(await optedOut()).toBeTruthy()
    })
  })

  describe('the log', () => {
    it('masks recipients, filters and searches; the desk sends a failed one again, audited', async () => {
      // A read-only reader (finance) sees it but may not send it again.
      const finance = await person(t, k.orgId, 'Funmi Finance', 'finance')
      await limitTo(t, k.owner, finance, [k.vi.id])
      const seen = await log(finance.cookie, { status: 'failed', channel: 'sms' })
      expect(seen.status).toBe(200)
      expect(seen.data.items.every((r) => !r.canResend)).toBe(true)
      expect(
        (
          await t.rpc(finance.cookie, 'guestMessages/resend', {
            propertyId: k.vi.id,
            id: seen.data.items[0]?.id,
          })
        ).status,
      ).toBe(403)
      const failed = await log(k.frontDesk.cookie, { status: 'failed', channel: 'sms' })
      expect(failed.status).toBe(200)
      const row = failed.data.items.find(
        (r) => r.reason === 'Number not reachable',
      ) as GuestMessageRow
      expect(row).toMatchObject({
        status: 'failed',
        reason: 'Number not reachable',
        canResend: true,
      })
      expect(row.recipient).toMatch(/^\+234 803 ••• \d{4}$/)
      const all = await log(k.frontDesk.cookie)
      expect(JSON.stringify(all.data)).not.toMatch(/\+23480355\d{5}/)
      expect(JSON.stringify(all.data)).not.toContain('ada.hooks@example.com')
      expect(all.data.items.some((r) => r.recipient === 'a•••@example.com')).toBe(true)
      const found = await log(k.frontDesk.cookie, { search: row.reservationNumber })
      expect(found.data.items.every((r) => r.reservationNumber === row.reservationNumber)).toBe(
        true,
      )

      const resent = await t.rpc<GuestMessageRow>(k.frontDesk.cookie, 'guestMessages/resend', {
        propertyId: k.vi.id,
        id: row.id,
      })
      expect(resent.data).toMatchObject({ status: 'queued', canResend: false })
      const [event] = await auditFor(t, k.orgId, 'guest_message.resent', row.id)
      expect(event).toMatchObject({
        actorName: 'Chiamaka Eze',
        before: { status: 'failed', reason: 'Number not reachable' },
      })
      const twice = await t.rpc(k.frontDesk.cookie, 'guestMessages/resend', {
        propertyId: k.vi.id,
        id: row.id,
      })
      expect(twice.status).toBe(409)
      await sendDue(deps)
      expect(
        (await log(k.frontDesk.cookie, { reservationId: row.reservationId })).data.items,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ id: row.id, status: 'sent' })]))
    })

    it('sends a resent email under a new idempotency key, so Resend doesn’t drop it', async () => {
      const booked = await bookGuest(addDays(today, 85), { email: 'ada.again@example.com' })
      await sendDue(deps)
      const [row] = await rowsOf(booked.id)
      if (!row) throw new Error('no message')
      await t.db
        .update(guestMessages)
        .set({ status: 'failed', reason: 'Email bounced' })
        .where(eq(guestMessages.id, row.id))
      const resent = await t.rpc(k.frontDesk.cookie, 'guestMessages/resend', {
        propertyId: k.vi.id,
        id: row.id,
      })
      expect(resent.status).toBe(200)
      await sendDue(deps)
      const keys = t.email.sent
        .filter((m) => m.to === 'ada.again@example.com')
        .map((m) => m.idempotencyKey)
      expect(keys).toEqual([row.id, `${row.id}:resend-1`])
    })

    it('shows another group and an Ikeja-only member nothing of Victoria Island', async () => {
      expect((await log(k.other.cookie)).status).toBe(404)
      expect((await log(ikejaGm.cookie)).status).toBe(404)
      const [any] = (await log(k.frontDesk.cookie)).data.items
      const resend = await t.rpc(k.other.cookie, 'guestMessages/resend', {
        propertyId: k.otherHotel.id,
        id: any?.id,
      })
      expect(resend.status).toBe(404)
      const ikeja = await log(ikejaGm.cookie, { propertyId: k.ikeja.id })
      expect(ikeja.data.items).toHaveLength(0)
    })

    it('keeps texts and recipients 12 months, then only kind, channel, status and dates', async () => {
      const booked = await bookGuest(addDays(today, 90), { email: 'ada.old@example.com' })
      await sendDue(deps)
      const [row] = await rowsOf(booked.id)
      if (!row) throw new Error('no message')
      await t.db
        .update(guestMessages)
        .set({ createdAt: sql`now() - interval '13 months'`, status: 'failed' })
        .where(eq(guestMessages.id, row.id))
      expect(await redactOld(t.db)).toBeGreaterThanOrEqual(1)
      const [after] = await rowsOf(booked.id)
      expect(after).toMatchObject({
        recipient: null,
        body: null,
        subject: null,
        kind: 'confirmation',
      })
      expect(await redactOld(t.db)).toBe(0)
      const listed = (await log(k.frontDesk.cookie, { reservationId: booked.id })).data.items[0]
      expect(listed).toMatchObject({ recipient: null, canResend: false })
    })
  })
})
