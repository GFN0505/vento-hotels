// Channel manager against the test database (spec: docs/specs/stage-4-channel-send.md): connect
// and map with Demo channels, the `ari_change` rows written by bookings, cancellations, changes,
// out of order and rate edits (only for a connected hotel), coalescing, the values read after
// commit (Available, never the overbooking limit; all-in prices, derived plans; the three
// restrictions), only mapped rows, retries and "covered by a later push", the alert once, the
// full resync window, the Channex key sealed, another group, an Ikeja-only GM and the switch off.
import {
  addDays,
  CHANNEL_DEBOUNCE_SECONDS,
  CHANNEL_RATES_QUIET_SECONDS,
  CHANNEL_WINDOW_DAYS,
  type ChannelLog,
  type ChannelSettings,
  type ChannelStatus,
  demoProviderRatePlanId,
  demoProviderRoomTypeId,
  newId,
  type TaxSetup,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { ariChanges, channelConnections, channelPushes } from '../db/schema/channels.ts'
import { notifications } from '../db/schema/notifications.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { taxNamed } from '../finance/testing.ts'
import { ChannexProvider } from '../integrations/channels/channex/client.ts'
import { DEMO_FAILURE, DemoChannelsProvider } from '../integrations/channels/mock/provider.ts'
import { ChannelProviderRejected, type PushResult } from '../integrations/channels/provider.ts'
import { bookStay, cancel, fieldsOf, modify, noShow } from '../reservations/change/testing.ts'
import { DAY, type KoraBooking, koraBooking, quote } from '../reservations/testing.ts'
import { outOfOrder, roomsOf } from '../tape-chart/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { noteAriChanges } from './changes.ts'
import { BUSY_RETRY_SECONDS, runPushJob } from './job.ts'
import { coalesce, covers, hotelsToPush, PUSH_WENT_WRONG, pushHotel } from './push.ts'
import { CHANNEX_PROPERTY_TAKEN } from './settings.ts'

const url = process.env.TEST_DATABASE_URL
const MINUTE = 60_000

describe.skipIf(!url)('channels', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  const deps = { db: t.db, channels: t.channels }
  let k: KoraBooking
  let ikejaGm: Person
  const demoId = () => `demo-${k.vi.id}`

  const settings = (cookie: string, propertyId = k.vi.id) =>
    t.rpc<ChannelSettings & { message?: string }>(cookie, 'channels/settings', { propertyId })
  const status = (cookie: string, propertyId = k.vi.id) =>
    t.rpc<ChannelStatus & { message?: string }>(cookie, 'channels/status', { propertyId })
  const log = (cookie: string, input: Record<string, unknown> = {}) =>
    t.rpc<ChannelLog & { message?: string }>(cookie, 'channels/log', {
      propertyId: k.vi.id,
      ...input,
    })
  const connectDemo = (cookie: string, propertyId = k.vi.id) =>
    t.rpc<ChannelSettings & { message?: string }>(cookie, 'channels/connect', {
      propertyId,
      provider: 'demo',
    })
  const mapRow = (channelId: string, roomTypeId: string, ratePlanId: string, on = true) => ({
    channelId,
    roomTypeId,
    ratePlanId,
    on,
  })
  const pending = (propertyId = k.vi.id) =>
    t.db
      .select({
        kind: ariChanges.kind,
        roomTypeId: ariChanges.roomTypeId,
        ratePlanId: ariChanges.ratePlanId,
        from: ariChanges.fromDate,
        to: ariChanges.toDate,
      })
      .from(ariChanges)
      .where(and(eq(ariChanges.propertyId, propertyId), isNull(ariChanges.pushId)))
  const exkRoom = (date: string) => ({
    roomTypeId: k.types.exk.id,
    ratePlanId: k.bar.id,
    arrival: date,
    departure: addDays(date, 1),
  })
  const available = (roomTypeId: string, date: string) =>
    t.demoChannels.lastAvailability(demoId(), demoProviderRoomTypeId(roomTypeId), date)
  const rateOf = (roomTypeId: string, ratePlanId: string, date: string) =>
    t.demoChannels.lastRate(demoId(), demoProviderRatePlanId(roomTypeId, ratePlanId), date)
  // Drains what's waiting, as the job does, once rates held to go together are due.
  const drain = async (now = new Date(Date.now() + 4 * MINUTE)) => {
    const outcome = await pushHotel(deps, k.vi.id, now)
    expect(['sent', 'idle']).toContain(outcome)
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'on', reason: 'Tests' })
    ikejaGm = await person(t, k.orgId, 'Musa Bello', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
  })

  it('writes nothing for a hotel that is not connected', async () => {
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 40)))
    expect(await pending()).toEqual([])
    expect((await status(k.gm.cookie)).data.state).toBe('not_connected')
  })

  it('connects Demo channels, audited, and lists the channels (rates.edit only)', async () => {
    const desk = await connectDemo(k.frontDesk.cookie)
    expect(desk.status).toBe(403)
    const connected = await connectDemo(k.sade.cookie)
    expect(connected.status).toBe(200)
    expect(connected.data.connection?.channels.map((c) => c.name)).toEqual([
      'Booking.com',
      'Expedia',
      'Airbnb',
    ])
    expect(connected.data.connection?.keyHint).toBeNull()
    const [audit] = await auditFor(t, k.orgId, 'channel_connection.connected')
    expect(audit?.actorName).toBe('Sade Bakare')
    // Nothing is mapped yet: a resync is queued but sends nothing.
    expect((await status(k.gm.cookie)).data.state).toBe('nothing_mapped')
    await drain()
    expect(t.demoChannels.pushesFor(demoId())).toHaveLength(0)
  })

  it('refuses a mapping row for an unknown channel', async () => {
    const bad = await t.rpc<{ message: string }>(k.sade.cookie, 'channels/saveMapping', {
      propertyId: k.vi.id,
      rows: [mapRow('vrbo', k.types.exk.id, k.bar.id)],
    })
    expect(bad.status).toBe(400)
  })

  it('maps every room type on BAR and sends 500 days of only the mapped rows', async () => {
    const rows = Object.values(k.types).flatMap((type) => [
      mapRow('booking_com', type.id, k.bar.id),
      mapRow('expedia', type.id, k.bar.id),
    ])
    const saved = await t.rpc<ChannelSettings>(k.sade.cookie, 'channels/saveMapping', {
      propertyId: k.vi.id,
      rows,
    })
    expect(saved.status).toBe(200)
    expect(saved.data.mapping.filter((row) => row.on)).toHaveLength(8)
    const [audit] = await auditFor(t, k.orgId, 'channel_mapping.changed')
    expect(audit?.after).toBeTruthy()
    await drain()
    const [push] = t.demoChannels.pushesFor(demoId()).slice(-1)
    if (!push) throw new Error('nothing pushed')
    // One provider rate plan per room type on BAR (the channels share it), 500 nights each.
    const plans = new Set(push.batch.rates.map((rate) => rate.providerRatePlanId))
    expect(plans).toEqual(
      new Set(Object.values(k.types).map((type) => demoProviderRatePlanId(type.id, k.bar.id))),
    )
    expect(push.batch.rates.some((r) => r.providerRatePlanId.includes(k.bb.id))).toBe(false)
    const exkNights = push.batch.availability.filter(
      (v) => v.providerRoomTypeId === demoProviderRoomTypeId(k.types.exk.id),
    )
    expect(exkNights).toHaveLength(CHANNEL_WINDOW_DAYS)
    expect(exkNights[0]?.date).toBe(DAY)
    expect(exkNights.at(-1)?.date).toBe(addDays(DAY, CHANNEL_WINDOW_DAYS - 1))
    // The night booked before connecting counts: 3 Executive Kings, 1 sold.
    expect(available(k.types.exk.id, addDays(DAY, 40))).toBe(2)
    const resync = await t.db
      .select()
      .from(channelPushes)
      .where(and(eq(channelPushes.propertyId, k.vi.id), eq(channelPushes.kind, 'full_resync')))
    expect(resync.map((row) => [row.status, row.fromDate, row.toDate])).toContainEqual([
      'sent',
      DAY,
      addDays(DAY, CHANNEL_WINDOW_DAYS - 1),
    ])
    expect((await status(k.gm.cookie)).data.state).toBe('up_to_date')
  })

  it('pushes a booking, a modification, a cancellation and a no-show as availability', async () => {
    const date = addDays(DAY, 30)
    const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    expect(await pending()).toEqual([
      { kind: 'availability', roomTypeId: k.types.exk.id, ratePlanId: null, from: date, to: date },
    ])
    expect((await status(k.gm.cookie)).data.state).toBe('sending')
    await drain()
    expect(available(k.types.exk.id, date)).toBe(2)

    const moved = await modify(
      t,
      k.frontDesk.cookie,
      fieldsOf(booked, { arrival: addDays(date, 1), departure: addDays(date, 2) }),
    )
    expect(moved.status).toBe(200)
    expect((await pending()).map((c) => [c.kind, c.roomTypeId, c.from, c.to])).toEqual([
      ['availability', k.types.exk.id, date, addDays(date, 1)],
    ])
    await drain()
    expect(available(k.types.exk.id, date)).toBe(3)
    expect(available(k.types.exk.id, addDays(date, 1))).toBe(2)

    expect((await cancel(t, k.frontDesk.cookie, booked.id)).status).toBe(200)
    await drain()
    expect(available(k.types.exk.id, addDays(date, 1))).toBe(3)

    const today = await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(DAY))
    await drain()
    expect(available(k.types.exk.id, DAY)).toBe(2)
    expect((await noShow(t, k.frontDesk.cookie, today.id)).status).toBe(200)
    expect((await pending()).map((c) => c.from)).toEqual([DAY])
    await drain()
    expect(available(k.types.exk.id, DAY)).toBe(3)
  })

  it('pushes out of order and never adds the overbooking limit (floored at 0)', async () => {
    const date = addDays(DAY, 50)
    await t.db
      .update(roomTypes)
      .set({ overbookingLimit: 2 })
      .where(eq(roomTypes.id, k.types.exk.id))
    try {
      for (let i = 0; i < 3; i++) {
        await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
      }
      await drain()
      expect(available(k.types.exk.id, date)).toBe(0)
      // A fourth inside the limit: still 0 on the channels, never -1 or the limit's 2.
      await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
      await drain()
      expect(available(k.types.exk.id, date)).toBe(0)
    } finally {
      await t.db
        .update(roomTypes)
        .set({ overbookingLimit: 0 })
        .where(eq(roomTypes.id, k.types.exk.id))
    }
    const [room] = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id)
    if (!room) throw new Error('no rooms')
    const from = addDays(DAY, 60)
    const ooo = await outOfOrder(t, k.gm.cookie, {
      propertyId: k.vi.id,
      roomId: room.id,
      from,
      backInService: addDays(from, 2),
    })
    expect(ooo.status).toBe(200)
    expect((await pending()).map((c) => [c.roomTypeId, c.from, c.to])).toEqual([
      [k.types.jrs.id, from, addDays(from, 1)],
    ])
    await drain()
    expect(available(k.types.jrs.id, from)).toBe(7)
    expect(available(k.types.jrs.id, addDays(from, 2))).toBe(8)
  })

  it('coalesces a burst of changes into one push', async () => {
    const date = addDays(DAY, 70)
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(date, 1)))
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(date, 2)))
    const before = t.demoChannels.pushesFor(demoId()).length
    await drain()
    expect(t.demoChannels.pushesFor(demoId())).toHaveLength(before + 1)
    const [row] = await t.db
      .select()
      .from(channelPushes)
      .where(and(eq(channelPushes.propertyId, k.vi.id), eq(channelPushes.kind, 'change')))
      .orderBy(sql`${channelPushes.createdAt} desc`)
      .limit(1)
    expect(row?.ranges).toEqual([
      {
        kind: 'availability',
        roomTypeId: k.types.exk.id,
        ratePlanId: null,
        from: date,
        to: addDays(date, 2),
      },
    ])
    expect(row?.status).toBe('sent')
  })

  it('pushes a date price and restrictions all-in, and the derived plan with its parent', async () => {
    // Breakfast follows BAR: map it for Deluxe King on Booking.com too.
    const saved = await t.rpc<ChannelSettings>(k.sade.cookie, 'channels/saveMapping', {
      propertyId: k.vi.id,
      rows: [mapRow('booking_com', k.types.dlk.id, k.bb.id)],
    })
    expect(saved.status).toBe(200)
    await drain()
    const date = addDays(DAY, 80)
    const set = await t.rpc<{ message?: string }>(k.gm.cookie, 'rates/setDates', {
      ratePlanId: k.bar.id,
      batchId: newId(),
      roomTypeIds: [k.types.dlk.id],
      from: date,
      to: date,
      prices: [{ roomTypeId: k.types.dlk.id, price: '165000' }],
      minStay: 2,
      closedToArrival: true,
    })
    expect(set.status).toBe(200)
    const kinds = (await pending()).map((c) => [c.kind, c.roomTypeId, c.ratePlanId, c.from])
    expect(kinds).toEqual(
      expect.arrayContaining([
        ['rates', k.types.dlk.id, k.bar.id, date],
        ['restrictions', k.types.dlk.id, k.bar.id, date],
      ]),
    )
    await drain()
    const bar = rateOf(k.types.dlk.id, k.bar.id, date)
    expect(bar).toMatchObject({ stopSell: false, closedToArrival: true, minStayArrival: 2 })
    // All-in, as the desk and the booking site quote one night at base occupancy (min stay 2:
    // the quote is for two nights, the channel's rate is per night).
    const quoted = await quote(t, k.gm.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: addDays(date, -1),
      departure: date,
    })
    expect(quoted.status).toBe(200)
    const bb = rateOf(k.types.dlk.id, k.bb.id, date)
    expect(bb).toBeDefined()
    expect(Number(bb?.rate)).toBeGreaterThan(Number(bar?.rate))

    // Closing the night: stop sell.
    await t.rpc(k.gm.cookie, 'rates/setDates', {
      ratePlanId: k.bar.id,
      batchId: newId(),
      roomTypeIds: [k.types.dlk.id],
      from: date,
      to: date,
      closed: true,
    })
    await drain()
    expect(rateOf(k.types.dlk.id, k.bar.id, date)?.stopSell).toBe(true)
  })

  it('queues a push for the reverted price on Undo, the derived plan with it (fix brief D40)', async () => {
    await drain()
    const date = addDays(DAY, 84)
    const priceOf = async (planId: string) => {
      await drain()
      return rateOf(k.types.dlk.id, planId, date)?.rate
    }
    const set = await t.rpc<{ batchId: string }>(k.gm.cookie, 'rates/setDates', {
      ratePlanId: k.bar.id,
      batchId: newId(),
      roomTypeIds: [k.types.dlk.id],
      from: date,
      to: date,
      prices: [{ roomTypeId: k.types.dlk.id, price: '199000' }],
    })
    expect(set.status).toBe(200)
    const changed = { bar: await priceOf(k.bar.id), bb: await priceOf(k.bb.id) }
    const undo = await t.rpc<{ restored: number }>(k.gm.cookie, 'rates/undoDates', {
      ratePlanId: k.bar.id,
      batchId: set.data.batchId,
    })
    expect(undo.data.restored).toBe(1)
    expect((await pending()).map((c) => [c.kind, c.roomTypeId, c.ratePlanId, c.from])).toEqual(
      expect.arrayContaining([['rates', k.types.dlk.id, k.bar.id, date]]),
    )
    const reverted = { bar: await priceOf(k.bar.id), bb: await priceOf(k.bb.id) }
    expect(reverted.bar).not.toBe(changed.bar)
    expect(Number(reverted.bar)).toBeLessThan(Number(changed.bar))
    // Breakfast follows its parent back down.
    expect(Number(reverted.bb)).toBeLessThan(Number(changed.bb))
    expect(Number(reverted.bb)).toBeGreaterThan(Number(reverted.bar))
  })

  it('prices one night as the quote does', async () => {
    const date = addDays(DAY, 90)
    const quoted = await quote(t, k.gm.cookie, k.vi.id, {
      roomTypeId: k.types.stq.id,
      ratePlanId: k.bar.id,
      arrival: date,
      departure: addDays(date, 1),
    })
    expect(quoted.status).toBe(200)
    expect(rateOf(k.types.stq.id, k.bar.id, date)?.rate).toBe(quoted.data.totals.total)
  })

  it('retries a failed push, re-reading values, and alerts the GM and revenue once', async () => {
    const fail = await t.rpc(k.sade.cookie, 'channels/demoFailNext', { propertyId: k.vi.id })
    expect(fail.status).toBe(200)
    const date = addDays(DAY, 100)
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    const start = new Date()
    expect(await pushHotel(deps, k.vi.id, start)).toBe('failed')
    const [row] = await t.db
      .select()
      .from(channelPushes)
      .where(and(eq(channelPushes.propertyId, k.vi.id), eq(channelPushes.status, 'retrying')))
    expect(row?.message).toBe(DEMO_FAILURE)
    expect(row?.nextAttemptAt?.getTime()).toBe(start.getTime() + MINUTE)
    const failing = await status(k.gm.cookie)
    expect(failing.data.state).toBe('failing')
    expect(failing.data.retryAt).toBe(new Date(start.getTime() + MINUTE).toISOString())
    const shown = await log(k.gm.cookie, { status: 'retrying' })
    expect(shown.data.items[0]?.message).toBe(DEMO_FAILURE)
    // Not due yet: nothing goes.
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 10_000))).toBe('idle')

    // Two more failures (1 and 5 minutes on): the third tells the GM and revenue managers.
    t.channels.demo.failNextPush(demoId())
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 2 * MINUTE))).toBe('failed')
    t.channels.demo.failNextPush(demoId())
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 8 * MINUTE))).toBe('failed')
    t.channels.demo.failNextPush(demoId())
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 30 * MINUTE))).toBe('failed')
    const alerts = await t.db
      .select({ memberId: notifications.memberId, eventKey: notifications.eventKey })
      .from(notifications)
      .where(
        and(eq(notifications.organizationId, k.orgId), eq(notifications.kind, 'channels_failing')),
      )
    expect(new Set(alerts.map((a) => a.eventKey)).size).toBe(1)
    expect(new Set(alerts.map((a) => a.memberId))).toEqual(
      new Set([k.gm.memberId, k.sade.memberId]),
    )

    // A room sold meanwhile: the retry sends the value as it is now.
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 2 * 60 * MINUTE))).toBe('sent')
    expect(available(k.types.exk.id, date)).toBe(1)
    const [retried] = await t.db
      .select()
      .from(channelPushes)
      .where(eq(channelPushes.id, row?.id ?? ''))
    expect(retried).toMatchObject({ status: 'sent', attempts: 5, message: DEMO_FAILURE })
    const [connection] = await t.db
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.propertyId, k.vi.id))
    expect(connection).toMatchObject({ failedAttempts: 0, alertedAt: null })
    expect((await status(k.gm.cookie)).data.state).toBe('up_to_date')
  })

  it('marks a failure covered by a later full resync', async () => {
    t.channels.demo.failNextPush(demoId())
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 110)))
    expect(await pushHotel(deps, k.vi.id)).toBe('failed')
    const resync = await t.rpc(k.gm.cookie, 'channels/resync', { propertyId: k.vi.id })
    expect(resync.status).toBe(200)
    const [audit] = await auditFor(t, k.orgId, 'channel_sync.resync_requested')
    expect(audit?.actorName).toBe('Tunde Bello')
    expect(await pushHotel(deps, k.vi.id)).toBe('sent')
    const covered = await log(k.gm.cookie, { status: 'covered' })
    expect(covered.data.items.some((item) => item.message === DEMO_FAILURE)).toBe(true)
    const sent = await log(k.gm.cookie, { status: 'sent' })
    expect(sent.data.items[0]).toMatchObject({
      kind: 'full_resync',
      roomTypes: 'All room types',
      from: DAY,
      to: addDays(DAY, CHANNEL_WINDOW_DAYS - 1),
      requestedByName: 'Tunde Bello',
    })
  })

  it('keeps the Channex key sealed, shown as its last 4 only', async () => {
    const key = 'chx-live-key-0123456789abcd'
    const providerPropertyId = '716305c4-561a-4561-a187-7f5b8aeb5920'
    const original = t.channels.channex
    // Down at Connect: refused with Channex's words.
    const down = await t.rpc<{ message: string }>(k.sade.cookie, 'channels/connect', {
      propertyId: k.ikeja.id,
      provider: 'channex',
      providerPropertyId,
      apiKey: key,
    })
    expect(down.status).toBe(503)
    expect(down.data.message).toBe("Channex isn't answering. Try again in a minute.")
    t.channels.channex = new ChannexProvider({
      baseUrl: 'https://channex.invalid/api/v1',
      fetch: async (input) => {
        const path = String(input)
        const body = path.includes('/properties/')
          ? { data: { id: providerPropertyId, attributes: { title: 'Kora Ikeja' } } }
          : path.includes('/channels')
            ? { data: [], meta: { page: 1, limit: 100, total: 0 } }
            : { data: [] }
        return new Response(JSON.stringify(body), { status: 200 })
      },
    })
    try {
      const connected = await t.rpc<ChannelSettings>(k.sade.cookie, 'channels/connect', {
        propertyId: k.ikeja.id,
        provider: 'channex',
        providerPropertyId,
        apiKey: key,
      })
      expect(connected.status).toBe(200)
      expect(connected.data.connection?.keyHint).toBe('••••abcd')
      expect(JSON.stringify(connected.data)).not.toContain(key)
      const [row] = await t.db
        .select()
        .from(channelConnections)
        .where(eq(channelConnections.propertyId, k.ikeja.id))
      expect(row?.apiKeySealed).toBeTruthy()
      expect(row?.apiKeySealed).not.toContain(key)
      const audits = await auditFor(t, k.orgId, 'channel_connection.connected')
      expect(JSON.stringify(audits)).not.toContain(key)
      // One Channex property feeds one hotel.
      const twice = await t.rpc<{ message: string }>(k.owner.cookie, 'channels/connect', {
        propertyId: k.ph.id,
        provider: 'channex',
        providerPropertyId,
        apiKey: key,
      })
      expect(twice.status).toBe(400)
      expect(twice.data.message).toBe(CHANNEX_PROPERTY_TAKEN)
    } finally {
      t.channels.channex = original
      await t.rpc(k.sade.cookie, 'channels/disconnect', {
        propertyId: k.ikeja.id,
        reason: 'Test connection only',
      })
    }
  })

  it('refreshes what Channex has on the saved key, keeping the mapping', async () => {
    const original = t.channels.channex
    const providerPropertyId = 'b7e2c1a4-5a5f-4b6f-9a53-2f1d8c0e7a11'
    const key = 'refresh-key-for-tests-wxyz'
    const refresh = (cookie: string, propertyId = k.ikeja.id) =>
      t.rpc<ChannelSettings & { message?: string }>(cookie, 'channels/refresh', { propertyId })
    const refreshed = () => auditFor(t, k.orgId, 'channel_connection.refreshed')
    const resyncs = () =>
      t.db.select().from(channelPushes).where(eq(channelPushes.propertyId, k.ikeja.id))
    let channels: { id: string; attributes: Record<string, unknown> }[] = []
    let mode: 'up' | 'down' | 'reconnected' = 'up'
    const keys = new Set<string | null>()
    t.channels.channex = new ChannexProvider({
      baseUrl: 'https://channex.invalid/api/v1',
      fetch: async (input, init) => {
        const path = String(input)
        keys.add(new Headers(init?.headers).get('user-api-key'))
        if (mode === 'down') throw new Error('no network')
        if (mode === 'reconnected') {
          await t.db
            .update(channelConnections)
            .set({ apiKeySealed: 'another key' })
            .where(eq(channelConnections.propertyId, k.ikeja.id))
        }
        const body = path.includes('/properties/')
          ? { data: { id: providerPropertyId, attributes: { title: 'Kora Ikeja' } } }
          : path.includes('/channels')
            ? { data: channels, meta: { page: 1, limit: 100, total: channels.length } }
            : { data: [] }
        return new Response(JSON.stringify(body), { status: 200 })
      },
    })
    try {
      expect((await refresh(k.sade.cookie)).data.message).toBe('Connect a channel manager first.')
      const connected = await t.rpc<ChannelSettings>(k.sade.cookie, 'channels/connect', {
        propertyId: k.ikeja.id,
        provider: 'channex',
        providerPropertyId,
        apiKey: key,
      })
      expect(connected.data.connection?.channels).toEqual([])
      const pushes = (await resyncs()).length

      // Nothing new: nothing recorded.
      expect((await refresh(k.sade.cookie)).status).toBe(200)
      expect(await refreshed()).toEqual([])

      channels = [
        {
          id: 'chan-1',
          attributes: { title: 'Vento', channel: 'BookingCom', is_active: true },
        },
      ]
      const found = await refresh(k.sade.cookie)
      expect(found.status).toBe(200)
      expect(found.data.connection?.channels).toHaveLength(1)
      expect(found.data.mapping).toEqual(connected.data.mapping)
      expect(keys).toEqual(new Set([key]))
      expect(await resyncs()).toHaveLength(pushes)
      const audits = await refreshed()
      expect(audits).toHaveLength(1)
      expect(JSON.stringify([audits, found.data])).not.toContain(key)

      // Not answering: the lists stay as they were.
      mode = 'down'
      expect((await refresh(k.sade.cookie)).status).toBe(503)
      expect((await settings(k.sade.cookie, k.ikeja.id)).data.connection?.channels).toHaveLength(1)

      // A GM of another hotel (another group: with the other calls, below).
      expect([403, 404]).toContain((await refresh(ikejaGm.cookie, k.vi.id)).status)

      // Reconnected on another key meanwhile: the old key's answer isn't saved.
      mode = 'reconnected'
      channels = []
      expect((await refresh(k.sade.cookie)).status).toBe(409)
      expect((await settings(k.sade.cookie, k.ikeja.id)).data.connection?.channels).toHaveLength(1)
    } finally {
      t.channels.channex = original
      await t.rpc(k.sade.cookie, 'channels/disconnect', {
        propertyId: k.ikeja.id,
        reason: 'Test connection only',
      })
    }
  })

  it('keeps another group out and an Ikeja-only GM to Ikeja', async () => {
    // The other group has the module too: it is the hotel id that keeps it out.
    const [theirs] = await t.db
      .select({ organizationId: properties.organizationId })
      .from(properties)
      .where(eq(properties.id, k.otherHotel.id))
    if (!theirs) throw new Error('no other group')
    await switchFeature(t.db, theirs.organizationId, {
      feature: 'booking_engine',
      to: 'on',
      reason: 'Tests',
    })
    expect((await settings(k.other.cookie)).status).toBe(404)
    expect((await status(k.other.cookie)).status).toBe(404)
    expect((await log(k.other.cookie)).status).toBe(404)
    expect((await connectDemo(k.other.cookie)).status).toBe(404)
    const refresh = await t.rpc(k.other.cookie, 'channels/refresh', { propertyId: k.vi.id })
    expect(refresh.status).toBe(404)
    const ikeja = await settings(ikejaGm.cookie)
    expect([403, 404]).toContain(ikeja.status)
    expect([403, 404]).toContain((await log(ikejaGm.cookie)).status)
    expect([403, 404]).toContain((await status(ikejaGm.cookie)).status)
    expect((await settings(ikejaGm.cookie, k.ikeja.id)).status).toBe(200)
    expect((await status(ikejaGm.cookie, k.ikeja.id)).data.state).toBe('not_connected')
  })

  it('turns everything off with the booking engine switch', async () => {
    // A change waiting when the switch goes off is dropped by the next push, not kept for ever.
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 121)))
    expect(await pending()).toHaveLength(1)
    await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'off', reason: 'Tests' })
    try {
      expect((await settings(k.gm.cookie)).status).toBe(403)
      expect((await status(k.gm.cookie)).data.state).toBe('off')
      expect(await pushHotel(deps, k.vi.id)).toBe('off')
      expect(await pending()).toEqual([])
      expect(await hotelsToPush(deps)).not.toContain(k.vi.id)
      // Off: nothing is written at all.
      await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 120)))
      expect(await pending()).toEqual([])
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'booking_engine', to: 'on', reason: 'Tests' })
    }
    await drain()
  })

  const setPrice = (roomTypeId: string, date: string, price: string) =>
    t.rpc(k.gm.cookie, 'rates/setDates', {
      ratePlanId: k.bar.id,
      batchId: newId(),
      roomTypeIds: [roomTypeId],
      from: date,
      to: date,
      prices: [{ roomTypeId, price }],
    })

  it('sends a sold room at once while a refused price waits for its retry', async () => {
    const refusing = new (class extends DemoChannelsProvider {
      override async pushAri(...args: Parameters<DemoChannelsProvider['pushAri']>) {
        if (args[1].rates.length > 0) throw new ChannelProviderRejected('Refused a price')
        return t.demoChannels.pushAri(...args)
      }
    })()
    const refused = { ...deps, channels: { ...t.channels, demo: refusing } }
    await setPrice(k.types.dlk.id, addDays(DAY, 140), '171000')
    const start = new Date(Date.now() + 4 * MINUTE)
    expect(await pushHotel(refused, k.vi.id, start)).toBe('failed')
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 141)))
    await setPrice(k.types.dlk.id, addDays(DAY, 142), '172000')
    // The retry is a minute away: the sold room goes now, the new price waits for the retry.
    const soon = new Date(start.getTime() + 10_000)
    expect(await hotelsToPush(deps, soon)).toContain(k.vi.id)
    expect(await pushHotel(refused, k.vi.id, soon)).toBe('sent')
    expect(available(k.types.exk.id, addDays(DAY, 141))).toBe(2)
    expect((await pending()).every((change) => change.kind === 'rates')).toBe(true)
    expect(await hotelsToPush(deps, soon)).not.toContain(k.vi.id)
    // Still failing on the calendar: the price hasn't gone.
    expect((await status(k.gm.cookie)).data.state).toBe('failing')
    const due = new Date(start.getTime() + 2 * MINUTE)
    expect(await hotelsToPush(deps, due)).toContain(k.vi.id)
    expect(await pushHotel(deps, k.vi.id, due)).toBe('sent')
    expect(await pending()).toEqual([])
    expect(rateOf(k.types.dlk.id, k.bar.id, addDays(DAY, 142))).toBeDefined()
  })

  it("doesn't count sold rooms sent ahead of a retry towards the alert", async () => {
    const attempts = async () => {
      const [row] = await t.db
        .select({ n: channelConnections.failedAttempts })
        .from(channelConnections)
        .where(eq(channelConnections.propertyId, k.vi.id))
      return row?.n
    }
    t.channels.demo.failNextPush(demoId())
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 144)))
    const start = new Date()
    expect(await pushHotel(deps, k.vi.id, start)).toBe('failed')
    expect(await attempts()).toBe(1)
    t.channels.demo.failNextPush(demoId())
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 145)))
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 5_000))).toBe('failed')
    expect(await attempts()).toBe(1)
    // Both retry together, on the first one's schedule: one more failure, counted once.
    t.channels.demo.failNextPush(demoId())
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + MINUTE))).toBe('failed')
    expect(await attempts()).toBe(2)
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 2 * MINUTE))).toBe('idle')
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 7 * MINUTE))).toBe('sent')
    expect(await attempts()).toBe(0)
  })

  it('sends rooms sold in a failed push with the next room change, before their retry', async () => {
    t.channels.demo.failNextPush(demoId())
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 152)))
    const start = new Date()
    expect(await pushHotel(deps, k.vi.id, start)).toBe('failed')
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 154)))
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 5_000))).toBe('sent')
    expect(available(k.types.exk.id, addDays(DAY, 152))).toBe(2)
    expect(available(k.types.exk.id, addDays(DAY, 154))).toBe(2)
    // Nothing is left to retry.
    expect((await status(k.gm.cookie)).data.state).toBe('up_to_date')
  })

  it('groups prices set one after the other into one push, a sold room not waiting for them', async () => {
    const date = addDays(DAY, 146)
    await setPrice(k.types.dlk.id, date, '173000')
    await setPrice(k.types.exk.id, addDays(date, 1), '274000')
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    const asked: number[] = []
    const followUp = async (_hotel: string, seconds: number) => {
      asked.push(seconds)
    }
    const before = t.demoChannels.pushesFor(demoId()).length
    expect(await runPushJob(deps, k.vi.id, followUp)).toBe('sent')
    const [sold] = t.demoChannels.pushesFor(demoId()).slice(-1)
    expect(sold?.batch.availability).toHaveLength(1)
    expect(sold?.batch.rates).toEqual([])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toBeGreaterThan(CHANNEL_DEBOUNCE_SECONDS)
    expect(asked[0]).toBeLessThanOrEqual(CHANNEL_RATES_QUIET_SECONDS)
    // Nothing else to send yet: the job asks to be woken when the prices are due.
    expect(await runPushJob(deps, k.vi.id, followUp)).toBe('idle')
    expect(asked).toHaveLength(2)
    const later = new Date(Date.now() + (CHANNEL_RATES_QUIET_SECONDS + 1) * 1000)
    expect(await runPushJob(deps, k.vi.id, followUp, later)).toBe('sent')
    expect(asked).toHaveLength(2)
    const pushes = t.demoChannels.pushesFor(demoId())
    expect(pushes).toHaveLength(before + 2)
    const nights = new Set(pushes.at(-1)?.batch.rates.map((rate) => rate.date))
    expect(nights).toEqual(new Set([date, addDays(date, 1)]))
  })

  it("keeps the provider's task ids on the push", async () => {
    const tasks = new (class extends DemoChannelsProvider {
      override async pushAri(): Promise<PushResult> {
        return { values: 1, taskIds: ['task-one'] }
      }
    })()
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 148)))
    expect(await pushHotel({ ...deps, channels: { ...t.channels, demo: tasks } }, k.vi.id)).toBe(
      'sent',
    )
    const shown = await log(k.gm.cookie, { status: 'sent' })
    expect(shown.data.items[0]?.providerTaskIds).toEqual(['task-one'])
  })

  it('answers busy while another worker holds the hotel, and takes over a stale claim', async () => {
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 150)))
    const now = new Date()
    await t.db
      .update(channelConnections)
      .set({ pushingSince: new Date(now.getTime() - MINUTE) })
      .where(eq(channelConnections.propertyId, k.vi.id))
    const asked: [string, number][] = []
    const followUp = async (hotel: string, seconds: number) => {
      asked.push([hotel, seconds])
    }
    expect(await runPushJob(deps, k.vi.id, followUp, now)).toBe('busy')
    expect(asked).toEqual([[k.vi.id, BUSY_RETRY_SECONDS]])
    expect(await pending()).toHaveLength(1)
    // Six minutes on, the claim is stale (its worker died): another takes over and sends.
    await t.db
      .update(channelConnections)
      .set({ pushingSince: new Date(now.getTime() - 6 * MINUTE) })
      .where(eq(channelConnections.propertyId, k.vi.id))
    expect(await pushHotel(deps, k.vi.id, now)).toBe('sent')
    expect(available(k.types.exk.id, addDays(DAY, 150))).toBe(2)
  })

  it('asks for a follow-up push when changes commit while a push is sending', async () => {
    const scope = { organizationId: k.orgId, propertyId: k.vi.id }
    const date = addDays(DAY, 160)
    let claimMoved = false
    const busy = new (class extends DemoChannelsProvider {
      override async pushAri(...args: Parameters<DemoChannelsProvider['pushAri']>) {
        const [, , beat] = args
        const [before] = await t.db
          .select({ at: channelConnections.pushingSince })
          .from(channelConnections)
          .where(eq(channelConnections.propertyId, k.vi.id))
        await beat?.()
        const [after] = await t.db
          .select({ at: channelConnections.pushingSince })
          .from(channelConnections)
          .where(eq(channelConnections.propertyId, k.vi.id))
        claimMoved = Boolean(before?.at && after?.at && after.at > before.at)
        // A booking commits at the desk mid-push.
        await noteAriChanges(t.db, scope, [
          {
            kind: 'availability',
            roomTypeId: k.types.stq.id,
            ratePlanId: null,
            from: date,
            to: date,
          },
        ])
        return t.demoChannels.pushAri(...args)
      }
    })()
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(date))
    const asked: number[] = []
    const outcome = await runPushJob(
      { ...deps, channels: { ...t.channels, demo: busy } },
      k.vi.id,
      async (_hotel, seconds) => {
        asked.push(seconds)
      },
      new Date(Date.now() - MINUTE),
    )
    expect(outcome).toBe('sent')
    expect(claimMoved).toBe(true)
    expect(asked).toEqual([CHANNEL_DEBOUNCE_SECONDS])
    await drain()
    expect(await pending()).toEqual([])
  })

  it('logs our own failures in plain words, never the error text', async () => {
    const broken = new (class extends DemoChannelsProvider {
      override async pushAri(): Promise<PushResult> {
        throw new Error('connection to 10.0.0.5 refused: internal detail')
      }
    })()
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 170)))
    const start = new Date()
    expect(
      await pushHotel({ ...deps, channels: { ...t.channels, demo: broken } }, k.vi.id, start),
    ).toBe('failed')
    const shown = await log(k.gm.cookie, { status: 'retrying' })
    expect(shown.data.items[0]?.message).toBe(PUSH_WENT_WRONG)
    expect(JSON.stringify(shown.data)).not.toContain('10.0.0.5')
    expect(await pushHotel(deps, k.vi.id, new Date(start.getTime() + 2 * MINUTE))).toBe('sent')
  })

  it('closes a mapping row turned off once (stop sell), then stops sending it', async () => {
    const saved = await t.rpc<ChannelSettings>(k.sade.cookie, 'channels/saveMapping', {
      propertyId: k.vi.id,
      rows: [mapRow('booking_com', k.types.dlk.id, k.bb.id, false)],
    })
    expect(saved.status).toBe(200)
    await drain()
    const date = addDays(DAY, 200)
    expect(rateOf(k.types.dlk.id, k.bb.id, date)).toMatchObject({ rate: null, stopSell: true })
    // Deluxe King still sells on BAR: its rooms aren't closed.
    expect(available(k.types.dlk.id, date)).toBeGreaterThan(0)
    const before = t.demoChannels.pushesFor(demoId()).length
    await t.rpc(k.sade.cookie, 'channels/resync', { propertyId: k.vi.id })
    await drain()
    const [last] = t.demoChannels.pushesFor(demoId()).slice(before)
    expect(
      last?.batch.rates.some(
        (r) => r.providerRatePlanId === demoProviderRatePlanId(k.types.dlk.id, k.bb.id),
      ),
    ).toBe(false)
  })

  it('queues a full resync when a tax rate is scheduled', async () => {
    const setup = (await t.rpc<TaxSetup>(k.finance.cookie, 'taxes/get', { propertyId: k.vi.id }))
      .data
    const sc = taxNamed(setup, 'Service charge')
    const scheduled = await t.rpc(k.finance.cookie, 'taxes/schedule', {
      propertyId: k.vi.id,
      taxId: sc.id,
      version: sc.version,
      stop: false,
      ratePercent: '12.5',
      categories: ['accommodation', 'food', 'beverage', 'events'],
      startsOn: addDays(DAY, 30),
      source: 'Board meeting',
      reason: 'Staff pool review',
    })
    expect(scheduled.status).toBe(200)
    const queued = await t.db
      .select()
      .from(channelPushes)
      .where(
        and(
          eq(channelPushes.propertyId, k.vi.id),
          eq(channelPushes.kind, 'full_resync'),
          eq(channelPushes.status, 'queued'),
        ),
      )
    expect(queued).toHaveLength(1)
    await drain()
  })

  it('disconnects with a reason, keeps the mapping and writes no more changes', async () => {
    const none = await t.rpc(k.gm.cookie, 'channels/disconnect', {
      propertyId: k.vi.id,
      reason: '',
    })
    expect(none.status).toBe(400)
    const off = await t.rpc<ChannelSettings>(k.gm.cookie, 'channels/disconnect', {
      propertyId: k.vi.id,
      reason: 'Moving to another channel manager',
    })
    expect(off.status).toBe(200)
    expect(off.data.connection?.connected).toBe(false)
    expect(off.data.mapping.filter((row) => row.on).length).toBeGreaterThan(0)
    const audits = await auditFor(t, k.orgId, 'channel_connection.disconnected')
    expect(audits.map((audit) => audit.reason)).toContain('Moving to another channel manager')
    await bookStay(t, k.frontDesk.cookie, k.vi.id, exkRoom(addDays(DAY, 130)))
    expect(await pending()).toEqual([])
    expect((await status(k.gm.cookie)).data.state).toBe('not_connected')
  })
})

