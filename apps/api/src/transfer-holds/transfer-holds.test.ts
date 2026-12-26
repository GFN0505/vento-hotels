// Pay by transfer against the test database (decision 0055, spec:
// docs/specs/stage-6-pay-by-transfer.md): the setting needs an account to show; with no Paystack
// the site holds the booking for a transfer (rooms booked through the normal locks, never past rooms
// left), tells the guest how to pay, and lets them say they've paid; the desk lists it, and only
// someone with Take payment on their open shift confirms it, which records the transfer on Folio A,
// confirms the booking and is an exception on the owner's report; an unpaid hold is released by the
// job (nights back, the guest told), and a confirm racing the release never leaves both.
import {
  addDays,
  type BookingSiteSettings,
  type ConfirmedTransfer,
  calendarDateIn,
  formatNaira,
  newId,
  type ReservationDetail,
  type SiteBooking,
  type SiteConfirmed,
  type SiteRooms,
  TRANSFER_RELEASE_REASON,
  type Transfers,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { folioPostings, paymentConfirmations, payments } from '../db/schema/folios.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { notifications } from '../db/schema/notifications.ts'
import { reservations, roomTypeInventory, stays } from '../db/schema/reservations.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { switchFeature } from '../features/switches.ts'
import { folioOf, type KoraFolios, koraFolios, openShift, take } from '../folios/testing.ts'
import { sendDue } from '../guest-messages/send.ts'
import { describe as describeException } from '../owner-report/words.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { releaseDueTransferHolds, releaseTransferHold } from './release.ts'

const url = process.env.TEST_DATABASE_URL
type Answer<T> = { status: number; body: T & { message?: string; code?: string } }
const HOUR = 60 * 60 * 1000

describe.skipIf(!url)('pay by transfer', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 10 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaOnly: Person
  const slug = `kora-tr-${newId().slice(-8)}`
  const today = calendarDateIn('Africa/Lagos')
  const day = (n: number) => addDays(today, n)
  let address = 1
  // Each booking on its own night unless a test picks dates: the Deluxe Kings never run out.
  let night = 100

  async function post<T>(path: string, body: unknown = {}): Promise<Answer<T>> {
    // A new address each time: the site's per-address limits aren't what these tests are about.
    const response = await t.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${address++}` },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  async function get<T>(path: string): Promise<Answer<T>> {
    const response = await t.app.request(path, { headers: { 'x-forwarded-for': '10.1.1.1' } })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  const setPayment = (cookie: string, input: Record<string, unknown>) =>
    t.rpc<BookingSiteSettings & { data?: { code?: string } }>(cookie, 'bookingSite/setPayment', {
      propertyId: k.vi.id,
      ...input,
    })
  const confirm = (input: Record<string, unknown> = {}) => {
    const arrival = day(night)
    night += 2
    return post<SiteConfirmed>(`/api/book/${slug}/confirm`, {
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
      lastName: 'Okafor',
      phone: '0809 552 1184',
      email: 'ada.okafor@example.com',
      ...input,
    })
  }
  const book = async (input: Record<string, unknown> = {}) => {
    const done = await confirm(input)
    if (done.status !== 200) throw new Error(`booking failed: ${done.body.message}`)
    const [reservation] = await t.db
      .select()
      .from(reservations)
      .where(
        and(eq(reservations.organizationId, k.orgId), eq(reservations.number, done.body.number)),
      )
    const [hold] = await t.db
      .select()
      .from(transferHolds)
      .where(eq(transferHolds.reservationId, reservation?.id ?? newId()))
    if (!reservation || !hold) throw new Error('no hold')
    return { done: done.body, reservation, hold }
  }
  const holdNow = async (id: string) =>
    (await t.db.select().from(transferHolds).where(eq(transferHolds.id, id)))[0]
  const statusOf = async (id: string) =>
    (await t.db.select().from(reservations).where(eq(reservations.id, id)))[0]?.status
  const bookedOn = async (date: string) =>
    (
      await t.db
        .select({ booked: roomTypeInventory.booked })
        .from(roomTypeInventory)
        .where(
          and(eq(roomTypeInventory.roomTypeId, k.types.dlk.id), eq(roomTypeInventory.date, date)),
        )
    )[0]?.booked ?? 0
  const messagesOf = (reservationId: string) =>
    t.db.select().from(guestMessages).where(eq(guestMessages.reservationId, reservationId))
  const confirmTransfer = (cookie: string, holdId: string, input: Record<string, unknown> = {}) =>
    t.rpc<ConfirmedTransfer & { data?: { code?: string } }>(cookie, 'bookingTransfers/confirm', {
      holdId,
      idempotencyKey: newId(),
      reference: `000013${newId().replace(/\D/g, '').slice(-14)}`,
      seenInBank: true,
      ...input,
    })
  const list = (cookie: string, propertyId = k.vi.id) =>
    t.rpc<Transfers>(cookie, 'bookingTransfers/list', { propertyId, page: 1, pageSize: 50 })

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const feature of ['guests_sales', 'booking_engine']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const saved = await t.rpc<{ message?: string }>(k.gm.cookie, 'bookingSite/save', {
      propertyId: k.vi.id,
      on: true,
      slug,
      cancellationText: 'Free cancellation up to 48 hours before arrival.',
      phone: '0803 456 7890',
      whatsapp: '0803 456 7891',
      roomTypes: [],
    })
    if (saved.status !== 200) throw new Error(`site failed: ${saved.data.message}`)
    // The hotel sends booking confirmations (off until a hotel switches them on).
    const templates = await t.rpc<{ templates: Record<string, unknown>[] }>(
      k.owner.cookie,
      'guestMessages/settings',
      { propertyId: k.vi.id },
    )
    const current = templates.data.templates.find((tpl) => tpl.kind === 'confirmation')
    const on = await t.rpc<{ message?: string }>(k.owner.cookie, 'guestMessages/saveTemplate', {
      propertyId: k.vi.id,
      kind: 'confirmation',
      on: true,
      emailSubject: current?.emailSubject,
      emailText: current?.emailText,
      smsText: current?.smsText,
    })
    if (on.status !== 200) throw new Error(`template failed: ${on.data.message}`)
    ikejaOnly = await person(t, k.orgId, 'Bola Ade', 'revenue_manager')
    await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
    await openShift(t, k, k.frontDesk)
  }, 180_000)

  describe('settings', () => {
    it('asks for a deposit only with Paystack or transfers on, and audits the account guests see', async () => {
      const refused = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'first_night',
      })
      expect(refused.status).toBe(409)
      expect(refused.data).toMatchObject({ data: { code: 'PAYSTACK_NEEDED' } })
      const unknown = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'first_night',
        transferOn: true,
        transferAccountId: newId(),
      })
      expect(unknown.status).toBe(409)
      expect(unknown.data).toMatchObject({ data: { code: 'TRANSFER_ACCOUNT_NEEDED' } })
      const ikeja = await setPayment(ikejaOnly.cookie, { payment: 'full', transferOn: true })
      expect(ikeja.status).toBe(404)
      const before = t.email.sent.length
      const saved = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'first_night',
        transferOn: true,
        transferHoldMinutes: 120,
      })
      expect(saved.status).toBe(200)
      expect(saved.data.transfer).toMatchObject({
        on: true,
        accountId: null,
        holdMinutes: 120,
        shown: 'Zenith Bank · 0123454471 · Kora Hospitality Ltd',
        blocked: null,
      })
      const [set] = await auditFor(t, k.orgId, 'booking_site.transfer_account_set')
      expect(set).toMatchObject({
        actorName: 'Tunde Bello',
        after: { account: 'Zenith Bank ••••4471', exception: 'setup_changed', liveProperty: true },
      })
      // A live hotel: the owners are told at once which account guests now pay into.
      expect(
        t.email.sent.slice(before).some((m) => /Guest transfer account changed/.test(m.subject)),
      ).toBe(true)
      const odd = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'first_night',
        transferOn: true,
        transferHoldMinutes: 45,
      })
      expect(odd.status).toBe(400)
    })

    it('quotes the deposit by transfer with no fee and the hold time', async () => {
      const found = await get<SiteRooms>(
        `/api/book/${slug}/rooms?arrival=${day(20)}&departure=${day(22)}&adults=2&children=0`,
      )
      const bar = found.body.roomTypes
        .find((r) => r.roomTypeId === k.types.dlk.id)
        ?.plans.find((p) => p.ratePlanId === k.bar.id)
      expect(bar?.byRooms[0]?.pay).toMatchObject({
        rail: 'transfer',
        kind: 'deposit',
        now: '150000.00',
        fee: '0.00',
        charge: '150000.00',
        later: '150000.00',
        holdText: '2 hours',
      })
    })
  })

  describe('the hold', () => {
    it('books the nights, holds them for 2 hours and tells the guest how to pay, not that it is confirmed', async () => {
      const arrival = day(20)
      const bookedBefore = await bookedOn(arrival)
      const startedAt = Date.now()
      const { done, reservation, hold } = await book({ arrival, departure: day(22) })
      expect(reservation.status).toBe('confirmed')
      expect(reservation.depositDue).toBe('150000.00')
      expect(await bookedOn(arrival)).toBe(bookedBefore + 1)
      expect(hold).toMatchObject({
        status: 'awaiting',
        source: 'booking_site',
        kind: 'deposit',
        amount: '150000.00',
        bankAccountId: k.zenith.id,
        accountNumber: '0123454471',
      })
      expect(Math.abs(hold.holdUntil.getTime() - (startedAt + 2 * HOUR))).toBeLessThan(60_000)
      expect(done.checkoutUrl).toBeNull()
      expect(done.transfer).toMatchObject({
        status: 'awaiting',
        amountText: '₦150,000',
        reference: done.number,
        account: { bankName: 'Zenith Bank', accountNumber: '0123454471' },
      })
      expect(done.transfer?.whatsAppUrl).toMatch(/^https:\/\/wa\.me\/2348034567891\?text=/)
      expect(decodeURIComponent(done.transfer?.whatsAppUrl ?? '')).toContain(done.number)
      // Paystack's checks never see it: the site booking asks nothing of Paystack.
      const [site] = await t.db
        .select()
        .from(siteBookings)
        .where(eq(siteBookings.reservationId, reservation.id))
      expect(site?.paymentStatus).toBeNull()
      const kinds = (await messagesOf(reservation.id)).map((m) => `${m.kind}:${m.channel}`).sort()
      expect(kinds).toEqual(['transfer_instructions:email', 'transfer_instructions:sms'])
      const [created] = await auditFor(t, k.orgId, 'transfer_hold.created')
      expect(created).toMatchObject({
        actorName: 'Booking site',
        after: {
          reservationNumber: done.number,
          amount: '150000.00',
          account: 'Zenith Bank ••••4471',
        },
      })
    })

    it('sends how to pay through the stand-in providers, with the account, amount and description', async () => {
      const { done } = await book({ phone: '0809 552 2001', email: 'ngozi@example.com' })
      await sendDue({ db: t.db, messages: t.messages })
      const sms = t.sms.sent.findLast((m) => m.to === '+2348095522001')
      expect(sms?.text).toContain('Zenith Bank · 0123454471 · Kora Hospitality Ltd')
      expect(sms?.text).toContain('₦150,000')
      expect(sms?.text).toContain(`Use ${done.number} as the description`)
      const email = t.email.lastTo('ngozi@example.com')
      expect(email?.subject).toContain(`keep booking ${done.number}`)
      expect(email?.text).toContain(`Use ${done.number} as your transfer description.`)
    })

    it('never sells past rooms left when guests race for the last rooms', async () => {
      const arrival = day(60)
      const search = await get<SiteRooms>(
        `/api/book/${slug}/rooms?arrival=${arrival}&departure=${addDays(arrival, 1)}&adults=2&children=0`,
      )
      const left = search.body.roomTypes.find((r) => r.roomTypeId === k.types.dlk.id)?.left ?? 0
      expect(left).toBeGreaterThan(0)
      const tries = await Promise.all(
        Array.from({ length: left + 3 }, (_, i) =>
          confirm({ arrival, departure: addDays(arrival, 1), phone: `0809 553 ${1000 + i}` }),
        ),
      )
      const won = tries.filter((r) => r.status === 200)
      expect(won).toHaveLength(left)
      expect(tries.filter((r) => r.status === 409).every((r) => r.body.code === 'SOLD_OUT')).toBe(
        true,
      )
      const holds = await t.db
        .select({ n: sql<number>`count(*)::int` })
        .from(transferHolds)
        .innerJoin(reservations, eq(reservations.id, transferHolds.reservationId))
        .where(and(eq(reservations.propertyId, k.vi.id), eq(reservations.arrival, arrival)))
      expect(holds[0]?.n).toBe(left)
    })
  })

  describe("I've paid", () => {
    it('tells the desk once, puts the booking first on the list and keeps it an hour past its time', async () => {
      const first = await book({ phone: '0809 552 3001' })
      const second = await book({ phone: '0809 552 3002' })
      const paid = await post<SiteBooking>(`/api/book/manage/${second.done.manageToken}/paid`)
      expect(paid.status).toBe(200)
      expect(paid.body.transfer?.saidPaidAt).not.toBeNull()
      await post(`/api/book/manage/${second.done.manageToken}/paid`)
      const notices = await t.db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.kind, 'transfer_said_paid'),
            sql`${notifications.subject}->>'holdId' = ${second.hold.id}`,
          ),
        )
      expect(notices.length).toBeGreaterThan(0)
      expect(new Set(notices.map((n) => n.memberId)).size).toBe(notices.length)
      const held = await holdNow(second.hold.id)
      expect(held?.saidPaidCount).toBe(1)
      const listed = await list(k.frontDesk.cookie)
      expect(listed.status).toBe(200)
      const ids = listed.data.items.map((row) => row.holdId)
      expect(ids.indexOf(second.hold.id)).toBeLessThan(ids.indexOf(first.hold.id))
      expect(listed.data.canConfirm).toBe(true)
      // Past its two hours but within the hour after "I've paid": still held.
      const at = new Date((held?.saidPaidAt?.getTime() ?? Date.now()) + 30 * 60 * 1000)
      const late = new Date(Math.max(at.getTime(), second.hold.holdUntil.getTime() + 60_000))
      if (late.getTime() < (held?.saidPaidAt?.getTime() ?? 0) + HOUR) {
        expect(await releaseTransferHold(t.db, second.hold, late)).toBe('not_due')
      }
      const [said] = await auditFor(t, k.orgId, 'transfer_hold.guest_said_paid')
      expect(said).toMatchObject({
        actorName: 'Guest',
        after: { reservationNumber: second.done.number },
      })
    })
  })

  it('limits "I\'ve paid" to 5 presses an hour from one address', async () => {
    const { done, hold } = await book({ phone: '0809 552 3101' })
    const limited = createTestApp(url ?? '', { rateLimit: true })
    try {
      const answers: number[] = []
      for (let i = 0; i < 6; i++) {
        const response = await limited.app.request(`/api/book/manage/${done.manageToken}/paid`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.0.1' },
          body: '{}',
        })
        answers.push(response.status)
      }
      expect(answers.slice(0, 5).every((status) => status === 200)).toBe(true)
      expect(answers[5]).toBe(429)
      // The two-minute gap: five presses counted as one.
      expect((await holdNow(hold.id))?.saidPaidCount).toBe(1)
    } finally {
      await limited.close()
    }
  })

  it('keeps the booking only an hour past the first "I\'ve paid", however often it\'s pressed', async () => {
    const { done, hold } = await book({ phone: '0809 552 3201' })
    expect((await post(`/api/book/manage/${done.manageToken}/paid`)).status).toBe(200)
    // 50 minutes after that first press, past the hold's own time: pressed again. The hold still
    // goes an hour after the first press (10 minutes from now), not an hour after this one.
    const now = Date.now()
    await t.db
      .update(transferHolds)
      .set({
        saidPaidAt: new Date(now - 50 * 60_000),
        lastSaidPaidAt: new Date(now - 50 * 60_000),
        holdUntil: new Date(now - 5 * 60_000),
      })
      .where(eq(transferHolds.id, hold.id))
    expect((await post(`/api/book/manage/${done.manageToken}/paid`)).status).toBe(200)
    expect((await holdNow(hold.id))?.saidPaidCount).toBe(2)
    expect(await releaseTransferHold(t.db, hold, new Date(now + 5 * 60_000))).toBe('not_due')
    expect(await releaseTransferHold(t.db, hold, new Date(now + 15 * 60_000))).toBe('released')
  })

  describe('scoping and permission', () => {
    it('lists only the hotels a person works at, never another group', async () => {
      expect((await list(ikejaOnly.cookie)).status).toBe(404)
      const outsider = await list(k.other.cookie)
      expect([403, 404]).toContain(outsider.status)
      const ikeja = await list(k.owner.cookie, k.ikeja.id)
      expect(ikeja.data.items).toHaveLength(0)
    })

    it("needs Take payment to confirm, and another group's or hotel's hold is not found", async () => {
      const { hold } = await book({ phone: '0809 552 4001' })
      const sade = await confirmTransfer(k.sade.cookie, hold.id)
      expect(sade.status).toBe(403)
      const outsider = await confirmTransfer(k.other.cookie, hold.id)
      expect([403, 404]).toContain(outsider.status)
      expect((await holdNow(hold.id))?.status).toBe('awaiting')
    })

    it('needs the person’s own open shift, as any desk payment', async () => {
      const { hold } = await book({ phone: '0809 552 4002' })
      const gm = await confirmTransfer(k.gm.cookie, hold.id)
      expect(gm.status).toBe(409)
      expect((await holdNow(hold.id))?.status).toBe('awaiting')
    })
  })

  describe('confirm', () => {
    it('records the transfer on Folio A, confirms the booking, queues the confirmation and is on the owner’s report', async () => {
      const { done, reservation, hold } = await book({ phone: '0809 552 5001' })
      const key = newId()
      const answer = await confirmTransfer(k.frontDesk.cookie, hold.id, {
        idempotencyKey: key,
        reference: '000013261225101500001234',
        senderName: 'ADA OKAFOR',
      })
      expect(answer.status).toBe(200)
      expect(answer.data).toMatchObject({ number: done.number, amount: '150000.00' })
      const [payment] = await t.db
        .select()
        .from(payments)
        .where(eq(payments.id, answer.data.paymentId))
      expect(payment).toMatchObject({
        method: 'bank_transfer',
        direction: 'in',
        amount: '150000.00',
        amountNgn: '150000.00',
        currency: 'NGN',
        bankAccountId: k.zenith.id,
        deposit: true,
        byName: 'Chiamaka Eze',
        reference: '000013261225101500001234',
      })
      expect(payment?.shiftId).not.toBeNull()
      const [posting] = await t.db
        .select()
        .from(folioPostings)
        .where(eq(folioPostings.paymentId, answer.data.paymentId))
      expect(posting?.gross).toBe('-150000.00')
      expect(await holdNow(hold.id)).toMatchObject({
        status: 'confirmed',
        paymentId: answer.data.paymentId,
        confirmedByName: 'Chiamaka Eze',
      })
      expect(await statusOf(reservation.id)).toBe('confirmed')
      const kinds = (await messagesOf(reservation.id)).map((m) => m.kind)
      expect(kinds).toContain('confirmation')
      const [event] = await auditFor(t, k.orgId, 'transfer_hold.confirmed')
      expect(event).toMatchObject({
        actorName: 'Chiamaka Eze',
        after: {
          reservationNumber: done.number,
          amount: '150000.00',
          account: 'Zenith Bank ••••4471',
          seenInBank: true,
          exception: 'booking_transfer_confirmed',
          liveProperty: true,
        },
      })
      const line = describeException('booking_transfer_confirmed', {
        id: newId(),
        action: 'transfer_hold.confirmed',
        actorName: 'Chiamaka Eze',
        reason: null,
        after: event?.after as Record<string, unknown>,
        createdAt: new Date(),
        approverName: null,
        reservationId: reservation.id,
        drawerName: null,
      })
      expect(line.title).toContain('seen in Zenith Bank ••••4471')
      expect(line.amount).toBe('150000.00')
      // The same key again: the same answer, nothing recorded twice.
      const again = await confirmTransfer(k.frontDesk.cookie, hold.id, {
        idempotencyKey: key,
        reference: '000013261225101500001234',
        senderName: 'ADA OKAFOR',
      })
      expect(again.data.paymentId).toBe(answer.data.paymentId)
      const paid = await t.db
        .select()
        .from(payments)
        .where(eq(payments.reference, '000013261225101500001234'))
      expect(paid).toHaveLength(1)
      // Confirmed already: a second person is told so.
      const twice = await confirmTransfer(k.frontDesk.cookie, hold.id)
      expect(twice.data).toMatchObject({ data: { code: 'TRANSFER_CONFIRMED' } })
      const view = await get<SiteBooking>(`/api/book/manage/${done.manageToken}`)
      expect(view.body.transfer).toMatchObject({ status: 'confirmed', whatsAppUrl: null })
    })

    it('is final when the owner confirms it, and waits for a second check when the desk does (0041)', async () => {
      await openShift(t, k, k.owner, k.desk2.id)
      const confirmationsOf = (paymentId: string) =>
        t.db
          .select()
          .from(paymentConfirmations)
          .where(eq(paymentConfirmations.paymentId, paymentId))
      const byOwner = await book({ phone: '0809 552 5061' })
      const key = newId()
      const input = { idempotencyKey: key, reference: '000013261225101500009961' }
      const answer = await confirmTransfer(k.owner.cookie, byOwner.hold.id, input)
      expect(answer.status).toBe(200)
      // A retry never confirms or lists it twice.
      expect((await confirmTransfer(k.owner.cookie, byOwner.hold.id, input)).status).toBe(200)
      expect(await confirmationsOf(answer.data.paymentId)).toHaveLength(1)
      const listed = await auditFor(t, k.orgId, 'approval.self_approved', answer.data.paymentId)
      expect(listed).toHaveLength(1)
      const [stay] = await t.db
        .select({ id: stays.id })
        .from(stays)
        .where(eq(stays.reservationId, byOwner.reservation.id))
      const folio = await folioOf(t, k.owner, stay?.id ?? '')
      expect(folio.data.folios.flatMap((f) => f.unconfirmed)).toEqual([])

      const byDesk = await book({ phone: '0809 552 5062' })
      const desk = await confirmTransfer(k.frontDesk.cookie, byDesk.hold.id)
      expect(desk.status).toBe(200)
      expect(await confirmationsOf(desk.data.paymentId)).toHaveLength(0)
    })

    it('refuses a session reference already used, so one credit never confirms two bookings', async () => {
      const a = await book({ phone: '0809 552 5101' })
      const b = await book({ phone: '0809 552 5102' })
      const reference = `000013${newId().replace(/\D/g, '').slice(-14)}`
      expect((await confirmTransfer(k.frontDesk.cookie, a.hold.id, { reference })).status).toBe(200)
      const reused = await confirmTransfer(k.frontDesk.cookie, b.hold.id, { reference })
      expect(reused.status).toBe(409)
      expect((await holdNow(b.hold.id))?.status).toBe('awaiting')
    })
    it('refuses to confirm a hold the desk already took the deposit for', async () => {
      const { reservation, hold } = await book({ phone: '0809 552 5201' })
      const [stay] = await t.db.select().from(stays).where(eq(stays.reservationId, reservation.id))
      const taken = await take(
        t,
        k.frontDesk,
        stay?.id ?? '',
        [{ method: 'cash', amount: hold.amount }],
        {
          propertyId: k.vi.id,
        },
      )
      expect(taken.status).toBe(200)
      const refused = await confirmTransfer(k.frontDesk.cookie, hold.id)
      expect(refused.data).toMatchObject({ data: { code: 'TRANSFER_ENDED' } })
      // The job ends it quietly at its time: covered, never cancelled.
      expect(
        await releaseTransferHold(t.db, hold, new Date(hold.holdUntil.getTime() + 60_000)),
      ).toBe('ended')
      expect(await statusOf(reservation.id)).toBe('confirmed')
    })
  })

  describe('release', () => {
    it('releases an unpaid hold after its time through the cancel service, once, and tells the guest', async () => {
      const { reservation, hold } = await book({
        arrival: day(30),
        departure: day(31),
        phone: '0809 552 6001',
      })
      const booked = await bookedOn(day(30))
      expect(
        await releaseTransferHold(t.db, hold, new Date(hold.holdUntil.getTime() - 60_000)),
      ).toBe('not_due')
      const after = new Date(hold.holdUntil.getTime() + 60_000)
      const pass = await releaseDueTransferHolds(t.db, after)
      expect(pass.released).toBeGreaterThanOrEqual(1)
      expect(await statusOf(reservation.id)).toBe('cancelled')
      expect(await bookedOn(day(30))).toBe(booked - 1)
      expect(await holdNow(hold.id)).toMatchObject({ status: 'released' })
      const [row] = await t.db
        .select()
        .from(reservations)
        .where(eq(reservations.id, reservation.id))
      expect(row?.endReason).toBe('deposit_not_paid')
      expect((await messagesOf(reservation.id)).map((m) => m.kind)).toContain('transfer_released')
      const [released] = await auditFor(t, k.orgId, 'transfer_hold.released')
      expect(released).toMatchObject({ actorName: 'System', reason: TRANSFER_RELEASE_REASON })
      // Again: nothing more happens.
      expect(await releaseTransferHold(t.db, hold, after)).toBe('not_due')
      expect(await bookedOn(day(30))).toBe(booked - 1)
      const late = await confirmTransfer(k.frontDesk.cookie, hold.id)
      expect(late.data).toMatchObject({ data: { code: 'TRANSFER_RELEASED' } })
    })

    it('never leaves a booking both confirmed by a transfer and released', async () => {
      for (let i = 0; i < 4; i++) {
        const { reservation, hold } = await book({
          arrival: day(40 + i),
          departure: day(41 + i),
          phone: `0809 552 70${10 + i}`,
        })
        const after = new Date(hold.holdUntil.getTime() + 60_000)
        const [confirmed, released] = await Promise.all([
          confirmTransfer(k.frontDesk.cookie, hold.id),
          releaseTransferHold(t.db, hold, after).catch(() => 'failed' as const),
        ])
        const now = await holdNow(hold.id)
        const status = await statusOf(reservation.id)
        if (confirmed.status === 200) {
          expect(now?.status).toBe('confirmed')
          expect(status).toBe('confirmed')
          expect(released).not.toBe('released')
        } else {
          expect(released).toBe('released')
          expect(now?.status).toBe('released')
          expect(status).toBe('cancelled')
          const recorded = await t.db
            .select()
            .from(payments)
            .innerJoin(folioPostings, eq(folioPostings.paymentId, payments.id))
            .where(
              sql`${folioPostings.folioId} in (select id from folios where reservation_id = ${reservation.id}::uuid)`,
            )
          expect(recorded).toHaveLength(0)
        }
      }
    })

    it('repeats the terms the guest booked on for a transfer already sent (B10)', async () => {
      const { done, reservation, hold } = await book({ phone: '0809 552 8002' })
      const manage = async () =>
        (await get<SiteBooking>(`/api/book/manage/${done.manageToken}`)).body.transfer
      expect((await manage())?.ifSent).toEqual({
        kept: '0.00',
        keptText: null,
        backText: formatNaira(hold.amount),
      })
      // Past the free time: the first night, which is what the guest transferred, is kept, and the
      // cancelled page says the same.
      await t.db
        .update(stays)
        .set({ cancellationDeadline: new Date(Date.now() - 60_000) })
        .where(eq(stays.reservationId, reservation.id))
      const kept = { kept: hold.amount, keptText: formatNaira(hold.amount), backText: null }
      expect((await manage())?.ifSent).toEqual(kept)
      // Read as free, then the deadline passed: asked again rather than cancelled at new terms.
      const cancel = `/api/book/manage/${done.manageToken}/cancel`
      expect((await post(cancel, { keeps: '0.00' })).status).toBe(409)
      const cancelled = await post<SiteBooking>(cancel, { keeps: hold.amount })
      expect(cancelled.status).toBe(200)
      expect(cancelled.body.transfer?.ifSent).toEqual(kept)
    })

    it('tells the desk about money the guest said they sent, before and after they cancel (B10)', async () => {
      const { done, reservation, hold } = await book({ phone: '0809 552 8003' })
      const saidPaid = async () =>
        (
          await t.rpc<ReservationDetail>(k.frontDesk.cookie, 'reservations/get', {
            id: reservation.id,
          })
        ).data.saidPaid
      expect(await saidPaid()).toBeNull()
      await post(`/api/book/manage/${done.manageToken}/paid`)
      expect(await saidPaid()).toMatchObject({ amount: hold.amount, split: null })
      await post(`/api/book/manage/${done.manageToken}/cancel`)
      expect((await saidPaid())?.split).toEqual({ kept: '0.00', back: hold.amount })
    })

    it("keeps nothing when the hotel cancels, and ends the hold with the desk's cancel", async () => {
      const { done, reservation, hold } = await book({ phone: '0809 552 8004' })
      await post(`/api/book/manage/${done.manageToken}/paid`)
      await t.db
        .update(stays)
        .set({ cancellationDeadline: new Date(Date.now() - 60_000) })
        .where(eq(stays.reservationId, reservation.id))
      const [stay] = await t.db.select().from(stays).where(eq(stays.reservationId, reservation.id))
      const cancelled = await t.rpc(k.gm.cookie, 'reservations/cancel', {
        idempotencyKey: newId(),
        reservationId: reservation.id,
        version: stay?.version,
        reason: 'other',
        reasonText: 'Burst pipe',
        waive: { reason: 'The hotel cancelled' },
      })
      expect(cancelled.status).toBe(200)
      expect((await holdNow(hold.id))?.status).toBe('ended')
      const seen = await get<SiteBooking>(`/api/book/manage/${done.manageToken}`)
      expect(seen.body.transfer?.ifSent.keptText).toBeNull()
    })

    it('tells Reserve free and the guarantee apart in the footer (B10)', async () => {
      const { body } = await get<{ cancellationText: string }>(`/api/book/${slug}`)
      expect(body.cancellationText).toMatch(
        /^Reserve free: cancel any time at no cost\. Guarantee your room: get it all back until 48 hours before check-in\. After that, the first night is kept\./,
      )
    })

    it('ends the hold without cancelling when the guest cancels online', async () => {
      const { done, reservation, hold } = await book({ phone: '0809 552 8001' })
      const cancelled = await post<SiteBooking>(`/api/book/manage/${done.manageToken}/cancel`)
      expect(cancelled.status).toBe(200)
      expect(await statusOf(reservation.id)).toBe('cancelled')
      expect((await holdNow(hold.id))?.status).toBe('ended')
      expect((await list(k.frontDesk.cookie)).data.items.map((r) => r.holdId)).not.toContain(
        hold.id,
      )
    })
  })
})
