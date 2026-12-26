// Reserve free or Guarantee my room (decision 0056, spec: docs/specs/stage-6-booking-rules.md)
// against the test database: what a search offers, the terms each choice books, busy dates that need
// the guarantee, the cut-off job (nights back, no charge, never someone who paid, checked in or was
// kept), "I'm still coming", cancelling at the charge shown and the refund owed, and Paystack off.
import {
  addDays,
  type BookingSiteSettings,
  calendarDateIn,
  dec,
  FREE_RELEASE_REASON,
  newId,
  type ReservationDetail,
  type SiteBooking,
  type SiteConfirmed,
  type SiteRooms,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { siteBookings } from '../db/schema/booking-site.ts'
import { guestMessages } from '../db/schema/guest-messages.ts'
import { notifications } from '../db/schema/notifications.ts'
import { guests, reservations, roomTypeInventory, stays } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { switchFeature } from '../features/switches.ts'
import { type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { loadFacts } from '../guest-messages/facts.ts'
import { scheduleDue } from '../guest-messages/schedule.ts'
import { stillWanted } from '../guest-messages/send.ts'
import { setPaystackOn } from '../paystack/switch.ts'
import type { Access } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { moveFreeHold, releaseFreeHold } from './free-hold.ts'

const url = process.env.TEST_DATABASE_URL
type Answer<T> = { status: number; body: T & { message?: string; code?: string } }
const ZONE = 'Africa/Lagos'
// Lagos has no daylight saving: always UTC+1.
const lagos = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`)

describe.skipIf(!url)('booking rules', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 10 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaOnly: Person
  const slug = `kora-rules-${newId().slice(-8)}`
  const day = (n: number) => addDays(calendarDateIn(ZONE), n)
  let address = 1
  let night = 100

  async function call<T>(path: string, body?: unknown): Promise<Answer<T>> {
    const response = await t.app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.3.0.${address++}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  const setPayment = (input: Record<string, unknown> = {}) =>
    t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/setPayment', {
      propertyId: k.vi.id,
      payment: 'deposit',
      depositRule: 'first_night',
      transferOn: true,
      ...input,
    })
  const rooms = (arrival: string, nights = 2) =>
    call<SiteRooms>(
      `/api/book/${slug}/rooms?arrival=${arrival}&departure=${addDays(arrival, nights)}&adults=2&children=0`,
    )
  const confirm = (input: Record<string, unknown> = {}) => {
    const arrival = (input.arrival as string | undefined) ?? day(night)
    night += 3
    return call<SiteConfirmed>(`/api/book/${slug}/confirm`, {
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
      ...input,
    })
  }
  const book = async (input: Record<string, unknown>) => {
    const done = await confirm(input)
    if (done.status !== 200) throw new Error(`booking failed: ${done.body.message}`)
    const [row] = await t.db
      .select({ reservation: reservations, site: siteBookings, stay: stays })
      .from(siteBookings)
      .innerJoin(reservations, eq(reservations.id, siteBookings.reservationId))
      .innerJoin(stays, eq(stays.reservationId, reservations.id))
      .where(eq(siteBookings.manageToken, done.body.manageToken))
    if (!row) throw new Error('no booking')
    return { done: done.body, ...row }
  }
  const siteRow = async (id: string) =>
    (await t.db.select().from(siteBookings).where(eq(siteBookings.reservationId, id)))[0]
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
  const kindsOf = async (id: string) =>
    (await t.db.select().from(guestMessages).where(eq(guestMessages.reservationId, id))).map(
      (m) => m.kind,
    )
  // The desk confirms the transfer from the bank account.
  const payTransfer = async (reservationId: string) => {
    const [hold] = await t.db
      .select()
      .from(transferHolds)
      .where(eq(transferHolds.reservationId, reservationId))
    const paid = await t.rpc<{ message?: string }>(k.frontDesk.cookie, 'bookingTransfers/confirm', {
      holdId: hold?.id,
      idempotencyKey: newId(),
      reference: `000013${newId().replace(/\D/g, '').slice(-14)}`,
      seenInBank: true,
    })
    if (paid.status !== 200) throw new Error(`transfer failed: ${paid.data.message}`)
  }
  const cancel = (token: string, body: unknown = {}) =>
    call<SiteBooking>(`/api/book/manage/${token}/cancel`, body)

  beforeAll(async () => {
    k = await koraFolios(t)
    for (const feature of ['guests_sales', 'booking_engine']) {
      await switchFeature(t.db, k.orgId, { feature, to: 'on', reason: 'Tests' })
    }
    const saved = await t.rpc<{ message?: string }>(k.gm.cookie, 'bookingSite/save', {
      propertyId: k.vi.id,
      on: true,
      slug,
      cancellationText: '',
      phone: '0803 456 7890',
      whatsapp: '0803 456 7891',
      roomTypes: [],
    })
    if (saved.status !== 200) throw new Error(`site failed: ${saved.data.message}`)
    if ((await setPayment()).status !== 200) throw new Error('payment settings failed')
    ikejaOnly = await person(t, k.orgId, 'Bola Ade', 'front_desk')
    await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
    await openShift(t, k, k.frontDesk)
  }, 180_000)

  describe('what a search offers', () => {
    it('offers both, free until 18:00 and refunded in full until 48 hours before', async () => {
      const { body } = await rooms(day(20))
      expect(body.reserve.free?.words).toMatch(
        /^Nothing to pay now\. Your room is held until 18:00, /,
      )
      expect(body.reserve.guarantee?.words).toMatch(
        /^Held all night\. Full refund until .+, 14:00, then the first night is kept\.$/,
      )
      expect(body.reserve.guarantee?.requiredText).toBeNull()
    })

    it('needs the guarantee on busy dates, whatever the page sends', async () => {
      const busy = [{ from: day(40), to: day(42) }]
      expect((await setPayment({ guaranteeDates: busy })).status).toBe(200)
      expect((await rooms(day(41))).body.reserve).toMatchObject({
        free: null,
        guarantee: { requiredText: expect.stringContaining('busy') },
      })
      // Leaving on the first busy night doesn't use it; arriving the night after the last doesn't.
      expect((await rooms(day(38))).body.reserve.free).not.toBeNull()
      expect((await rooms(day(43))).body.reserve.free).not.toBeNull()
      const refused = await confirm({ arrival: day(41), reserve: 'free' })
      expect(refused.status).toBe(409)
      expect(refused.body.code).toBe('GUARANTEE_NEEDED')
      expect((await confirm({ arrival: day(41), reserve: 'guarantee' })).status).toBe(200)
      expect((await setPayment()).status).toBe(200)
    })

    it('refuses free bookings when the hotel only takes guaranteed ones', async () => {
      expect((await setPayment({ freeReserve: false })).status).toBe(200)
      expect((await rooms(day(44))).body.reserve.free).toBeNull()
      expect((await confirm({ arrival: day(44), reserve: 'free' })).body.code).toBe(
        'GUARANTEE_NEEDED',
      )
      const [event] = await auditFor(t, k.orgId, 'booking_site.payment_settings_changed')
      expect(event).toMatchObject({ after: { freeReserve: false } })
      expect((await setPayment()).status).toBe(200)
    })

    it('refuses times that are not on the list', async () => {
      expect((await setPayment({ releaseAt: '03:00' })).status).toBe(400)
      expect((await setPayment({ guaranteeFreeHours: 5 })).status).toBe(400)
    })
  })

  describe('reserved free', () => {
    it('never guesses a nationality: not given until check-in, and not a foreign national (B6)', async () => {
      const { reservation } = await book({ reserve: 'free', phone: '0809 552 6606' })
      const [guest] = await t.db
        .select()
        .from(guests)
        .innerJoin(reservations, eq(reservations.guestId, guests.id))
        .where(eq(reservations.id, reservation.id))
      expect(guest?.guests.nationality).toBeNull()
      const detail = await t.rpc<ReservationDetail>(k.frontDesk.cookie, 'reservations/get', {
        id: reservation.id,
      })
      expect(detail.status).toBe(200)
      expect(detail.data.guest.nationality).toBeNull()
    })

    it('asks for nothing, holds the room to the cut-off and costs nothing to cancel', async () => {
      const { done, reservation, site } = await book({ reserve: 'free' })
      expect(reservation).toMatchObject({ guarantee: 'none', depositDue: null })
      expect(site.releaseStatus).toBe('holding')
      expect(site.releaseAt).toEqual(lagos(reservation.arrival, '18:00'))
      expect(done).toMatchObject({ canCancel: true, cancelCharge: null, transfer: null })
      const cancelled = await cancel(done.manageToken)
      expect(cancelled.body).toMatchObject({ status: 'cancelled', refund: null })
      expect((await siteRow(reservation.id))?.releaseStatus).toBe('ended')
    })

    it('is released at the cut-off: nights back on sale, no charge, the guest told once', async () => {
      const before = await bookedOn(day(60))
      const { done, reservation, site } = await book({ arrival: day(60), reserve: 'free' })
      expect(await bookedOn(day(60))).toBe(before + 1)
      expect(await releaseFreeHold(t.db, site, lagos(day(60), '17:59'))).toBe('not_due')
      expect(await statusOf(reservation.id)).toBe('confirmed')
      // Two passes at once release it once.
      const at = lagos(day(60), '18:00')
      const both = await Promise.all(
        [1, 2].map(() => releaseFreeHold(t.db, site, at).catch(() => 'failed' as const)),
      )
      expect(both.filter((outcome) => outcome === 'released')).toHaveLength(1)
      expect(await statusOf(reservation.id)).toBe('cancelled')
      expect(await bookedOn(day(60))).toBe(before)
      // The guest is really told, though the booking is cancelled by then.
      const facts = await loadFacts(t.db, reservation.id)
      expect(facts && stillWanted(facts, 'room_released')).toBeNull()
      expect(facts && stillWanted(facts, 'confirmation')).toBe('Booking cancelled')
      expect(
        (await kindsOf(reservation.id)).filter((kind) => kind === 'room_released'),
      ).toHaveLength(1)
      const [event] = await auditFor(t, k.orgId, 'reservation.cancelled', reservation.id)
      expect(event).toMatchObject({ reason: FREE_RELEASE_REASON })
      const page = await call<SiteBooking>(`/api/book/manage/${done.manageToken}`)
      expect(page.body).toMatchObject({ freeHold: { status: 'released' }, canCancel: false })
    })

    it('holds a booking made close to the cut-off for two hours', async () => {
      const { site } = await book({ arrival: day(0), departure: day(1), reserve: 'free' })
      const least = Math.max(lagos(day(0), '18:00').getTime(), site.createdAt.getTime() + 7_190_000)
      expect(site.releaseAt?.getTime()).toBeGreaterThanOrEqual(least)
    })

    it('is never released once the desk keeps it, and only by staff of the hotel', async () => {
      const { reservation, site } = await book({ arrival: day(63), reserve: 'free' })
      const other = await t.rpc(ikejaOnly.cookie, 'bookingSite/keepRoom', {
        reservationId: reservation.id,
      })
      expect(other.status).toBe(404)
      expect((await siteRow(reservation.id))?.releaseStatus).toBe('holding')
      const kept = await t.rpc(k.frontDesk.cookie, 'bookingSite/keepRoom', {
        reservationId: reservation.id,
      })
      expect(kept.status).toBe(200)
      expect(await releaseFreeHold(t.db, site, lagos(day(64), '01:00'))).toBe('not_due')
      expect(await statusOf(reservation.id)).toBe('confirmed')
      const [event] = await auditFor(t, k.orgId, 'site_booking.room_kept')
      expect(event?.entityId).toBe(reservation.id)
    })

    it('follows the arrival date when the desk moves the stay', async () => {
      const { reservation } = await book({ arrival: day(66), reserve: 'free' })
      const desk = {
        organizationId: k.orgId,
        userId: k.frontDesk.userId,
        memberId: k.frontDesk.memberId,
        userName: 'Front desk',
      } as Access
      const move = (from: string, to: string) =>
        t.db.transaction((tx) => moveFreeHold(tx, desk, reservation.id, { from, to }, ZONE))
      await move(day(66), day(68))
      expect((await siteRow(reservation.id))?.releaseAt).toEqual(lagos(day(68), '18:00'))
      const [event] = await auditFor(t, k.orgId, 'site_booking.hold_moved')
      expect(event?.entityId).toBe(reservation.id)
      // Held to midnight for a late guest: a change that keeps the arrival date leaves it alone.
      const midnight = lagos(day(69), '00:00')
      await t.db
        .update(siteBookings)
        .set({ releaseAt: midnight })
        .where(eq(siteBookings.reservationId, reservation.id))
      await move(day(68), day(68))
      expect((await siteRow(reservation.id))?.releaseAt).toEqual(midnight)
    })

    it('takes "I’m still coming" on the arrival day only', async () => {
      const early = await book({ arrival: day(70), reserve: 'free' })
      expect(early.done.freeHold?.lateChoices).toEqual([])
      const refused = await call(`/api/book/manage/${early.done.manageToken}/coming`, {
        time: '21:00',
      })
      expect(refused.status).toBe(409)
      const today = await book({ arrival: day(0), departure: day(1), reserve: 'free' })
      const time = today.done.freeHold?.lateChoices.at(-1)
      // After 22:00 there may be no later whole hour left today.
      if (!time) return
      const told = await call<SiteBooking>(`/api/book/manage/${today.done.manageToken}/coming`, {
        time,
      })
      expect(told.status).toBe(200)
      const at = lagos(day(0), time).getTime() + 3_600_000
      expect((await siteRow(today.reservation.id))?.releaseAt?.getTime()).toBe(at)
    })

    it('reminds the guest once on the arrival day from 10:00', async () => {
      const { reservation } = await book({ arrival: day(73), reserve: 'free' })
      await scheduleDue(t.db, lagos(day(73), '09:59'))
      expect(await kindsOf(reservation.id)).not.toContain('arrival_check')
      await scheduleDue(t.db, lagos(day(73), '10:00'))
      await scheduleDue(t.db, lagos(day(73), '10:01'))
      expect(
        (await kindsOf(reservation.id)).filter((kind) => kind === 'arrival_check'),
      ).toHaveLength(1)
    })
  })

  describe('guaranteed', () => {
    it('keeps exactly the deposit it took, by the site’s terms and not the plan’s', async () => {
      const { reservation, site, stay } = await book({ reserve: 'guarantee' })
      expect(reservation.guarantee).toBe('deposit')
      expect(site.releaseStatus).toBeNull()
      expect(stay.terms).toMatchObject({
        cancellation: { kind: 'free_until', hours: 48, penalty: { kind: 'first_night' } },
        penaltyAmount: reservation.depositDue,
      })
      expect((await setPayment({ depositRule: 'percent', depositPercent: '30' })).status).toBe(200)
      const part = await book({ reserve: 'guarantee' })
      expect(part.stay.terms).toMatchObject({
        cancellation: { penalty: { kind: 'percent_of_stay' } },
        penaltyAmount: part.reservation.depositDue,
      })
      expect((await setPayment()).status).toBe(200)
    })

    it('is refunded in full before the deadline, and the desk is told', async () => {
      const { done, reservation } = await book({ reserve: 'guarantee' })
      await payTransfer(reservation.id)
      const cancelled = await cancel(done.manageToken)
      expect(cancelled.status).toBe(200)
      expect(cancelled.body.refund).toMatchObject({
        status: 'due',
        amountText: '₦150,000',
        whatsAppUrl: expect.stringContaining('https://wa.me/2348034567891?text='),
      })
      const told = await t.db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, k.orgId))
      expect(
        told.some((n) => JSON.stringify(n).includes(reservation.number) && /refund/.test(n.kind)),
      ).toBe(true)
    })

    it('shows the charge after the deadline and takes only that amount', async () => {
      const { done, reservation } = await book({
        arrival: day(1),
        departure: day(3),
        reserve: 'guarantee',
      })
      // Nothing received yet: nothing to keep.
      expect(done.cancelCharge).toBeNull()
      await payTransfer(reservation.id)
      const page = await call<SiteBooking>(`/api/book/manage/${done.manageToken}`)
      const charge = page.body.cancelCharge
      expect(charge).toMatchObject({ refundText: null })
      expect(dec(charge?.amount ?? '0').toFixed(2)).toBe(reservation.depositDue)
      const unaware = await cancel(done.manageToken)
      expect(unaware.status).toBe(409)
      expect(unaware.body.code).toBe('CHARGE_CHANGED')
      expect(await statusOf(reservation.id)).toBe('confirmed')
      const cancelled = await cancel(done.manageToken, { charge: charge?.amount })
      expect(cancelled.status).toBe(200)
      expect(cancelled.body).toMatchObject({ status: 'cancelled', refund: null })
    })
  })

  describe('the charge and the refund', () => {
    afterAll(() => setPayment())

    it('charges exactly a percentage deposit across rooms, to the kobo', async () => {
      const priced = await t.rpc(k.gm.cookie, 'rates/setDates', {
        ratePlanId: k.bar.id,
        batchId: newId(),
        roomTypeIds: [k.types.dlk.id],
        from: day(80),
        to: day(81),
        prices: [{ roomTypeId: k.types.dlk.id, price: '80625' }],
      })
      expect(priced.status).toBe(200)
      await setPayment({ depositRule: 'percent', depositPercent: '33.33' })
      const { reservation } = await book({ arrival: day(80), rooms: 3, reserve: 'guarantee' })
      const rows = await t.db.select().from(stays).where(eq(stays.reservationId, reservation.id))
      const charge = rows.reduce(
        (sum, row) => sum.plus((row.terms as { penaltyAmount: string }).penaltyAmount),
        dec('0'),
      )
      expect(rows).toHaveLength(3)
      expect(charge.toFixed(2)).toBe(reservation.depositDue)
    })

    it('keeps only the first night of a 100% deposit', async () => {
      await setPayment({ depositRule: 'percent', depositPercent: '100' })
      const { reservation, stay } = await book({ reserve: 'guarantee' })
      expect(reservation.depositDue).toBe(reservation.quotedTotal)
      expect(stay.terms).toMatchObject({ cancellation: { penalty: { kind: 'first_night' } } })
    })

    it("lists a no-show's refund for the desk and shows it to the guest", async () => {
      await setPayment({ payment: 'full' })
      const today = day(0)
      await t.db.update(properties).set({ businessDate: today }).where(eq(properties.id, k.vi.id))
      const { done, reservation, stay } = await book({ arrival: today, reserve: 'guarantee' })
      await payTransfer(reservation.id)
      const [now] = await t.db.select().from(stays).where(eq(stays.id, stay.id))
      const marked = await t.rpc<{ message?: string }>(
        k.frontDesk.cookie,
        'reservations/markNoShow',
        { idempotencyKey: newId(), reservationId: reservation.id, version: now?.version },
      )
      expect(marked.data.message).toBeUndefined()
      expect(marked.status).toBe(200)
      const page = await call<SiteBooking>(`/api/book/manage/${done.manageToken}`)
      expect(page.body).toMatchObject({ status: 'no_show', refund: { status: 'due' } })
      const told = await t.db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, k.orgId))
      expect(
        told.some((n) => {
          const text = JSON.stringify(n)
          return text.includes(reservation.number) && text.includes('no_show')
        }),
      ).toBe(true)
    })
  })

  describe('Paystack off', () => {
    afterAll(() => setPaystackOn(true))
    it('never mentions Paystack in the settings and refuses to connect it', async () => {
      setPaystackOn(false)
      const refused = await setPayment({ transferOn: false })
      expect(refused.status).toBe(409)
      expect(JSON.stringify(refused.data)).not.toMatch(/Paystack/)
      const read = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/get', {
        propertyId: k.vi.id,
      })
      expect(read.data).toMatchObject({ paystackOff: true })
      expect(read.data.paystackBlocked).not.toMatch(/Paystack/)
    })
  })
})