describe('push ranges', () => {
  const range = (from: string, to: string, roomTypeId: string | null = 'a') => ({
    kind: 'availability' as const,
    roomTypeId,
    ratePlanId: null,
    from,
    to,
  })
  it('merges touching and overlapping nights per room type and kind', () => {
    expect(
      coalesce([
        range('2026-12-01', '2026-12-02'),
        range('2026-12-03', '2026-12-03'),
        range('2026-12-10', '2026-12-12'),
        range('2026-12-11', '2026-12-15'),
        range('2026-12-01', '2026-12-01', 'b'),
      ]),
    ).toEqual([
      range('2026-12-01', '2026-12-03'),
      range('2026-12-10', '2026-12-15'),
      range('2026-12-01', '2026-12-01', 'b'),
    ])
  })
  it('covers a failure only when every night of it was sent again', () => {
    const window = { from: '2026-12-01', to: '2027-11-30' }
    expect(
      covers([range('2026-12-01', '2026-12-10')], [range('2026-12-02', '2026-12-03')], window),
    ).toBe(true)
    expect(
      covers([range('2026-12-01', '2026-12-02')], [range('2026-12-02', '2026-12-03')], window),
    ).toBe(false)
    expect(
      covers(
        [range('2026-12-01', '2026-12-10', null)],
        [range('2026-12-02', '2026-12-03')],
        window,
      ),
    ).toBe(true)
  })
})
