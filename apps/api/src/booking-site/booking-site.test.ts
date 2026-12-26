// The booking site against the test database (spec: docs/specs/stage-4-booking-site.md): settings
// need rates.edit, the hotel in scope and booking_engine; the public pages find a hotel only by its
// slug and act only there; rooms and plans follow rooms left (never the overbooking limit), the
// site switch per plan, corporate-only plans and restrictions; Confirm re-quotes, is idempotent and
// lands as a booking_engine reservation the desk is told about; the manage token reads only its
// booking and cancels only while free; the site and the desk racing for the last room never both win.
import {
  addDays,
  type BookingSiteSettings,
  calendarDateIn,
  newId,
  SITE_ALREADY_BOOKED,
  SITE_ALREADY_BOOKED_HERE,
  SITE_CANCEL_REASON,
  SITE_OFF,
  SITE_ROOM_PHOTOS_MAX,
  SITE_SOLD_OUT,
  type SiteBooking,
  type SiteCalendar,
  type SiteHotel,
  type SiteRooms,
} from '@vento/shared'
import { and, count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { members } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { notifications } from '../db/schema/notifications.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { reservations, roomTypeInventory } from '../db/schema/reservations.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { switchFeature } from '../features/switches.ts'
import { loadFacts } from '../guest-messages/facts.ts'
import { book, type KoraBooking, koraBooking, type Problem } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
type Answer<T> = { status: number; body: T & { message?: string; code?: string } }

describe.skipIf(!url)('booking site', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraBooking
  let ikejaOnly: Person
  const slug = `kora-vi-${newId().slice(-8)}`
  // The site takes arrivals from today at the hotel (later than the fixtures' business date).
  const today = calendarDateIn('Africa/Lagos')
  const day = (n: number) => addDays(today, n)

  async function get<T>(path: string, ip = '10.0.0.1'): Promise<Answer<T>> {
    const response = await t.app.request(path, { headers: { 'x-forwarded-for': ip } })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  async function post<T>(path: string, body: unknown, ip = '10.0.0.1'): Promise<Answer<T>> {
    const response = await t.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: (await response.json()) as Answer<T>['body'] }
  }
  const settings = (cookie: string, input: Record<string, unknown>) =>
    t.rpc<BookingSiteSettings & { data?: { code?: string } }>(cookie, 'bookingSite/save', {
      propertyId: k.vi.id,
      on: true,
      slug,
      cancellationText: 'Free cancellation up to 48 hours before arrival.',
      phone: '0803 456 7890',
      whatsapp: '0803 456 7890',
      roomTypes: [],
      ...input,
    })
  const rooms = (arrival: string, nights: number, adults = 1) =>
    get<SiteRooms>(
      `/api/book/${slug}/rooms?arrival=${arrival}&departure=${addDays(arrival, nights)}&adults=${adults}&children=0`,
    )
  const confirm = (input: Record<string, unknown>, ip?: string) =>
    post<SiteBooking>(
      `/api/book/${slug}/confirm`,
      {
        idempotencyKey: newId(),
        // These tests' guests book again on purpose.
        another: true,
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: day(10),
        departure: day(12),
        adults: 2,
        children: 0,
        rooms: 1,
        firstName: 'Ada',
        lastName: 'Okafor',
        phone: '0809 552 1184',
        email: 'ada.okafor@example.com',
        arrivalTime: '15:00',
        note: 'High floor, please',
        ...input,
      },
      ip,
    )
  const typeIn = (body: SiteRooms, id: string) => {
    const found = body.roomTypes.find((type) => type.roomTypeId === id)
    if (!found) throw new Error('type not listed')
    return found
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    const [outsider] = await t.db
      .select({ organizationId: members.organizationId })
      .from(members)
      .where(eq(members.id, k.other.memberId))
    for (const org of [k.orgId, outsider?.organizationId ?? '']) {
      await switchFeature(t.db, org, { feature: 'booking_engine', to: 'on', reason: 'Site tests' })
    }
    ikejaOnly = await person(t, k.orgId, 'Bola Ade', 'revenue_manager')
    await limitTo(t, k.owner, ikejaOnly, [k.ikeja.id])
  }, 120_000)

  describe('settings', () => {
    it('is off until the GM turns it on; then the page shows the hotel', async () => {
      const first = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/get', {
        propertyId: k.vi.id,
      })
      expect(first.status).toBe(200)
      expect(first.data).toMatchObject({ on: false, slug: 'kora-victoria-island' })
      expect(first.data.plans.map((p) => [p.name, p.onSite])).toEqual([
        [k.bar.name, true],
        [k.bb.name, true],
      ])
      expect((await get(`/api/book/${slug}`)).status).toBe(404)

      const saved = await settings(k.gm.cookie, {
        roomTypes: [{ roomTypeId: k.types.dlk.id, description: '32 m² · king bed · city view' }],
      })
      expect(saved.status).toBe(200)
      expect(saved.data.roomTypes.find((r) => r.name === 'Deluxe King')?.description).toBe(
        '32 m² · king bed · city view',
      )
      const page = await get<SiteHotel>(`/api/book/${slug}`)
      expect(page.status).toBe(200)
      expect(page.body).toMatchObject({
        name: 'Kora Victoria Island',
        phone: '+234 803 456 7890',
        checkInTime: '14:00',
        firstArrival: today,
      })
      const [event] = await auditFor(t, k.orgId, 'booking_site.settings_changed')
      expect(event?.actorName).toBe('Tunde Bello')
      expect(event?.after).toMatchObject({ on: true, slug })
    })

    it('says the same when the site or the group switch is off, with nothing about the hotel', async () => {
      await settings(k.gm.cookie, { on: false })
      const off = await get<SiteHotel>(`/api/book/${slug}`)
      expect(off).toEqual({ status: 404, body: { message: SITE_OFF, code: 'SITE_OFF' } })
      await settings(k.gm.cookie, {})
      await switchFeature(t.db, k.orgId, {
        feature: 'booking_engine',
        to: 'off',
        reason: 'Site off test',
      })
      expect((await get(`/api/book/${slug}`)).body.message).toBe(SITE_OFF)
      await switchFeature(t.db, k.orgId, {
        feature: 'booking_engine',
        to: 'on',
        reason: 'Site on again',
      })
      expect((await get(`/api/book/nobody-has-this`)).body.message).toBe(SITE_OFF)
    })

    it('needs Edit rates and restrictions, the hotel in scope, and refuses a taken link', async () => {
      const desk = await settings(k.frontDesk.cookie, {})
      expect(desk.status).toBe(403)
      const scoped = await t.rpc(ikejaOnly.cookie, 'bookingSite/get', { propertyId: k.vi.id })
      expect(scoped.status).toBe(404)
      const outsider = await t.rpc(k.other.cookie, 'bookingSite/get', { propertyId: k.vi.id })
      expect(outsider.status).toBe(404)
      const taken = await t.rpc<Problem>(ikejaOnly.cookie, 'bookingSite/save', {
        propertyId: k.ikeja.id,
        on: false,
        slug,
        cancellationText: '',
        phone: '',
        roomTypes: [],
      })
      expect(taken.status).toBe(409)
      expect(taken.data.message).toBe('That link is taken. Try another.')
      const bad = await settings(k.gm.cookie, { slug: 'Kora VI!' })
      expect(bad.status).toBe(400)
      // Another hotel's room type can't be written from this hotel's settings.
      const foreign = await settings(k.gm.cookie, {
        roomTypes: [{ roomTypeId: newId(), description: 'Nope' }],
      })
      expect(foreign.status).toBe(404)
    })

    it("can't be switched on before the hotel's taxes are set up, and gives guests the phone if it already was", async () => {
      const link = 'kora-ikeja-untaxed'
      const save = (on: boolean) =>
        settings(k.owner.cookie, { propertyId: k.ikeja.id, slug: link, on })
      const refused = await save(true)
      expect(refused.status).toBe(409)
      expect(refused.data.data?.code).toBe('TAXES_NOT_SET_UP')
      const off = await save(false)
      expect(off.data).toMatchObject({ on: false, taxesSetUp: false })

      // Switched on before this rule: the page opens with the hotel's phone, never a server error.
      await t.db.update(bookingSites).set({ on: true }).where(eq(bookingSites.slug, link))
      const page = await get<SiteHotel>(`/api/book/${link}`)
      expect(page.status).toBe(200)
      expect(page.body).toMatchObject({ open: false, phone: '+234 803 456 7890' })
      const stay = `arrival=${day(10)}&departure=${day(11)}&adults=1&children=0`
      for (const path of ['calendar', `rooms?${stay}`]) {
        const shut = await get<{ code: string }>(`/api/book/${link}/${path}`)
        expect([shut.status, shut.body.code]).toEqual([409, 'SITE_NOT_OPEN'])
      }
      const booked = await post<{ code: string }>(`/api/book/${link}/confirm`, {})
      expect([booked.status, booked.body.code]).toEqual([409, 'SITE_NOT_OPEN'])
      // It can still be edited, and opens by itself once the taxes are in.
      expect((await save(true)).status).toBe(200)
      const taxed = await t.rpc(k.finance.cookie, 'taxes/setUp', { propertyId: k.ikeja.id })
      expect(taxed.status).toBe(200)
      expect((await get<SiteHotel>(`/api/book/${link}`)).body.open).toBe(true)
      expect((await get(`/api/book/${link}/calendar`)).status).toBe(200)
      await save(false)
    })

    it('keeps corporate-only plans off the site', async () => {
      await t.db
        .update(ratePlans)
        .set({ bookableBy: 'corporate_only' })
        .where(eq(ratePlans.id, k.bb.id))
      const refused = await t.rpc<Problem>(k.gm.cookie, 'bookingSite/setPlan', {
        propertyId: k.vi.id,
        ratePlanId: k.bb.id,
        on: true,
      })
      expect(refused.status).toBe(400)
      const listed = await rooms(day(10), 2)
      expect(typeIn(listed.body, k.types.dlk.id).plans.map((p) => p.name)).toEqual([k.bar.name])
      const sent = await confirm({ ratePlanId: k.bb.id })
      expect(sent.status).toBe(409)
      expect(sent.body.code).toBe('RATE_GONE')
      await t.db.update(ratePlans).set({ bookableBy: 'anyone' }).where(eq(ratePlans.id, k.bb.id))
    })

    it("takes back an uploaded photo when it can't be saved", async () => {
      const before = t.storage.files.size
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ).toString('base64')
      const refused = await t.rpc(k.owner.cookie, 'bookingSite/setPhoto', {
        propertyId: k.vi.id,
        // No such room type here: the save fails after the upload.
        roomTypeId: newId(),
        contentType: 'image/png',
        data: png,
      })
      expect(refused.status).toBe(404)
      expect(t.storage.files.size).toBe(before)
    })

    it('keeps up to six photos a room type, in order, and shows the first one first', async () => {
      const data =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
      const room = { propertyId: k.vi.id, roomTypeId: k.types.dlk.id }
      const add = () =>
        t.rpc<BookingSiteSettings & Problem>(k.owner.cookie, 'bookingSite/setPhoto', {
          ...room,
          contentType: 'image/png',
          data,
        })
      const names = (settings: BookingSiteSettings) =>
        settings.roomTypes
          .find((type) => type.roomTypeId === k.types.dlk.id)
          ?.photos.map((photo) => photo.name) ?? []
      // Two at once both land.
      await Promise.all([add(), add()])
      for (let i = 2; i < SITE_ROOM_PHOTOS_MAX; i++) expect((await add()).status).toBe(200)
      const files = t.storage.files.size
      const refused = await add()
      expect(refused.status).toBe(409)
      expect(refused.data.data?.code).toBe('PHOTOS_FULL')
      expect(t.storage.files.size).toBe(files)

      const before = names(
        (await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/get', { propertyId: k.vi.id }))
          .data,
      )
      expect(new Set(before).size).toBe(SITE_ROOM_PHOTOS_MAX)
      const third = before[2] ?? ''
      const first = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/firstPhoto', {
        ...room,
        photo: third,
      })
      expect(names(first.data)).toEqual([third, ...before.filter((name) => name !== third)])
      const removed = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/removePhoto', {
        ...room,
        photo: third,
      })
      expect(names(removed.data)).toEqual(before.filter((name) => name !== third))
      const listed = typeIn((await rooms(day(10), 1)).body, k.types.dlk.id)
      expect(listed.photos).toEqual(names(removed.data).map((name) => `/api/book/photos/${name}`))

      expect(
        (await t.rpc(k.frontDesk.cookie, 'bookingSite/firstPhoto', { ...room, photo: before[0] }))
          .status,
      ).toBe(403)
      expect(
        (await t.rpc(k.other.cookie, 'bookingSite/removePhoto', { ...room, photo: before[0] }))
          .status,
      ).toBe(404)
      const [event] = await auditFor(t, k.orgId, 'booking_site.photo_changed')
      expect(event?.after).toMatchObject({ photo: 'Deluxe King' })
    })

    it('limits photo reads and caches a missing name', async () => {
      const response = await t.app.request('/api/book/photos/AAAAAAAAAAAAAAAA.png', {
        headers: { 'x-forwarded-for': '10.0.0.40' },
      })
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toBe('public, max-age=86400')
    })

    it('takes a plan off the site and puts it back, audited', async () => {
      const off = await t.rpc<BookingSiteSettings>(k.gm.cookie, 'bookingSite/setPlan', {
        propertyId: k.vi.id,
        ratePlanId: k.bb.id,
        on: false,
      })
      expect(off.data.plans.find((p) => p.ratePlanId === k.bb.id)?.onSite).toBe(false)
      expect(typeIn((await rooms(day(10), 2)).body, k.types.dlk.id).plans).toHaveLength(1)
      await t.rpc(k.gm.cookie, 'bookingSite/setPlan', {
        propertyId: k.vi.id,
        ratePlanId: k.bb.id,
        on: true,
      })
      const events = await auditFor(t, k.orgId, 'rate_plan.booking_site_changed', k.bb.id)
      const inOrder = events.sort((a, b) => a.id.localeCompare(b.id))
      expect(inOrder.map((e) => (e.after as { onBookingSite: boolean }).onBookingSite)).toEqual([
        false,
        true,
      ])
    })
  })

  describe('rooms', () => {
    it('lists each type with rooms left and all-in totals, and explains the dates it refuses', async () => {
      const listed = await rooms(day(10), 2, 2)
      expect(listed.status).toBe(200)
      const dlk = typeIn(listed.body, k.types.dlk.id)
      expect(dlk).toMatchObject({
        left: 6,
        unavailable: null,
        description: '32 m² · king bed · city view',
      })
      const bar = dlk.plans[0]
      expect(bar?.totalText).toMatch(/^₦[\d,]+(\.\d\d)?$/)
      expect(bar?.byRooms.map((r) => r.rooms)).toEqual([1, 2, 3, 4])
      expect(bar?.cancellation).toBe('Free cancellation')
      // Standard Queen sleeps 2: three adults don't fit.
      expect(typeIn((await rooms(day(10), 2, 3)).body, k.types.stq.id).unavailable).toBe(
        'too_many_guests',
      )

      const past = await rooms(day(-1), 2)
      expect(past.status).toBe(400)
      expect(past.body.message).toMatch(/^Pick an arrival from /)
      expect((await rooms(day(10), 31)).body.message).toBe(
        'Book up to 30 nights online. Call us for a longer stay.',
      )
      expect((await rooms(day(400), 1)).body.message).toBe(
        'We take bookings up to a year ahead. Pick an earlier arrival.',
      )
    })

    it('shows why a plan is blocked (min stay, no arrivals, closed) and refuses to book it', async () => {
      const restrict = (from: string, change: Record<string, unknown>) =>
        t.rpc(k.gm.cookie, 'rates/setDates', {
          ratePlanId: k.bar.id,
          batchId: newId(),
          roomTypeIds: [k.types.exk.id],
          from,
          to: from,
          ...change,
        })
      await restrict(day(20), { minStay: 2 })
      await restrict(day(22), { closedToArrival: true })
      await restrict(day(25), { closed: true })
      const blocked = async (arrival: string, nights: number) =>
        typeIn((await rooms(arrival, nights)).body, k.types.exk.id).plans.find(
          (p) => p.ratePlanId === k.bar.id,
        )?.blocked
      expect(await blocked(day(20), 1)).toBe('Minimum 2 nights')
      expect(await blocked(day(20), 2)).toBeNull()
      expect(await blocked(day(22), 1)).toBe('No arrivals on this date')
      expect(await blocked(day(24), 2)).toMatch(/^Not available on /)
      const sent = await confirm({
        roomTypeId: k.types.exk.id,
        arrival: day(20),
        departure: day(21),
      })
      expect(sent.status).toBe(409)
      expect(sent.body.code).toBe('RATE_GONE')
    })

    it('prices each night of the calendar as See rooms does, and says which are shut', async () => {
      // A month nothing else here books in, on all four room types.
      const month = addDays(`${day(150).slice(0, 7)}-28`, 5).slice(0, 7)
      const on = (n: number) => `${month}-${String(n).padStart(2, '0')}`
      const calendar = async (query = '') =>
        (await get<SiteCalendar>(`/api/book/${slug}/calendar?month=${month}${query}`)).body
      const restrict = (date: string, change: Record<string, unknown>, all = true) =>
        Promise.all(
          [k.bar.id, k.bb.id].map((ratePlanId) =>
            t.rpc(k.gm.cookie, 'rates/setDates', {
              ratePlanId,
              batchId: newId(),
              roomTypeIds: all ? Object.values(k.types).map((type) => type.id) : [k.types.stq.id],
              from: date,
              to: date,
              ...change,
            }),
          ),
        )
      await restrict(on(10), { closed: true })
      await restrict(on(11), { closedToArrival: true })
      await restrict(on(12), { minStay: 3 })
      // Only the cheapest type is shut: the next one's price shows.
      await restrict(on(13), { closed: true }, false)
      // Only the cheapest type needs three nights: one night shows what one night really costs.
      await restrict(on(14), { minStay: 3 }, false)

      const body = await calendar('&adults=2')
      const at = (n: number) => body.days.find((row) => row.date === on(n))
      expect(body.days.every((row) => row.date.startsWith(month))).toBe(true)
      expect(at(10)).toMatchObject({ open: false, priceText: null })
      expect(at(11)).toMatchObject({ open: true, noArrival: true })
      expect(at(12)).toMatchObject({ open: true, noArrival: false, minStay: 3 })
      expect(at(14)).toMatchObject({ open: true, minStay: 1 })
      for (const n of [5, 13, 14, 20]) {
        const listed = (await rooms(on(n), 1, 2)).body.roomTypes
        const cheapest = listed
          .flatMap((type) => type.plans.filter((plan) => !plan.blocked))
          .map((plan) => plan.byRooms[0])
          .sort((a, b) => Number(a?.total) - Number(b?.total))[0]
        expect(at(n)?.priceText).toBe(cheapest?.totalText)
      }
      expect(at(14)?.priceText).not.toBe(at(5)?.priceText)
      expect(at(13)?.priceText).not.toBe(at(5)?.priceText)
      expect(body.fromText).toBe(at(5)?.priceText)
      expect(body.roomTypes.map((type) => type.name)).toContain('Deluxe King')

      expect(body.roomForParty).toBe(true)
      expect((await calendar('&adults=6')).roomForParty).toBe(false)
      const old = await get<SiteCalendar>(`/api/book/${slug}/calendar?month=2020-01`)
      expect(old.status).toBe(400)
      expect((await get(`/api/book/${slug}/calendar?month=soon`)).status).toBe(400)
      expect((await get(`/api/book/nobody-has-this/calendar`)).status).toBe(404)
    })
  })

  describe('confirm', () => {
    let booked: SiteBooking

    it('books a confirmed booking_engine reservation, re-quoted, and tells the desk', async () => {
      const sent = await confirm({ total: '1', price: '1' }, '10.0.0.7')
      expect(sent.status).toBe(200)
      booked = sent.body
      expect(booked).toMatchObject({
        status: 'confirmed',
        firstName: 'Ada',
        roomTypeName: 'Deluxe King',
        planName: k.bar.name,
        nights: 2,
        rooms: 1,
        canCancel: true,
      })
      expect(booked.number).toMatch(/^VI-/)
      expect(booked.manageToken).toMatch(/^[A-Za-z0-9_-]{16}$/)
      const listed = typeIn((await rooms(day(10), 2, 2)).body, k.types.dlk.id)
      // The guest's price was ignored: the total is the quote's.
      expect(booked.total).toBe(listed.plans[0]?.total)
      expect(listed.left).toBe(5)

      const [row] = await t.db
        .select()
        .from(reservations)
        .where(
          and(eq(reservations.organizationId, k.orgId), eq(reservations.number, booked.number)),
        )
      expect(row).toMatchObject({
        source: 'booking_engine',
        status: 'confirmed',
        guarantee: 'none',
        depositDue: null,
        bookedByMemberId: null,
        bookedByName: 'Booking site',
        notes: 'Arriving around 15:00 · High floor, please',
      })
      const [created] = await auditFor(t, k.orgId, 'reservation.created', row?.id)
      expect(created).toMatchObject({
        actorName: 'Booking site',
        actorMemberId: null,
        actorUserId: null,
        deviceId: null,
        businessDate: '2026-11-25',
      })
      expect(created?.after).toMatchObject({ source: 'booking_engine', channel: 'Booking site' })
      expect((created?.after as { clientIpHash?: string } | undefined)?.clientIpHash).toMatch(
        /^[0-9a-f]{32}$/,
      )
      expect(JSON.stringify(created)).not.toContain('10.0.0.7')

      const sentTo = await t.db
        .select({ memberId: notifications.memberId })
        .from(notifications)
        .where(
          and(
            eq(notifications.kind, 'site_booking_received'),
            eq(notifications.eventKey, row?.id ?? ''),
          ),
        )
      expect(sentTo.map((n) => n.memberId)).toContain(k.frontDesk.memberId)
    })

    it("matches a profile on phone or email with both names, and never shows or messages the profile's contact", async () => {
      const rowOf = async (number: string) => {
        const [row] = await t.db
          .select({ id: reservations.id, guestId: reservations.guestId })
          .from(reservations)
          .where(and(eq(reservations.organizationId, k.orgId), eq(reservations.number, number)))
        return row
      }
      const guestOf = async (number: string) => (await rowOf(number))?.guestId
      const ada = await guestOf(booked.number)
      // A stranger with Ada's phone and another last name: a new guest, greeted by the name they
      // typed.
      const stranger = await confirm(
        { firstName: 'Mallam', lastName: 'Sani', email: 'sani@example.com' },
        '10.0.0.30',
      )
      expect(stranger.status).toBe(200)
      expect(stranger.body.firstName).toBe('Mallam')
      expect(await guestOf(stranger.body.number)).not.toBe(ada)
      const read = await get<SiteBooking>(`/api/book/manage/${stranger.body.manageToken}`)
      expect(read.body.firstName).toBe('Mallam')
      // Ada's email in other letters' case, another phone, her last name: her profile (Stage 4
      // brick 9's rule), still greeted as typed.
      const again = await confirm(
        {
          firstName: 'ADA',
          lastName: 'okafor',
          phone: '0809 552 9999',
          email: 'Ada.Okafor@example.com',
        },
        '10.0.0.32',
      )
      expect(await guestOf(again.body.number)).toBe(ada)
      expect(again.body.firstName).toBe('ADA')
      // Its messages go to the phone typed on the site, not the profile's.
      const facts = await loadFacts(t.db, (await rowOf(again.body.number))?.id ?? '')
      expect(facts?.guest).toMatchObject({
        phone: '+2348095529999',
        email: 'ada.okafor@example.com',
      })
      // Ada's phone and surname with another first name: someone else, a new guest.
      const sister = await confirm({ firstName: 'Ngozi', lastName: 'Okafor' }, '10.0.0.33')
      expect(sister.status).toBe(200)
      expect(await guestOf(sister.body.number)).not.toBe(ada)
    })

    it('returns the same booking for a double tap or a retry with the same key', async () => {
      const idempotencyKey = newId()
      const [a, b] = await Promise.all([confirm({ idempotencyKey }), confirm({ idempotencyKey })])
      expect(a.status).toBe(200)
      expect(b.status).toBe(200)
      expect(b.body.number).toBe(a.body.number)
      const again = await confirm({ idempotencyKey })
      expect(again.body.number).toBe(a.body.number)
      const [made] = await t.db
        .select({ n: count() })
        .from(reservations)
        .where(eq(reservations.idempotencyKey, idempotencyKey))
      expect(made?.n).toBe(1)
    })

    describe('the same guest twice', () => {
      const bisi = { firstName: 'Bisi', lastName: 'Alade', another: undefined }
      const stay = (from: number, contact: Record<string, string>) => ({
        ...bisi,
        arrival: day(from),
        departure: day(from + 2),
        ...contact,
      })
      type Refused = { booking?: { number: string; manageToken: string } }
      const bookedOn = async (from: number) => {
        const [row] = await t.db
          .select({ n: count() })
          .from(reservations)
          .where(
            and(
              eq(reservations.propertyId, k.vi.id),
              eq(reservations.arrival, day(from)),
              eq(reservations.status, 'confirmed'),
            ),
          )
        return row?.n
      }

      it('asks before a second booking for the same nights, by phone or by email', async () => {
        const contact = { phone: '0809 552 7001', email: 'bisi.alade@example.com' }
        const first = await confirm(stay(20, contact), '10.0.1.1')
        expect(first.status).toBe(200)
        const again = [
          stay(20, contact),
          stay(20, { ...contact, phone: '0809 552 7002' }),
          stay(20, { phone: '+2348095527001', email: '' }),
          // One night in common, email in other capitals.
          stay(21, { phone: '0809 552 7003', email: 'Bisi.Alade@Example.com' }),
        ]
        for (const input of again) {
          const refused = await confirm(input, '10.0.1.1')
          expect([refused.status, refused.body.code]).toEqual([409, 'ALREADY_BOOKED'])
          // Someone else could have typed the phone: neither the number nor the link.
          expect(refused.body.message).toBe(SITE_ALREADY_BOOKED)
          expect(JSON.stringify(refused.body)).not.toContain(first.body.number)
          expect(JSON.stringify(refused.body)).not.toContain(first.body.manageToken)
        }
        expect(await bookedOn(20)).toBe(1)

        // The browser that made it is told which booking, with its link.
        const mine = [first.body.manageToken]
        const own = await confirm({ ...stay(20, contact), mine }, '10.0.1.1')
        expect(own.body.message).toBe(SITE_ALREADY_BOOKED_HERE(first.body.number))
        expect((own.body as Refused).booking).toEqual({
          number: first.body.number,
          manageToken: first.body.manageToken,
        })
      })

      it('books another room once the guest says so, and other nights without asking', async () => {
        const contact = { phone: '0809 552 7011', email: 'bisi.two@example.com' }
        expect((await confirm(stay(24, contact), '10.0.1.2')).status).toBe(200)
        const another = await confirm({ ...stay(24, contact), another: true }, '10.0.1.2')
        expect(another.status).toBe(200)
        expect(await bookedOn(24)).toBe(2)
        // Arriving the day the first one leaves.
        expect((await confirm(stay(26, contact), '10.0.1.2')).status).toBe(200)
      })

      it('forgets a cancelled booking', async () => {
        const contact = { phone: '0809 552 7021', email: 'bisi.three@example.com' }
        const first = await confirm(stay(28, contact), '10.0.1.3')
        await post(`/api/book/manage/${first.body.manageToken}/cancel`, {}, '10.0.1.3')
        expect((await confirm(stay(28, contact), '10.0.1.3')).status).toBe(200)
      })

      it('lets only one of two tabs through at the same moment', async () => {
        const contact = { phone: '0809 552 7031', email: 'bisi.four@example.com' }
        const both = await Promise.all([
          confirm(stay(31, contact), '10.0.1.4'),
          confirm(stay(31, contact), '10.0.1.4'),
        ])
        expect(both.map((sent) => sent.status).sort()).toEqual([200, 409])
        expect(await bookedOn(31)).toBe(1)
      })
    })

    it('refuses the last room when it goes between the search and the booking', async () => {
      const stay = { roomTypeId: k.types.exk.id, arrival: day(45), departure: day(46) }
      const left = async () => typeIn((await rooms(day(45), 1)).body, k.types.exk.id).left
      expect((await confirm({ ...stay, rooms: 2 }, '10.0.1.5')).status).toBe(200)
      expect(await left()).toBe(1)
      expect((await confirm(stay, '10.0.1.6')).status).toBe(200)
      const late = await confirm({ ...stay, another: undefined, phone: '0809 552 7041', email: '' })
      expect(late).toEqual({ status: 409, body: { message: SITE_SOLD_OUT, code: 'SOLD_OUT' } })
      expect(await left()).toBe(0)
    })

    it('refuses a bot (the hidden field) and bad details without booking', async () => {
      expect((await confirm({ website: 'http://spam.example' })).status).toBe(400)
      const noPhone = await confirm({ phone: '' })
      expect(noPhone.body.message).toBe('Enter your phone number')
      expect((await confirm({ note: 'x'.repeat(301) })).status).toBe(400)
    })

    it('never sells past rooms left, whatever the overbooking limit', async () => {
      await t.db
        .update(roomTypes)
        .set({ overbookingLimit: 2 })
        .where(eq(roomTypes.id, k.types.exk.id))
      const stay = { roomTypeId: k.types.exk.id, arrival: day(40), departure: day(41) }
      const three = await confirm({ ...stay, rooms: 3 })
      expect(three.status).toBe(200)
      const listed = typeIn((await rooms(day(40), 1)).body, k.types.exk.id)
      expect(listed).toMatchObject({ left: 0, unavailable: 'sold_out', soldOutOn: day(40) })
      const fourth = await confirm(stay)
      expect(fourth).toEqual({
        status: 409,
        body: { message: SITE_SOLD_OUT, code: 'SOLD_OUT' },
      })
      // The desk may still use the limit.
      const desk = await book(t, k.gm.cookie, k.vi.id, [{ ...stay, ratePlanId: k.bar.id }])
      expect(desk.status).toBe(200)
      await t.db
        .update(roomTypes)
        .set({ overbookingLimit: 0 })
        .where(eq(roomTypes.id, k.types.exk.id))
    })

    it('lets one of the site and the desk take the last room, never both', async () => {
      const stay = { roomTypeId: k.types.exk.id, arrival: day(50), departure: day(51) }
      const two = await confirm({ ...stay, rooms: 2 })
      expect(two.status).toBe(200)
      const [site, desk] = await Promise.all([
        confirm(stay),
        book(t, k.gm.cookie, k.vi.id, [{ ...stay, ratePlanId: k.bar.id }]),
      ])
      expect([site.status, desk.status].filter((s) => s === 200)).toHaveLength(1)
      if (site.status !== 200) expect(site.body.message).toBe(SITE_SOLD_OUT)
      const [night] = await t.db
        .select({ booked: roomTypeInventory.booked })
        .from(roomTypeInventory)
        .where(
          and(
            eq(roomTypeInventory.roomTypeId, k.types.exk.id),
            eq(roomTypeInventory.date, day(50)),
          ),
        )
      expect(night?.booked).toBe(3)
    })

    describe('manage', () => {
      it('reads only its own booking by the token', async () => {
        const read = await get<SiteBooking>(`/api/book/manage/${booked.manageToken}`)
        expect(read.body.number).toBe(booked.number)
        expect((await get('/api/book/manage/AAAAAAAAAAAAAAAA')).status).toBe(404)
        expect((await get('/api/book/manage/not-a-token')).status).toBe(404)
      })

      it('cancels while free, releasing the nights, as the booking site', async () => {
        const before = typeIn((await rooms(day(10), 2, 2)).body, k.types.dlk.id).left
        const cancelled = await post<SiteBooking>(
          `/api/book/manage/${booked.manageToken}/cancel`,
          {},
        )
        expect(cancelled.status).toBe(200)
        expect(cancelled.body).toMatchObject({ status: 'cancelled', canCancel: false })
        expect(typeIn((await rooms(day(10), 2, 2)).body, k.types.dlk.id).left).toBe(before + 1)
        const [row] = await t.db
          .select({ id: reservations.id, endedByName: reservations.endedByName })
          .from(reservations)
          .where(
            and(eq(reservations.organizationId, k.orgId), eq(reservations.number, booked.number)),
          )
        expect(row?.endedByName).toBe('Booking site')
        const [event] = await auditFor(t, k.orgId, 'reservation.cancelled', row?.id)
        expect(event).toMatchObject({
          actorName: 'Booking site',
          actorMemberId: null,
          reason: SITE_CANCEL_REASON,
        })
      })

      it('cancels a booking of several rooms in one go', async () => {
        const two = await confirm({ arrival: day(70), departure: day(71), rooms: 2 })
        expect(two.status).toBe(200)
        const cancelled = await post<SiteBooking>(
          `/api/book/manage/${two.body.manageToken}/cancel`,
          {},
        )
        expect(cancelled.body).toMatchObject({ status: 'cancelled' })
        expect(cancelled.status).toBe(200)
      })

      it('cancels a booking with nothing paid at any time, free (decision 0056)', async () => {
        const late = await confirm({ arrival: day(1), departure: day(2) })
        expect(late.status).toBe(200)
        expect(late.body).toMatchObject({ canCancel: true, cancelCharge: null })
        const cancelled = await post(`/api/book/manage/${late.body.manageToken}/cancel`, {})
        expect(cancelled.status).toBe(200)
      })
    })
  })

  it('limits a sender who confirms too often', async () => {
    const limited = createTestApp(url ?? '', { rateLimit: true })
    try {
      let last = 0
      for (let i = 0; i < 11; i++) {
        const response = await limited.app.request(`/api/book/${slug}/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' },
          body: '{}',
        })
        last = response.status
      }
      expect(last).toBe(429)
    } finally {
      await limited.close()
    }
  })
})
