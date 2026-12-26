// Paying on the booking site against the test database (spec: docs/specs/stage-4-site-payments.md):
// the setting needs the company's Paystack and the hotel in scope; the quote comes from the server
// (deposit, full, non-refundable, the fee only when the guest pays it); Confirm holds the rooms and
// makes one checkout with no shift and no person; only a verified success records, once, whichever
// of the webhook, the callback and the job comes first; an unpaid hold is released (nights back);
// money after release or after an online cancel stays as credit for the desk to refund.
import {
  addDays,
  type BookingSiteSettings,
  calendarDateIn,
  newId,
  SITE_RELEASE_REASON,
  type SiteBooking,
  type SiteConfirmed,
  type SiteRooms,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { folioPostings, payments } from '../db/schema/folios.ts'
import { notifications } from '../db/schema/notifications.ts'
import { paymentProviderConnections, paymentRequests } from '../db/schema/paystack.ts'
import { reservations } from '../db/schema/reservations.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios } from '../folios/testing.ts'
import type { JobData, JobName } from '../jobs/queue.ts'
import { checkRequest, sweepRequests } from '../paystack/checks.ts'
import { processEvent } from '../paystack/events.ts'
import {
  chargeBody,
  connect,
  depsOf,
  LIVE_KEY,
  paid,
  postWebhook,
  tokenOf,
} from '../paystack/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { releaseHold } from './release.ts'

const url = process.env.TEST_DATABASE_URL
type Answer<T> = { status: number; body: T & { message?: string; code?: string } }

describe.skipIf(!url)('paying on the booking site', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaOnly: Person
  let nrfId = ''
  const slug = `kora-pay-${newId().slice(-8)}`
  const today = calendarDateIn('Africa/Lagos')
  const day = (n: number) => addDays(today, n)
  const sent: { name: JobName; data: JobData<JobName> }[] = []

  async function post<T>(path: string, body: unknown = {}): Promise<Answer<T>> {
    const response = await t.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  async function get<T>(path: string): Promise<Answer<T>> {
    const response = await t.app.request(path, { headers: { 'x-forwarded-for': '10.0.0.9' } })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  const setPayment = (cookie: string, input: Record<string, unknown>) =>
    t.rpc<BookingSiteSettings & { data?: { code?: string } }>(cookie, 'bookingSite/setPayment', {
      propertyId: k.vi.id,
      ...input,
    })
  const rooms = (arrival: string, nights: number) =>
    get<SiteRooms>(
      `/api/book/${slug}/rooms?arrival=${arrival}&departure=${addDays(arrival, nights)}&adults=2&children=0`,
    )
  const confirm = (input: Record<string, unknown> = {}) =>
    post<SiteConfirmed>(`/api/book/${slug}/confirm`, {
      idempotencyKey: newId(),
      // These tests' guests book again on purpose.
      another: true,
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: day(20),
      departure: day(22),
      adults: 2,
      children: 0,
      rooms: 1,
      firstName: 'Ada',
      lastName: 'Okafor',
      phone: '0809 552 1184',
      ...input,
    })
  const reservationOf = async (number: string) => {
    const [row] = await t.db
      .select()
      .from(reservations)
      .where(and(eq(reservations.organizationId, k.orgId), eq(reservations.number, number)))
    if (!row) throw new Error('no reservation')
    return row
  }
  const checkoutsOf = (reservationId: string) =>
    t.db
      .select()
      .from(paymentRequests)
      .where(eq(paymentRequests.reservationId, reservationId))
      .orderBy(paymentRequests.createdAt)
  const paymentsOf = (requestIds: string[]) =>
    t.db
      .select()
      .from(payments)
      .where(
        sql`${payments.paymentRequestId} in (${sql.join(
          requestIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`,
      )
  const noticesOf = (kind: 'site_payment_received' | 'site_refund_due', reservationId: string) =>
    t.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.kind, kind),
          sql`${notifications.subject}->>'reservationId' = ${reservationId}`,
        ),
      )
  const pay = (request: { id: string }, amount: string) =>
    t.paystack.transactions.set(
      `vh_${request.id}`,
      paid({ id: request.id, kind: 'card' }, k.orgId, amount),
    )

  beforeAll(async () => {
    k = await koraFolios(t)
    await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'on', reason: 'Tests' })
    const saved = await t.rpc<{ message?: string }>(k.gm.cookie, 'bookingSite/save', {
      propertyId: k.vi.id,
      on: true,
      slug,
      cancellationText: 'Free cancellation up to 48 hours before arrival.',
      phone: '0803 456 7890',
      roomTypes: [],
    })
    if (saved.status !== 200) throw new Error(`site failed: ${saved.data.message}`)
    const nrf = await t.rpc<{ id: string; message?: string }>(k.gm.cookie, 'ratePlans/create', {
      propertyId: k.vi.id,
      name: 'Non-refundable',
      code: 'NRF',
      pricing: 'derived',
      parentId: k.bar.id,
      adjustment: { kind: 'percent', value: '-10' },
      roomTypes: Object.values(k.types).map((type) => ({ roomTypeId: type.id })),
      cancellation: { kind: 'non_refundable' },
      deposit: { kind: 'full_stay', due: { kind: 'at_booking' } },
      reason: 'Paid-up rate for the site',
    })
    if (nrf.status !== 200) throw new Error(`NRF failed: ${nrf.data.message}`)
    nrfId = nrf.data.id
    await t.rpc(k.gm.cookie, 'bookingSite/setPlan', {
      propertyId: k.vi.id,
      ratePlanId: nrfId,
      on: true,
    })
    ikejaOnly = await person(t, k.orgId, 'Bola Ade', 'revenue_manager')
    await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
    t.payments.queue = {
      async send(name, data) {
        sent.push({ name, data })
      },
    }
  }, 120_000)

  describe('settings', () => {
    it('needs the company on Paystack before asking for money, and hides non-refundable plans until then', async () => {
      const refused = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'first_night',
      })
      expect(refused.status).toBe(409)
      expect(refused.data).toMatchObject({
        message: 'Connect Paystack in Settings › Payments first.',
        data: { code: 'PAYSTACK_NEEDED' },
      })
      const read = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/get', {
        propertyId: k.vi.id,
      })
      expect(read.data).toMatchObject({
        payment: 'hotel',
        paystackBlocked: 'Connect Paystack in Settings › Payments first.',
      })
      const listed = (await rooms(day(20), 2)).body.roomTypes[0]
      expect(listed?.plans.map((p) => p.name)).not.toContain('Non-refundable')
      expect(listed?.plans[0]?.byRooms[0]?.pay).toBeNull()
    })

    it('takes a 30% deposit once connected, audited; a member limited to Ikeja gets not found', async () => {
      expect((await connect(t, k)).status).toBe(200)
      const ikeja = await setPayment(ikejaOnly.cookie, { payment: 'full' })
      expect(ikeja.status).toBe(404)
      const outsider = await setPayment(k.other.cookie, { payment: 'full' })
      expect([403, 404]).toContain(outsider.status)
      const bad = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'percent',
        depositPercent: 9,
      })
      expect(bad.status).toBe(400)
      const saved = await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'percent',
        depositPercent: 30,
      })
      expect(saved.status).toBe(200)
      expect(saved.data).toMatchObject({
        payment: 'deposit',
        depositRule: 'percent',
        depositPercent: '30',
        paystackBlocked: null,
      })
      const [event] = await auditFor(t, k.orgId, 'booking_site.payment_settings_changed')
      expect(event).toMatchObject({
        actorName: 'Tunde Bello',
        before: { payment: 'hotel', depositRule: null, depositPercent: null },
        after: { payment: 'deposit', depositRule: 'percent', depositPercent: '30.00' },
      })
    })
  })

  describe('quote', () => {
    it('asks 30% of the all-in total, rounded once, with the guest’s fee on top', async () => {
      const type = (await rooms(day(20), 2)).body.roomTypes.find(
        (r) => r.roomTypeId === k.types.dlk.id,
      )
      const bar = type?.plans.find((p) => p.ratePlanId === k.bar.id)
      const one = bar?.byRooms[0]
      expect(one?.total).toBe('300000.00')
      expect(one?.pay).toMatchObject({
        kind: 'deposit',
        now: '90000.00',
        later: '210000.00',
        nowText: '₦90,000',
        laterText: '₦210,000',
      })
      // 1.5% + ₦100, capped at ₦2,000: the guest pays the hotel's ₦90,000 plus the fee.
      expect(one?.pay?.fee).toBe('1472.09')
      expect(one?.pay?.charge).toBe('91472.09')
      expect(bar?.byRooms[1]?.pay?.now).toBe('180000.00')
    })

    it('asks the whole stay on a non-refundable plan, whatever the setting', async () => {
      const type = (await rooms(day(20), 2)).body.roomTypes.find(
        (r) => r.roomTypeId === k.types.dlk.id,
      )
      const nrf = type?.plans.find((p) => p.ratePlanId === nrfId)
      expect(nrf?.nonRefundable).toBe(true)
      expect(nrf?.byRooms[0]?.pay).toMatchObject({ kind: 'full', later: '0.00' })
      expect(nrf?.byRooms[0]?.pay?.now).toBe(nrf?.byRooms[0]?.total)
    })

    it('adds no fee when the hotel pays it, and asks the first night when set so', async () => {
      await t.db
        .update(paymentProviderConnections)
        .set({ feePayer: 'hotel' })
        .where(eq(paymentProviderConnections.organizationId, k.orgId))
      await setPayment(k.gm.cookie, { payment: 'deposit', depositRule: 'first_night' })
      const bar = (await rooms(day(20), 2)).body.roomTypes
        .find((r) => r.roomTypeId === k.types.dlk.id)
        ?.plans.find((p) => p.ratePlanId === k.bar.id)
      expect(bar?.byRooms[0]?.pay).toMatchObject({
        now: '150000.00',
        fee: '0.00',
        charge: '150000.00',
      })
      expect(bar?.byRooms[1]?.pay?.now).toBe('300000.00')
      await t.db
        .update(paymentProviderConnections)
        .set({ feePayer: 'guest' })
        .where(eq(paymentProviderConnections.organizationId, k.orgId))
      await setPayment(k.gm.cookie, {
        payment: 'deposit',
        depositRule: 'percent',
        depositPercent: 30,
      })
    })
  })

  describe('confirm and pay', () => {
    let booked: SiteConfirmed
    let reservationId = ''

    it('holds the rooms with a deposit due and one checkout on no shift, by the booking site', async () => {
      const sentBooking = await confirm()
      expect(sentBooking.status).toBe(200)
      booked = sentBooking.body
      expect(booked.checkoutUrl).toMatch(/^https:\/\/checkout\.paystack\.test\/vh_/)
      expect(booked.payment).toMatchObject({
        kind: 'deposit',
        status: 'awaiting',
        now: '90000.00',
        chargeText: '₦91,472.09',
        laterText: '₦210,000',
        checkout: 'waiting',
        demo: false,
      })
      const row = await reservationOf(booked.number)
      reservationId = row.id
      expect(row).toMatchObject({
        status: 'confirmed',
        guarantee: 'deposit',
        depositDue: '90000.00',
      })
      const [request] = await checkoutsOf(row.id)
      expect(request).toMatchObject({
        kind: 'checkout',
        status: 'waiting',
        shiftId: null,
        memberId: null,
        memberName: 'Booking site',
        applied: '90000.00',
        guestFee: '1472.09',
        gross: '91472.09',
        businessDate: '2026-11-25',
      })
      // Paystack gets our reference, the amount, ids and a page to come back to: no guest details.
      const asked = t.paystack.requests.at(-1) as { callbackUrl?: string; email: string }
      expect(asked.callbackUrl).toBe(
        `http://localhost:5180/book/manage/${booked.manageToken}?paying=1`,
      )
      expect(JSON.stringify(asked)).not.toContain('Okafor')
      const [created] = await auditFor(t, k.orgId, 'payment_request.created', request?.id)
      expect(created).toMatchObject({ actorName: 'Booking site', actorMemberId: null })
    })

    it('records nothing until Verify says success in naira for our reference', async () => {
      const [request] = await checkoutsOf(reservationId)
      if (!request) throw new Error('no checkout')
      t.paystack.transactions.set(request.reference, {
        ...paid({ id: request.id, kind: 'card' }, k.orgId, request.gross),
        status: 'pending',
      })
      expect(
        (await post<SiteBooking>(`/api/book/manage/${booked.manageToken}/check`)).body.payment,
      ).toMatchObject({ status: 'awaiting', checkout: 'waiting' })
      t.paystack.transactions.set(request.reference, {
        ...paid({ id: request.id, kind: 'card' }, k.orgId, request.gross),
        currency: 'USD',
      })
      expect(await checkRequest(depsOf(t), request.id)).toBe('mismatch')
      expect(await paymentsOf([request.id])).toHaveLength(0)
    })

    it('records one deposit whether the webhook, the callback or the job comes first', async () => {
      const [request] = await checkoutsOf(reservationId)
      if (!request) throw new Error('no checkout')
      pay(request, request.gross)
      const token = await tokenOf(t, k.vi.entityId)
      const body = chargeBody({ id: request.id, kind: 'card' }, k.orgId, 9147209)
      expect((await postWebhook(t, token, body, LIVE_KEY)).status).toBe(200)
      expect((await postWebhook(t, token, body, LIVE_KEY)).status).toBe(200)
      const events = sent.filter((job) => job.name === 'paystack.event')
      await Promise.all([
        ...events.map((job) => processEvent(depsOf(t), (job.data as { eventId: string }).eventId)),
        post(`/api/book/manage/${booked.manageToken}/check`),
        sweepRequests(depsOf(t), new Date(Date.now() + 5 * 60_000)),
      ])
      const recorded = await paymentsOf([request.id])
      expect(recorded).toHaveLength(1)
      expect(recorded[0]).toMatchObject({
        method: 'paystack',
        amount: '90000.00',
        guestFee: '1472.09',
        grossPaid: '91472.09',
        deposit: true,
        shiftId: null,
        byMemberId: null,
        byName: 'Booking site',
        businessDate: '2026-11-25',
      })
      const [posting] = await t.db
        .select()
        .from(folioPostings)
        .where(eq(folioPostings.paymentId, recorded[0]?.id ?? ''))
      expect(posting).toMatchObject({ gross: '-90000.00', byMemberId: null })
      const view = await get<SiteBooking>(`/api/book/manage/${booked.manageToken}`)
      expect(view.body.payment).toMatchObject({ status: 'paid', paidText: '₦90,000' })
      const notices = await noticesOf('site_payment_received', reservationId)
      expect(notices.map((n) => n.memberId)).toContain(k.frontDesk.memberId)
      expect(notices[0]?.subject).toMatchObject({ amount: '90000.00', guestName: 'Ada Okafor' })
      expect(notices[0]?.needsAction).toBe(false)
      const [taken] = await auditFor(t, k.orgId, 'payment.taken')
      expect(JSON.stringify(taken)).not.toMatch(/4081\d{8}/)
    })

    it('shows the desk the hold, then the paid deposit', async () => {
      const detail = await t.rpc<{ sitePayment: unknown; paid: string }>(
        k.frontDesk.cookie,
        'reservations/get',
        { id: reservationId },
      )
      expect(detail.data.sitePayment).toMatchObject({ kind: 'deposit', status: 'paid' })
      // The paid deposit reads as paid everywhere, never as still due.
      expect(detail.data.paid).toBe('90000.00')
      const list = await t.rpc<{
        items: { id: string; depositDue: unknown; depositPaid: boolean; paid: string }[]
      }>(k.frontDesk.cookie, 'reservations/list', { propertyId: k.vi.id, page: 1, pageSize: 100 })
      const row = list.data.items.find((item) => item.id === reservationId)
      expect(row).toMatchObject({ depositDue: null, depositPaid: true, paid: '90000.00' })
    })

    it('keeps the money as credit and lists a refund when the guest cancels online', async () => {
      const cancelled = await post<SiteBooking>(`/api/book/manage/${booked.manageToken}/cancel`)
      expect(cancelled.body.status).toBe('cancelled')
      const [request] = await checkoutsOf(reservationId)
      expect(await paymentsOf([request?.id ?? ''])).toHaveLength(1)
      const notices = await noticesOf('site_refund_due', reservationId)
      expect(notices[0]?.subject).toMatchObject({ why: 'cancelled', amount: '90000.00' })
      expect(notices[0]?.needsAction).toBe(true)
    })
  })

  describe('unpaid holds', () => {
    it('releases the nights after 30 minutes with no penalty, and records a late payment as credit', async () => {
      const left = async () =>
        (await rooms(day(40), 2)).body.roomTypes.find((r) => r.roomTypeId === k.types.dlk.id)
          ?.left ?? 0
      const before = await left()
      const held = await confirm({ arrival: day(40), departure: day(42) })
      expect(held.status).toBe(200)
      expect(await left()).toBe(before - 1)
      const row = await reservationOf(held.body.number)
      const where = { organizationId: k.orgId, propertyId: k.vi.id, reservationId: row.id }
      expect(await releaseHold(depsOf(t), where, new Date())).toBe('not_due')
      const later = new Date(Date.now() + 31 * 60_000)
      expect(await releaseHold(depsOf(t), where, later)).toBe('released')
      expect(await left()).toBe(before)
      const ended = await reservationOf(held.body.number)
      expect(ended).toMatchObject({
        status: 'cancelled',
        endReason: 'deposit_not_paid',
        endReasonText: SITE_RELEASE_REASON,
        endedByName: 'Booking site',
      })
      const [event] = await auditFor(t, k.orgId, 'reservation.cancelled', row.id)
      expect(event).toMatchObject({ actorName: 'Booking site', reason: SITE_RELEASE_REASON })
      expect((event?.after as { penalty?: unknown } | undefined)?.penalty).toMatchObject({
        none: 'free',
      })
      const view = await get<SiteBooking>(`/api/book/manage/${held.body.manageToken}`)
      expect(view.body.payment).toMatchObject({ status: 'released' })
      // Try again after the release: refused, Book again instead.
      const retry = await post(`/api/book/manage/${held.body.manageToken}/pay`)
      expect(retry.status).toBe(409)
      // The guest paid anyway: recorded (money is never refused) as credit, listed for the desk.
      const [request] = await checkoutsOf(row.id)
      if (!request) throw new Error('no checkout')
      expect(request.status).toBe('stopped')
      pay(request, request.gross)
      expect(await checkRequest(depsOf(t), request.id)).toBe('recorded')
      expect(await paymentsOf([request.id])).toMatchObject([{ deposit: false, late: true }])
      const notices = await noticesOf('site_refund_due', row.id)
      expect(notices[0]?.subject).toMatchObject({ why: 'released', amount: '90000.00' })
    })

    it('Try again makes a new transaction for the same booking while the hold lasts', async () => {
      const held = await confirm({ arrival: day(44), departure: day(46) })
      const row = await reservationOf(held.body.number)
      // Seconds after the last one: refused, nothing new opened at Paystack.
      const soon = await post<{ code: string }>(`/api/book/manage/${held.body.manageToken}/pay`)
      expect(soon.status).toBe(429)
      expect(await checkoutsOf(row.id)).toHaveLength(1)
      await t.db
        .update(paymentRequests)
        .set({ createdAt: sql`now() - interval '11 seconds'` })
        .where(eq(paymentRequests.reservationId, row.id))
      const again = await post<SiteConfirmed>(`/api/book/manage/${held.body.manageToken}/pay`)
      expect(again.status).toBe(200)
      expect(again.body.checkoutUrl).not.toBe(held.body.checkoutUrl)
      const requests = await checkoutsOf(row.id)
      expect(requests.map((r) => r.status)).toEqual(['stopped', 'waiting'])
      expect(again.body.number).toBe(held.body.number)
    })

    it('never shows a hold that ended unpaid as paid', async () => {
      // Ended without a cancel (checked in meanwhile): released, nothing received.
      const held = await confirm({ arrival: day(52), departure: day(54) })
      const row = await reservationOf(held.body.number)
      await t.db
        .update(siteBookings)
        .set({ paymentStatus: 'released' })
        .where(eq(siteBookings.reservationId, row.id))
      const view = await get<SiteBooking>(`/api/book/manage/${held.body.manageToken}`)
      expect(view.body.status).toBe('confirmed')
      expect(view.body.payment).toMatchObject({ status: 'released', paidText: '₦0' })
    })

    it("keeps the hold when Paystack isn't answering, and the same Confirm then gets a link", async () => {
      const key = newId()
      t.paystack.failNext = 'unavailable'
      const down = await confirm({ idempotencyKey: key, arrival: day(48), departure: day(50) })
      expect(down.status).toBe(503)
      expect(down.body.message).toBe("Paystack isn't answering. Try again in a minute.")
      const again = await confirm({ idempotencyKey: key, arrival: day(48), departure: day(50) })
      expect(again.status).toBe(200)
      expect(again.body.checkoutUrl).toMatch(/^https:\/\/checkout\.paystack\.test\//)
      const row = await reservationOf(again.body.number)
      expect((await checkoutsOf(row.id)).map((r) => r.status)).toEqual(['failed', 'waiting'])
    })
  })

  describe('isolation', () => {
    it('finds a booking only by its own token', async () => {
      expect((await post('/api/book/manage/AAAAAAAAAAAAAAAA/check')).status).toBe(404)
      expect((await post('/api/book/manage/AAAAAAAAAAAAAAAA/pay')).status).toBe(404)
      expect((await post('/api/book/manage/AAAAAAAAAAAAAAAA/demo-pay')).status).toBe(404)
    })

    it('refuses Demo Paystack on a real connection', async () => {
      const held = await confirm({ arrival: day(52), departure: day(53) })
      const demo = await post(`/api/book/manage/${held.body.manageToken}/demo-pay`)
      expect(demo.status).toBe(404)
    })

    it('falls back to paying at the hotel when the key is in test mode on a live hotel', async () => {
      await t.db
        .update(paymentProviderConnections)
        .set({ mode: 'test' })
        .where(eq(paymentProviderConnections.organizationId, k.orgId))
      const refused = await setPayment(k.gm.cookie, { payment: 'full' })
      expect(refused.status).toBe(409)
      expect(refused.data.data?.code).toBe('PAYSTACK_NEEDED')
      const plans = (await rooms(day(20), 2)).body.roomTypes[0]?.plans ?? []
      expect(plans.every((plan) => plan.byRooms[0]?.pay === null)).toBe(true)
      expect(plans.map((plan) => plan.name)).not.toContain('Non-refundable')
      const [site] = await t.db
        .select({ status: siteBookings.paymentStatus })
        .from(siteBookings)
        .where(eq(siteBookings.organizationId, k.orgId))
        .limit(1)
      expect(site).toBeDefined()
      await t.db
        .update(paymentProviderConnections)
        .set({ mode: 'live' })
        .where(eq(paymentProviderConnections.organizationId, k.orgId))
    })
  })
})
