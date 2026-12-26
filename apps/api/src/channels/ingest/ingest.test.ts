// OTA bookings coming in, against the test database (spec: docs/specs/stage-4-ota-bookings.md):
// new, change and cancellation through the desk's services as the channel; a replay is a no-op; an
// older revision ignored; a change before its booking waits, then applies; a cancellation of an
// unknown booking ignored; an unmapped room, another currency, an in-house guest need a look (and
// Try again after the fix); card data dropped before storing; guest matching; an overbooking taken,
// flagged, alerted and closed on channels, cleared by a move or a cancel; the last room raced with
// the desk; another group, an Ikeja-only GM and the webhook's secret.
import {
  addDays,
  CHANNEL_WAIT_MINUTES,
  type ChannelIncoming,
  demoProviderRatePlanId,
  demoProviderRoomTypeId,
  type HomeDesk,
  newId,
  type RatePlanView,
  type ReservationDetail,
} from '@vento/shared'
import { and, count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../../approvals/testing.ts'
import { channelConnections, channelEvents } from '../../db/schema/channels.ts'
import { notifications } from '../../db/schema/notifications.ts'
import { guests, reservations, stayNights, stays } from '../../db/schema/reservations.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { switchFeature } from '../../features/switches.ts'
import { type DemoRevisionInput, demoRevision } from '../../integrations/channels/mock/bookings.ts'
import { newWebhookToken, sealSecret } from '../../paystack/secrets.ts'
import { TERMS } from '../../rates/testing.ts'
import { bookStay, detailOf, modify } from '../../reservations/change/testing.ts'
import { DAY, type KoraBooking, koraBooking } from '../../reservations/testing.ts'
import { limitTo, type Person, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { pushHotel } from '../push.ts'
import { processEvent } from './process.ts'
import { pullHotel } from './pull.ts'
import { purgeOldGuestDetails, storeRevisions } from './store.ts'

// Phones the test database has never seen: earlier runs leave their guests behind, and two
// profiles on one number never match (the matching rule).
const freshDigits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

const url = process.env.TEST_DATABASE_URL
const HOUR = 60 * 60_000

describe.skipIf(!url)('bookings from channels', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  const deps = { db: t.db, channels: t.channels }
  let k: KoraBooking
  let ikejaGm: Person
  let connection: typeof channelConnections.$inferSelect
  let clock = Date.parse('2026-11-25T08:00:00Z')
  // Each revision a little later than the last, as Channex stamps them.
  const tick = () => {
    clock += 1000
    return new Date(clock)
  }

  const room = (roomTypeId: string, ratePlanId = k.bar.id) => ({
    providerRoomTypeId: demoProviderRoomTypeId(roomTypeId),
    providerRatePlanId: demoProviderRatePlanId(roomTypeId, ratePlanId),
  })
  const revision = (patch: Partial<DemoRevisionInput> = {}) =>
    demoRevision({
      status: 'new',
      channelName: 'Booking.com',
      reference: `47${Math.floor(Math.random() * 1e8)}`,
      bookingId: newId(),
      arrival: addDays(DAY, 17),
      departure: addDays(DAY, 19),
      ...room(k.types.dlk.id),
      nightPrice: '180000.00',
      guest: { name: 'Ada', surname: 'Okafor', mail: 'ada@guest.example', phone: '+2348030001111' },
      paidBy: 'ota',
      at: tick(),
      ...patch,
    })
  // Stores and works a revision, as the ingest job does.
  const send = async (fetched: ReturnType<typeof demoRevision>, now = new Date()) => {
    const [id] = await storeRevisions(t.db, connection, [fetched])
    if (!id) return { id: null, result: null }
    const result = await processEvent(deps, id, now)
    return { id, result }
  }
  const eventOf = async (id: string | null) => {
    const [row] = await t.db
      .select()
      .from(channelEvents)
      .where(eq(channelEvents.id, id ?? ''))
    if (!row) throw new Error('no event')
    return row
  }
  const reservationOf = async (reference: string) => {
    const [row] = await t.db
      .select()
      .from(reservations)
      .where(
        and(eq(reservations.propertyId, k.vi.id), eq(reservations.channelReference, reference)),
      )
    return row
  }
  const incoming = (cookie: string, input: Record<string, unknown> = {}) =>
    t.rpc<ChannelIncoming & { message?: string }>(cookie, 'channels/incoming', {
      propertyId: k.vi.id,
      ...input,
    })

  beforeAll(async () => {
    k = await koraBooking(t)
    await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'on', reason: 'Tests' })
    ikejaGm = await person(t, k.orgId, 'Musa Bello', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    await t.rpc(k.sade.cookie, 'channels/connect', { propertyId: k.vi.id, provider: 'demo' })
    const rows = [k.types.dlk, k.types.exk, k.types.stq].map((type) => ({
      channelId: 'booking_com',
      roomTypeId: type.id,
      ratePlanId: k.bar.id,
      on: true,
    }))
    const saved = await t.rpc(k.sade.cookie, 'channels/saveMapping', { propertyId: k.vi.id, rows })
    expect(saved.status).toBe(200)
    const [row] = await t.db
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.propertyId, k.vi.id))
    if (!row) throw new Error('not connected')
    connection = row
    // The resync the mapping queued, out of the way.
    await pushHotel(deps, k.vi.id)
  })

  it('takes a new booking as the channel, at its prices, with the card dropped before storing', async () => {
    const fetched = revision()
    expect(JSON.stringify(fetched.raw)).not.toContain('411111')
    expect(fetched.raw.card_removed).toBe(true)
    const { id, result } = await send(fetched)
    expect(result).toBe('taken')
    const reference = fetched.summary.channelReference ?? ''
    const booked = await reservationOf(reference)
    expect(booked).toMatchObject({
      status: 'confirmed',
      source: 'ota',
      channelName: 'Booking.com',
      channelPaidBy: 'ota',
      bookedByName: 'Booking.com',
      bookedByMemberId: null,
      guarantee: 'none',
      depositDue: null,
      overbooked: false,
      quotedTotal: '360000.00',
    })
    const nights = await t.db
      .select({ sold: stayNights.soldPrice })
      .from(stayNights)
      .innerJoin(stays, eq(stays.id, stayNights.stayId))
      .where(eq(stays.reservationId, booked?.id ?? ''))
    expect(nights.map((n) => n.sold)).toEqual(['180000.00', '180000.00'])
    const event = await eventOf(id)
    expect(event).toMatchObject({ result: 'taken', reservationId: booked?.id, kind: 'new' })
    expect(event.ackedAt).not.toBeNull()
    expect(t.demoChannels.acked).toContain(fetched.summary.providerRevisionId)
    const [audit] = await auditFor(t, k.orgId, 'reservation.created', booked?.id)
    expect(audit?.actorName).toBe('Booking.com')
    expect(audit?.after).toMatchObject({
      channel: 'Booking.com',
      reference,
      revisionId: fetched.summary.providerRevisionId,
    })
    const told = await t.db
      .select({ kind: notifications.kind })
      .from(notifications)
      .where(eq(notifications.eventKey, `channel-booking:${booked?.id}`))
    expect(told.length).toBeGreaterThan(0)
    // The desk's page shows where it came from.
    const detail = await detailOf(t, k.frontDesk.cookie, booked?.id ?? '')
    expect(detail.channel).toEqual({
      name: 'Booking.com',
      reference,
      paidBy: 'ota',
      overbooked: false,
    })
  })

  it('stores a replayed revision once and books once', async () => {
    const fetched = revision()
    await send(fetched)
    const again = await storeRevisions(t.db, connection, [fetched])
    expect(again).toEqual([])
    const [n] = await t.db
      .select({ n: count() })
      .from(reservations)
      .where(eq(reservations.channelReference, fetched.summary.channelReference ?? ''))
    expect(n?.n).toBe(1)
  })

  it('applies a change as the channel and ignores an older revision', async () => {
    const base = { reference: `47${Date.now() % 1e8}`, bookingId: newId() }
    const first = revision(base)
    const older = revision({ ...base, status: 'modified', at: new Date(clock - 500) })
    await send(first)
    const changed = revision({
      ...base,
      status: 'modified',
      arrival: addDays(DAY, 18),
      departure: addDays(DAY, 20),
      nightPrice: '190000.00',
    })
    expect((await send(changed)).result).toBe('taken')
    const booked = await reservationOf(base.reference)
    expect(booked).toMatchObject({ arrival: addDays(DAY, 18), quotedTotal: '380000.00' })
    const detail = await detailOf(t, k.frontDesk.cookie, booked?.id ?? '')
    expect(detail.activity.some((a) => a.actorName === 'Booking.com')).toBe(true)
    // Stamped before the change it came after: nothing moves.
    const late = await send(older)
    expect(late.result).toBe('ignored_older')
    expect((await reservationOf(base.reference))?.arrival).toBe(addDays(DAY, 18))
  })

  it('cancels as the channel with no penalty; a second cancel and a later change are ignored', async () => {
    const base = { reference: `48${Date.now() % 1e8}`, bookingId: newId() }
    await send(revision(base))
    expect((await send(revision({ ...base, status: 'cancelled' }))).result).toBe('taken')
    const booked = await reservationOf(base.reference)
    expect(booked).toMatchObject({
      status: 'cancelled',
      endReason: 'other',
      endReasonText: 'Cancelled by Booking.com',
      endedByName: 'Booking.com',
    })
    const twice = await send(revision({ ...base, status: 'cancelled' }))
    expect(twice.result).toBe('ignored_older')
    const after = await send(revision({ ...base, status: 'modified', nightPrice: '1.00' }))
    expect(after.result).toBe('ignored_older')
    expect((await reservationOf(base.reference))?.status).toBe('cancelled')
  })

  it('keeps a change that came before its booking, and applies it when the booking arrives', async () => {
    const base = { reference: `49${Date.now() % 1e8}`, bookingId: newId() }
    const created = revision(base)
    const changed = revision({ ...base, status: 'modified', departure: addDays(DAY, 20) })
    const early = await send(changed)
    expect(early.result).toBe('waiting')
    expect((await send(created)).result).toBe('taken')
    expect((await eventOf(early.id)).result).toBe('taken')
    expect((await reservationOf(base.reference))?.departure).toBe(addDays(DAY, 20))
  })

  it('needs a look when a change waited 20 minutes for a booking that never came', async () => {
    const changed = revision({ status: 'modified' })
    const early = await send(changed)
    expect(early.result).toBe('waiting')
    await processEvent(
      deps,
      early.id ?? '',
      new Date(Date.now() + CHANNEL_WAIT_MINUTES * 60_000 + 1000),
    )
    const event = await eventOf(early.id)
    expect(event.result).toBe('needs_look')
    expect(event.message).toContain('never reached Vento')
  })

  it('ignores a cancellation of a booking Vento never had, and the booking arriving after it', async () => {
    const base = { reference: `50${Date.now() % 1e8}`, bookingId: newId() }
    const created = revision(base)
    expect((await send(revision({ ...base, status: 'cancelled' }))).result).toBe('ignored_unknown')
    expect((await send(created)).result).toBe('ignored_older')
    expect(await reservationOf(base.reference)).toBeUndefined()
  })

  it('needs a look for an unmapped room type, and takes it on Try again once mapped', async () => {
    const fetched = revision({
      ...room(k.types.jrs.id),
      arrival: addDays(DAY, 30),
      departure: addDays(DAY, 31),
    })
    const { id, result } = await send(fetched)
    expect(result).toBe('needs_look')
    const event = await eventOf(id)
    expect(event.message).toContain('not mapped')
    // Told to the GM and revenue manager.
    const told = await t.db
      .select({ kind: notifications.kind })
      .from(notifications)
      .where(eq(notifications.kind, 'channel_booking_needs_look'))
    expect(told.length).toBeGreaterThan(0)
    const desk = await t.rpc<{ message?: string }>(k.frontDesk.cookie, 'channels/retry', {
      propertyId: k.vi.id,
      eventId: id,
    })
    expect(desk.status).toBe(403)
    await t.rpc(k.sade.cookie, 'channels/saveMapping', {
      propertyId: k.vi.id,
      rows: [k.types.dlk, k.types.exk, k.types.stq, k.types.jrs].map((type) => ({
        channelId: 'booking_com',
        roomTypeId: type.id,
        ratePlanId: k.bar.id,
        on: true,
      })),
    })
    const retried = await t.rpc<{ message?: string }>(k.sade.cookie, 'channels/retry', {
      propertyId: k.vi.id,
      eventId: id,
    })
    expect(retried.status).toBe(200)
    expect((await eventOf(id)).result).toBe('taken')
    const [audit] = await auditFor(t, k.orgId, 'channel_event.retried', id ?? '')
    expect(audit?.actorName).toBe('Sade Bakare')
    const list = await incoming(k.sade.cookie)
    expect(list.status).toBe(200)
    const row = list.data.items.find((item) => item.id === id)
    expect(row).toMatchObject({
      result: 'taken',
      retriedByName: 'Sade Bakare',
      guestName: 'Ada Okafor',
    })
  })

  it('needs a look for a booking in another currency', async () => {
    const { id, result } = await send(revision({ currency: 'USD' }))
    expect(result).toBe('needs_look')
    expect((await eventOf(id)).message).toContain('USD')
  })

  it('needs a look for a change to a guest already checked in', async () => {
    const base = { reference: `51${Date.now() % 1e8}`, bookingId: newId() }
    await send(revision(base))
    const booked = await reservationOf(base.reference)
    // As check-in leaves it, for this rule only.
    await t.db
      .update(reservations)
      .set({ status: 'checked_in' })
      .where(eq(reservations.id, booked?.id ?? ''))
    const changed = await send(
      revision({ ...base, status: 'modified', departure: addDays(DAY, 21) }),
    )
    expect(changed.result).toBe('needs_look')
    expect((await eventOf(changed.id)).message).toContain('checked in')
    await t.db
      .update(reservations)
      .set({ status: 'confirmed' })
      .where(eq(reservations.id, booked?.id ?? ''))
  })

  it('matches a guest on phone or email with both names (brick 9), never changing the profile', async () => {
    // Eight digits, not a 13-digit timestamp: card scrubbing blanks a Luhn-valid run of 13 or more.
    const mail = `kunle.${freshDigits()}@guest.example`
    const phone = `+23480${freshDigits()}`
    const a = revision({ guest: { name: 'Kunle', surname: 'Adeyemi', mail, phone } })
    // Another email on the same phone, the names in other letters: the same profile.
    const b = revision({
      guest: { name: 'KUNLE', surname: 'ADÉYEMI', mail: `x${mail}`, phone },
    })
    // The same phone with another last name (a family's number): a new profile.
    const c = revision({ guest: { name: 'Bisi', surname: 'Okon', mail: null, phone } })
    // The same phone and surname with another first name: a new profile too.
    const d = revision({ guest: { name: 'Tayo', surname: 'Adeyemi', mail: null, phone } })
    for (const r of [a, b, c, d]) await send(r)
    const ids = await Promise.all(
      [a, b, c, d].map(
        async (r) => (await reservationOf(r.summary.channelReference ?? ''))?.guestId,
      ),
    )
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
    expect(ids[3]).not.toBe(ids[0])
    const [g] = await t.db
      .select()
      .from(guests)
      .where(eq(guests.id, ids[0] ?? ''))
    expect(g).toMatchObject({ email: mail, firstName: 'Kunle', lastName: 'Adeyemi' })
  })

  it("takes a blacklisted guest's OTA booking and puts it under Needs attention", async () => {
    const phone = `+23490${freshDigits()}`
    const dates = { arrival: addDays(DAY, 70), departure: addDays(DAY, 71) }
    const first = revision({
      ...dates,
      guest: { name: 'Femi', surname: 'Bassey', mail: null, phone },
    })
    await send(first)
    const guestId = (await reservationOf(first.summary.channelReference ?? ''))?.guestId ?? ''
    await t.db
      .update(guests)
      .set({ blacklisted: true, blacklistReason: 'Left without paying', blacklistedAt: new Date() })
      .where(eq(guests.id, guestId))
    // Even where the hotel blocks blacklisted guests: the channel already said yes.
    await t.db
      .update(properties)
      .set({ blockBlacklistedGuests: true })
      .where(eq(properties.id, k.vi.id))
    try {
      const again = revision({
        ...dates,
        guest: { name: 'Femi', surname: 'Bassey', mail: null, phone },
      })
      expect((await send(again)).result).toBe('taken')
      const booked = await reservationOf(again.summary.channelReference ?? '')
      expect(booked).toMatchObject({ guestId, blacklistedGuestBooked: true, status: 'confirmed' })
      // The owner's daily report lists it.
      const [audit] = await auditFor(t, k.orgId, 'reservation.created', booked?.id)
      expect(audit?.after).toMatchObject({
        exception: 'blacklisted_guest_booked',
        blacklistReason: 'Left without paying',
      })
      const home = await t.rpc<HomeDesk>(k.frontDesk.cookie, 'home/desk', { propertyId: k.vi.id })
      expect(home.data.blacklistedBookings).toContainEqual(
        expect.objectContaining({ reservationId: booked?.id, reason: 'Left without paying' }),
      )
    } finally {
      await t.db
        .update(properties)
        .set({ blockBlacklistedGuests: false })
        .where(eq(properties.id, k.vi.id))
    }
  })

  it('takes an OTA booking past the limit as overbooked, alerts, closes channels and clears on a move', async () => {
    const date = addDays(DAY, 40)
    const exk = {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: date,
      departure: addDays(date, 1),
    }
    for (let i = 0; i < 3; i++) await bookStay(t, k.frontDesk.cookie, k.vi.id, exk)
    const fetched = revision({
      ...room(k.types.exk.id),
      arrival: date,
      departure: addDays(date, 1),
    })
    const { result } = await send(fetched)
    expect(result).toBe('overbooked')
    const booked = await reservationOf(fetched.summary.channelReference ?? '')
    expect(booked).toMatchObject({ status: 'confirmed', overbooked: true })
    const [flagged] = await auditFor(t, k.orgId, 'reservation.overbooked', booked?.id)
    expect(flagged?.after).toMatchObject({
      nights: [{ date, roomTypeName: 'Executive King', short: 1 }],
    })
    const alert = await t.db
      .select({ subject: notifications.subject })
      .from(notifications)
      .where(eq(notifications.kind, 'channel_overbooked'))
    expect(alert.some((a) => (a.subject as { number: string }).number === booked?.number)).toBe(
      true,
    )
    // Channels get 0 for the night.
    await pushHotel(deps, k.vi.id)
    expect(
      t.demoChannels.lastAvailability(
        `demo-${k.vi.id}`,
        demoProviderRoomTypeId(k.types.exk.id),
        date,
      ),
    ).toBe(0)
    // Home's Needs attention lists it.
    const home = await t.rpc<{ overbooked: { number: string }[] }>(k.gm.cookie, 'home/hotel', {
      propertyId: k.vi.id,
    })
    expect(home.data.overbooked?.map((o) => o.number)).toContain(booked?.number)
    // Relocated to a Deluxe King at the desk: it fits, and the flag clears.
    const detail: ReservationDetail = await detailOf(t, k.gm.cookie, booked?.id ?? '')
    const stay = detail.stays[0]
    if (!stay) throw new Error('no stay')
    const moved = await modify(t, k.gm.cookie, {
      reservationId: detail.id,
      stayId: stay.id,
      version: stay.version,
      arrival: stay.arrival,
      departure: stay.departure,
      roomTypeId: k.types.dlk.id,
      adults: stay.adults,
      children: stay.children,
    })
    expect(moved.status).toBe(200)
    expect((await reservationOf(fetched.summary.channelReference ?? ''))?.overbooked).toBe(false)
    const [cleared] = await auditFor(t, k.orgId, 'reservation.overbooking_cleared', booked?.id)
    expect(cleared).toBeDefined()
  })

  it('clears an overbooking when the OTA cancels it', async () => {
    const date = addDays(DAY, 41)
    const exk = {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: date,
      departure: addDays(date, 1),
    }
    for (let i = 0; i < 3; i++) await bookStay(t, k.frontDesk.cookie, k.vi.id, exk)
    const base = { reference: `52${Date.now() % 1e8}`, bookingId: newId(), ...room(k.types.exk.id) }
    await send(revision({ ...base, arrival: date, departure: addDays(date, 1) }))
    expect((await reservationOf(base.reference))?.overbooked).toBe(true)
    await send(
      revision({ ...base, status: 'cancelled', arrival: date, departure: addDays(date, 1) }),
    )
    expect(await reservationOf(base.reference)).toMatchObject({
      status: 'cancelled',
      overbooked: false,
    })
  })

  it('never sells the last room twice when an OTA booking races a desk booking', async () => {
    const date = addDays(DAY, 50)
    const exk = {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: date,
      departure: addDays(date, 1),
    }
    for (let i = 0; i < 2; i++) await bookStay(t, k.frontDesk.cookie, k.vi.id, exk)
    const fetched = revision({
      ...room(k.types.exk.id),
      arrival: date,
      departure: addDays(date, 1),
    })
    const [id] = await storeRevisions(t.db, connection, [fetched])
    const [desk, ota] = await Promise.allSettled([
      bookStay(t, k.frontDesk.cookie, k.vi.id, exk),
      processEvent(deps, id ?? ''),
    ])
    const booked = await reservationOf(fetched.summary.channelReference ?? '')
    expect(ota.status).toBe('fulfilled')
    expect(booked?.status).toBe('confirmed')
    if (desk.status === 'fulfilled') {
      // The desk got the last room: the OTA's booking is kept and flagged.
      expect(booked?.overbooked).toBe(true)
    } else {
      expect(booked?.overbooked).toBe(false)
    }
    const confirmed = await t.db
      .select({ n: count() })
      .from(stays)
      .where(
        and(
          eq(stays.roomTypeId, k.types.exk.id),
          eq(stays.arrival, date),
          eq(stays.status, 'confirmed'),
        ),
      )
    expect(confirmed[0]?.n).toBe(desk.status === 'fulfilled' ? 4 : 3)
  })

  it('works a demo booking end to end: new, change, cancel and overbooked', async () => {
    for (const kind of ['new', 'modify', 'cancel', 'overbooked'] as const) {
      const sent = await t.rpc<{ eventId: string; message?: string }>(
        k.sade.cookie,
        'channels/demoBooking',
        {
          propertyId: k.vi.id,
          kind,
        },
      )
      expect(sent.status, `${kind}: ${sent.data.message}`).toBe(200)
      const event = await eventOf(sent.data.eventId)
      expect(event.result).toBe(kind === 'overbooked' ? 'overbooked' : 'taken')
    }
  })

  it('keeps another group and an Ikeja-only GM out, and the webhook finds only its own hotel', async () => {
    const other = await t.signUp('Other Owner')
    await t.createOrganization(other.cookie, 'Other Hotels')
    const [event] = await t.db
      .select({ id: channelEvents.id })
      .from(channelEvents)
      .where(eq(channelEvents.propertyId, k.vi.id))
      .limit(1)
    const foreign = await t.rpc(other.cookie, 'channels/incoming', { propertyId: k.vi.id })
    expect([403, 404]).toContain(foreign.status)
    const foreignRetry = await t.rpc(other.cookie, 'channels/retry', {
      propertyId: k.vi.id,
      eventId: event?.id,
    })
    expect([403, 404]).toContain(foreignRetry.status)
    const ikeja = await incoming(ikejaGm.cookie)
    expect([403, 404]).toContain(ikeja.status)
    // Nothing from VI shows at Ikeja.
    const atIkeja = await t.rpc<ChannelIncoming>(ikejaGm.cookie, 'channels/incoming', {
      propertyId: k.ikeja.id,
    })
    expect(atIkeja.status).toBe(200)
    expect(atIkeja.data.items).toEqual([])
    // The webhook: an unknown secret is not found; the hotel's own answers.
    const unknown = await t.app.request('/webhooks/channels/not-a-real-secret', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'booking', payload: { revision_id: 'x' } }),
    })
    expect(unknown.status).toBe(404)
    const webhook = newWebhookToken()
    await t.db
      .update(channelConnections)
      .set({ webhookTokenHash: webhook.hash, webhookTokenSealed: sealSecret(webhook.token) })
      .where(eq(channelConnections.id, connection.id))
    const known = await t.app.request(`/webhooks/channels/${webhook.token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'booking', payload: { revision_id: 'x' } }),
    })
    expect(known.status).toBe(200)
  })

  // Rooms of different types on one booking, as Channex sends them (the demo sends one type).
  const withRooms = (
    fetched: ReturnType<typeof demoRevision>,
    rooms: { roomTypeId: string; arrival: string; departure: string; price?: string }[],
  ) => {
    fetched.raw.rooms = rooms.map((r) => {
      const days: Record<string, string> = {}
      for (let d = r.arrival; d < r.departure; d = addDays(d, 1)) days[d] = r.price ?? '180000.00'
      return {
        room_type_id: demoProviderRoomTypeId(r.roomTypeId),
        rate_plan_id: demoProviderRatePlanId(r.roomTypeId, k.bar.id),
        checkin_date: r.arrival,
        checkout_date: r.departure,
        days,
        occupancy: { adults: 2, children: 0, infants: 0 },
      }
    })
    return fetched
  }
  const staysOf = async (reference: string) => {
    const booked = await reservationOf(reference)
    return t.db
      .select({ roomTypeId: stays.roomTypeId, arrival: stays.arrival, departure: stays.departure })
      .from(stays)
      .where(eq(stays.reservationId, booked?.id ?? ''))
  }
  const BAR_ROWS = () =>
    [k.types.dlk, k.types.exk, k.types.stq, k.types.jrs].map((type) => ({
      channelId: 'booking_com',
      roomTypeId: type.id,
      ratePlanId: k.bar.id,
      on: true,
    }))

  it('leaves the nights alone when a revision on a plan priced before taxes only changes the notes', async () => {
    const plan = await t.rpc<RatePlanView & { message?: string }>(k.gm.cookie, 'ratePlans/create', {
      propertyId: k.vi.id,
      name: 'OTA before taxes',
      code: 'OTX',
      pricing: 'own',
      roomTypes: [{ roomTypeId: k.types.stq.id, weekday: '99000' }],
      ...TERMS,
      pricesIncludeTaxes: false,
    })
    expect(plan.status).toBe(200)
    const rows = [
      ...BAR_ROWS(),
      { channelId: 'expedia', roomTypeId: k.types.stq.id, ratePlanId: plan.data.id, on: true },
    ]
    expect(
      (await t.rpc(k.sade.cookie, 'channels/saveMapping', { propertyId: k.vi.id, rows })).status,
    ).toBe(200)
    const base = {
      reference: `51${Date.now() % 1e8}`,
      bookingId: newId(),
      ...room(k.types.stq.id, plan.data.id),
      nightPrice: '150000.00',
    }
    expect((await send(revision(base))).result).toBe('taken')
    const booked = await reservationOf(base.reference)
    const nightsNow = () =>
      t.db
        .select({ id: stayNights.id, sold: stayNights.soldPrice, at: stayNights.updatedAt })
        .from(stayNights)
        .innerJoin(stays, eq(stays.id, stayNights.stayId))
        .where(eq(stays.reservationId, booked?.id ?? ''))
    const before = await nightsNow()
    // Stored before taxes, below the channel's all-in price.
    expect(Number(before[0]?.sold)).toBeLessThan(150000)
    const notes = await send(revision({ ...base, status: 'modified', notes: 'Arriving late' }))
    expect(notes.result).toBe('taken')
    expect(await nightsNow()).toEqual(before)
    expect(await auditFor(t, k.orgId, 'reservation.modified', booked?.id)).toHaveLength(0)
    await t.rpc(k.sade.cookie, 'channels/saveMapping', { propertyId: k.vi.id, rows: BAR_ROWS() })
  })

  it('pairs each room with its stay by room type and dates, not by position', async () => {
    const base = { reference: `52${Date.now() % 1e8}`, bookingId: newId() }
    const first = withRooms(revision(base), [
      { roomTypeId: k.types.dlk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 23) },
      { roomTypeId: k.types.exk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 23) },
    ])
    expect((await send(first)).result).toBe('taken')
    // Sent the other way round, the Executive King one night longer.
    const changed = withRooms(revision({ ...base, status: 'modified' }), [
      { roomTypeId: k.types.exk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 24) },
      { roomTypeId: k.types.dlk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 23) },
    ])
    expect((await send(changed)).result).toBe('taken')
    const after = await staysOf(base.reference)
    expect(after).toEqual(
      expect.arrayContaining([
        { roomTypeId: k.types.dlk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 23) },
        { roomTypeId: k.types.exk.id, arrival: addDays(DAY, 21), departure: addDays(DAY, 24) },
      ]),
    )
    // Both rooms changed at once: which is which can't be told, so a person looks.
    const both = withRooms(revision({ ...base, status: 'modified' }), [
      { roomTypeId: k.types.exk.id, arrival: addDays(DAY, 22), departure: addDays(DAY, 25) },
      { roomTypeId: k.types.dlk.id, arrival: addDays(DAY, 22), departure: addDays(DAY, 24) },
    ])
    const look = await send(both)
    expect(look.result).toBe('needs_look')
    expect((await eventOf(look.id)).message).toContain("can't tell which is which")
  })

  it('works a revision once when two pulls run at the same time', async () => {
    const fetched = revision()
    await storeRevisions(t.db, connection, [fetched])
    await Promise.all([pullHotel(deps, k.vi.id), pullHotel(deps, k.vi.id)])
    const [n] = await t.db
      .select({ n: count() })
      .from(reservations)
      .where(eq(reservations.channelReference, fetched.summary.channelReference ?? ''))
    expect(n?.n).toBe(1)
  })

  it('removes the guest’s details from revisions older than 90 days once worked', async () => {
    const fetched = revision()
    const { id } = await send(fetched)
    await t.db
      .update(channelEvents)
      .set({ receivedAt: new Date(Date.now() - 91 * 24 * HOUR) })
      .where(eq(channelEvents.id, id ?? ''))
    expect(await purgeOldGuestDetails(t.db)).toBeGreaterThan(0)
    const event = await eventOf(id)
    expect(JSON.stringify(event.raw)).not.toContain('ada@guest.example')
    expect(event.raw).toMatchObject({ guest_removed: true })
    expect(event.channelReference).toBe(fetched.summary.channelReference)
  })

  it('shows initials and no Try again to someone who sets up channels but can’t manage bookings', async () => {
    const off = (allowed: boolean) =>
      t.rpc(k.owner.cookie, 'permissions/set', {
        role: 'revenue_manager',
        permission: 'reservation.manage',
        allowed,
        limit: null,
        reason: 'Revenue looks after rates only here',
      })
    const unmapped = revision({
      ...room(k.types.jrs.id, k.bb.id),
      arrival: addDays(DAY, 40),
      departure: addDays(DAY, 41),
    })
    const { id } = await send(unmapped)
    expect((await eventOf(id)).result).toBe('needs_look')
    expect((await off(false)).status).toBe(200)
    try {
      const list = await incoming(k.sade.cookie)
      const row = list.data.items.find((item) => item.id === id)
      expect(row).toMatchObject({ guestName: 'A. O.', canRetry: false })
      expect(list.data.items.every((item) => item.reservation === null)).toBe(true)
      const retry = await t.rpc(k.sade.cookie, 'channels/retry', {
        propertyId: k.vi.id,
        eventId: id,
      })
      expect(retry.status).toBe(403)
    } finally {
      await off(true)
    }
  })
})
