// Ask Vento's added lookups (brick 1g, docs/specs/stage-6-ask-vento.md "More lookups, brick 1g")
// against the test database: deposits and no-shows, guest chats waiting, channel sync, minibar, lost
// and found, the booking site, the forward look, who changed a booking or bill, and what's new and
// support. Sarah Collins's name, phone and Instagram handle are typed into every record they could
// leak from; none reaches the output. Each part closes with its module and its page's permission,
// a GM limited to Victoria Island never reads Ikeja GRA, another group's records are never found,
// lists stop at their cap, and the tools stay at 16 or fewer.
import { type Feature, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hotelsInView } from '../../analytics/view.ts'
import { channelConnections, channelEvents, channelPushes } from '../../db/schema/channels.ts'
import { folioPostings, folios } from '../../db/schema/folios.ts'
import { auditEvents } from '../../db/schema/governance.ts'
import { conversations } from '../../db/schema/inbox.ts'
import { lostItems } from '../../db/schema/lost-and-found.ts'
import { reservations, stays } from '../../db/schema/reservations.ts'
import { switchFeature } from '../../features/switches.ts'
import { MAX_STRICT_TOOLS } from '../../integrations/ask-vento/anthropic.ts'
import { book, DAY, type KoraBooking, koraBooking } from '../../reservations/testing.ts'
import { type Access, loadAccess } from '../../tenancy/access.ts'
import { limitTo, person } from '../../tenancy/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { paceOf } from '../figures.ts'
import { CHANGELOG_FILE, changelog, parseChangelog, WHATS_NEW_CAP } from '../help/about.ts'
import { ASK_VENTO_TOOLS, type ToolState, toolHandler } from '../tools.ts'
import { NO_VISITS } from './booking-site.ts'
import { errorKindOf } from './channel-sync.ts'
import { changesOf, namePieces, redacted } from './history.ts'

const url = process.env.TEST_DATABASE_URL
const GUEST = 'Collins'
const PHONE = '7700900123'
const YESTERDAY = '2026-11-24'

const period = { hotel: '', period: 'this_month', from: '', to: '' }
const hotelOnly = { hotel: '' }
type Part = { name: string; part: string; features: Feature[]; input: Record<string, unknown> }
const PARTS: Part[] = [
  { name: 'reservations_summary', part: 'deposits', features: ['front_desk'], input: period },
  { name: 'today_at_hotel', part: 'guestChats', features: ['booking_engine'], input: hotelOnly },
  { name: 'rooms_and_prices', part: 'channelSync', features: ['booking_engine'], input: hotelOnly },
  { name: 'restaurant_and_bar', part: 'minibar', features: ['housekeeping'], input: period },
  { name: 'today_at_hotel', part: 'lostAndFound', features: ['housekeeping'], input: hotelOnly },
  { name: 'room_figures', part: 'bookingSite', features: ['booking_engine'], input: period },
]
const FEATURES: Feature[] = [
  'front_desk',
  'housekeeping',
  'restaurant_pos',
  'booking_engine',
  'analytics',
  'ask_vento',
]

const partOf = (output: unknown, part: string) => (output as Record<string, unknown>)[part]
const errorOf = (output: unknown) => (output as { error?: string } | undefined)?.error

describe('Ask Vento tools stay within the strict limit', () => {
  it('has 16 tools or fewer, with record_history and housekeeping inside today at the hotel', () => {
    const names = ASK_VENTO_TOOLS.map((t) => t.name)
    expect(names.length).toBeLessThanOrEqual(MAX_STRICT_TOOLS)
    expect(names).toContain('record_history')
    expect(names).not.toContain('housekeeping_now')
  })
})

describe('Ask Vento helpers that keep guests out', () => {
  it('shows values only for non-personal fields, and any other field as changed', () => {
    const lines = changesOf(
      { amount: '5000.00', payerName: 'Sarah Collins', status: 'open', folio: 'Folio B' },
      {
        amount: '0.00',
        guestPhone: '+447700900123',
        status: 'void',
        folio: 'Folio B · Lumen Events Ltd',
      },
      namePieces(['Sarah Collins']),
    )
    expect(lines).toEqual([
      'amount: 5000.00 → 0.00',
      'payerName changed',
      'status: open → void',
      'folio changed',
      'guestPhone changed',
    ])
    expect(JSON.stringify(lines)).not.toMatch(/Collins|Lumen|7700/)
  })

  it("takes the linked guests' names, numbers, emails and handles out of reasons", () => {
    const names = namePieces(['Sarah Collins', 'Adebayo Ogun-Bello', 'Jo Li'])
    expect(names).toEqual(['Sarah', 'Collins', 'Adebayo', 'Ogun', 'Bello'])
    expect(
      redacted('Collins called from 0803 456 4567, sarah@mail.com, @sarahc; Bello paid', names),
    ).toBe('the guest called from [number], [email], [handle]; the guest paid')
    // Whole words only: "Bellona" and room 4012 stay; the cut is about 80 characters.
    expect(redacted('Bellona booked room 4012', names)).toBe('Bellona booked room 4012')
    expect(redacted('x'.repeat(200), names)?.length).toBeLessThanOrEqual(80)
  })

  it("sorts the channel manager's message into a kind, never passing it on", () => {
    expect(errorKindOf('401 Unauthorized: bad key for Collins')).toBe(
      "the channel manager refused the hotel's API key",
    )
    // Mapping first, even when the message also names a key or a status.
    expect(errorKindOf('HTTP 403: room type not found for this token')).toBe(
      "a room type or rate plan isn't mapped right",
    )
    // A number in the words isn't a status code.
    expect(errorKindOf('Rejected 500 rooms of availability')).toBe(
      'the channel manager refused the update',
    )
    expect(errorKindOf('status: 503')).toBe("the channel manager couldn't be reached")
    expect(errorKindOf('Request timed out')).toBe("the channel manager couldn't be reached")
    expect(errorKindOf(null)).toBeNull()
  })

  it('gives pace in percentage points of occupancy and percent of room revenue', () => {
    const pace = paceOf({
      occupancy: '42.5',
      roomRevenue: '1100000.00',
      lastYear: {
        booked: 30,
        available: 100,
        occupancy: '40.0',
        roomRevenue: '1000000.00',
        adr: '33333.33',
      },
    })
    expect(pace).toEqual({
      roomNightsBooked: 30,
      occupancy: '40.0%',
      roomRevenue: '₦1,000,000.00',
      occupancyAhead: '+2.5 percentage points',
      roomRevenueChangePercent: '10.0%',
    })
    expect(paceOf({ occupancy: '1', roomRevenue: '0.00', lastYear: null })).toBeNull()
  })

  it("reads the changelog's newest section, title and first sentence", async () => {
    const parsed = parseChangelog(
      '# Changelog\n\n## [Unreleased]\n### Changed\n- **Ask more.** Ask about deposits. And more.\n### Fixed\n- **A fix.** Fixed it.\n## [0.1.0]\n- **Old.** Old.',
    )
    expect(parsed).toEqual({
      release: 'Unreleased',
      entries: [
        { kind: 'Changed', title: 'Ask more', summary: 'Ask about deposits.' },
        { kind: 'Fixed', title: 'A fix', summary: 'Fixed it.' },
      ],
    })
    const real = await changelog(CHANGELOG_FILE)
    expect(real.entries.length).toBeGreaterThan(WHATS_NEW_CAP)
  })
})

describe.skipIf(!url)('Ask Vento added lookups', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraBooking
  let other: KoraBooking
  let owner: Access
  let gm: Access
  let reservationId = ''
  let number = ''
  let folioId = ''
  let otherNumber = ''

  const signIn = async (orgId: string, id: string, name: string) => {
    const access = await loadAccess(t.db, orgId, { id, name })
    if (!access) throw new Error('no access')
    return access
  }
  const run = async (
    access: Access,
    name: string,
    input: unknown,
    propertyId: string | null,
    support?: { email: string | null; whatsapp: string | null },
  ) => {
    const { live, notLive } = await hotelsInView(t.db, access, null)
    const visible = [...live, ...notLive].sort((a, b) => a.name.localeCompare(b.name))
    const inView = visible.find((h) => h.id === propertyId) ?? null
    const state: ToolState = { used: [], links: [] }
    const ctx = { db: t.db, access, visible, inView, today: DAY, support }
    const result = await toolHandler(ctx, state)(name, input)
    return { ...result, links: state.links }
  }
  const noRules = (access: Access): Access => ({
    ...access,
    rules: Object.fromEntries(
      Object.entries(access.rules).map(([key, rule]) => [key, { ...rule, allowed: false }]),
    ) as Access['rules'],
  })

  // Sarah Collins's booking with a deposit past due, a no-show whose deposit was kept, a minibar
  // charge, chats on WhatsApp and Instagram, a lost bag, a failed channel push and an OTA booking
  // that needs a look, each with her name typed in.
  async function seedHotel(group: KoraBooking) {
    const made = await book(t, group.owner.cookie, group.vi.id, [
      {
        roomTypeId: group.types.dlk.id,
        ratePlanId: group.bar.id,
        arrival: DAY,
        departure: '2026-11-27',
      },
    ])
    if (made.status !== 200) throw new Error('booking failed')
    const past = new Date(Date.now() - 3 * 3_600_000)
    await t.db
      .update(reservations)
      .set({ depositDue: '50000.00', depositDueAt: past, source: 'booking_engine' })
      .where(eq(reservations.id, made.data.id))
    const shown = await book(t, group.owner.cookie, group.vi.id, [
      {
        roomTypeId: group.types.stq.id,
        ratePlanId: group.bar.id,
        arrival: DAY,
        departure: '2026-11-26',
      },
    ])
    if (shown.status !== 200) throw new Error('second booking failed')
    await t.db
      .update(reservations)
      .set({ status: 'no_show', endedAt: new Date(), endedOnBusinessDate: YESTERDAY })
      .where(eq(reservations.id, shown.data.id))
    const [stay] = await t.db.select().from(stays).where(eq(stays.reservationId, shown.data.id))
    if (!stay) throw new Error('no stay')
    const [folio] = await t.db
      .insert(folios)
      .values({
        organizationId: group.orgId,
        propertyId: group.vi.id,
        reservationId: shown.data.id,
        stayId: stay.id,
        letter: 'A',
        number: `${shown.data.number}-A`,
        payerName: 'Sarah Collins',
      })
      .returning()
    if (!folio) throw new Error('no folio')
    const posting = {
      organizationId: group.orgId,
      propertyId: group.vi.id,
      folioId: folio.id,
      kind: 'charge' as const,
      // This month is the closed days: up to yesterday.
      businessDate: YESTERDAY,
      byMemberId: group.gm.memberId,
      byName: 'Tunde Bello',
    }
    await t.db.insert(folioPostings).values([
      {
        ...posting,
        chargeCode: 'deposit_forfeited',
        gross: '30000.00',
        net: '25000.00',
        source: 'forfeit',
      },
      {
        ...posting,
        chargeCode: 'minibar',
        description: `Minibar for ${GUEST}`,
        gross: '6500.00',
        net: '5420.00',
        source: 'minibar',
      },
    ])
    const now = new Date()
    const waited = new Date(now.getTime() - 5 * 3_600_000)
    await t.db.insert(conversations).values([
      {
        organizationId: group.orgId,
        propertyId: group.vi.id,
        channel: 'whatsapp',
        guestPhone: `+44${PHONE}`,
        whatsappName: `Sarah ${GUEST}`,
        lastMessageAt: waited,
        lastInboundAt: waited,
        lastPreview: `Hi, it's ${GUEST}`,
        lastDirection: 'in',
        unread: 1,
      },
      {
        organizationId: group.orgId,
        propertyId: group.vi.id,
        channel: 'instagram',
        instagramId: newId(),
        instagramName: `Sarah ${GUEST}`,
        instagramUsername: 'sarah_collins',
        lastMessageAt: now,
        lastInboundAt: now,
        lastPreview: 'Any rooms?',
        lastDirection: 'in',
        unread: 1,
      },
    ])
    await t.db.insert(lostItems).values({
      organizationId: group.orgId,
      propertyId: group.vi.id,
      number: 1,
      description: `${GUEST}'s blue bag`,
      storage: 'Housekeeping office',
      idDocuments: true,
      foundByMemberId: group.gm.memberId,
      foundByName: 'Tunde Bello',
      foundAt: now,
      foundBusinessDate: '2026-11-20',
      keptUntil: '2026-12-20',
      idempotencyKey: newId(),
      requestHash: 'test',
    })
    const [connection] = await t.db
      .insert(channelConnections)
      .values({
        organizationId: group.orgId,
        propertyId: group.vi.id,
        provider: 'demo',
        providerPropertyId: `demo-${newId()}`,
        lastSuccessAt: past,
      })
      .returning()
    if (!connection) throw new Error('no connection')
    await t.db.insert(channelPushes).values({
      organizationId: group.orgId,
      propertyId: group.vi.id,
      connectionId: connection.id,
      kind: 'change',
      status: 'failed',
      attempts: 9,
      message: `401 Unauthorized (${GUEST})`,
      finishedAt: now,
    })
    await t.db.insert(channelEvents).values({
      organizationId: group.orgId,
      propertyId: group.vi.id,
      connectionId: connection.id,
      provider: 'demo',
      providerRevisionId: newId(),
      channelName: 'Booking.com',
      channelReference: 'BDC-1',
      raw: { guest: { firstName: 'Sarah', lastName: GUEST } },
      result: 'needs_look',
      message: `No room type mapped for ${GUEST}`,
    })
    return { made: made.data, folio }
  }

  beforeAll(async () => {
    k = await koraBooking(t)
    other = await koraBooking(t)
    for (const group of [k, other]) {
      for (const feature of FEATURES) {
        await switchFeature(t.db, group.orgId, { feature, to: 'on', reason: 'Tests' })
      }
    }
    const mine = await seedHotel(k)
    reservationId = mine.made.id
    number = mine.made.number
    folioId = mine.folio.id
    await seedHotel(other)
    // A third booking in the other group: a number this group never had.
    const extra = await book(t, other.owner.cookie, other.vi.id, [
      {
        roomTypeId: other.types.jrs.id,
        ratePlanId: other.bar.id,
        arrival: DAY,
        departure: '2026-11-26',
      },
    ])
    otherNumber = extra.data.number
    // Twelve room moves on Sarah's booking, each with her name in the reason.
    await t.db.insert(auditEvents).values(
      Array.from({ length: 12 }, (_, i) => ({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        actorMemberId: k.gm.memberId,
        actorName: 'Tunde Bello',
        action: 'stay.room_moved',
        entityType: 'reservation',
        entityId: reservationId,
        before: { room: { number: `10${i}` } },
        after: { room: { number: `20${i}` } },
        reason: `Ms ${GUEST} asked for a quieter room`,
        createdAt: new Date(Date.now() - i * 60_000),
      })),
    )
    await t.db.insert(auditEvents).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      actorMemberId: k.frontDesk.memberId,
      actorName: 'Chiamaka Eze',
      action: 'payment.voided',
      entityType: 'folio',
      entityId: folioId,
      before: { amount: '5000.00', payerName: `Sarah ${GUEST}` },
      after: { amount: '0.00', guestPhone: `+44${PHONE}` },
      reason: `${GUEST} paid twice`,
    })
    owner = await signIn(k.orgId, k.owner.userId, 'Adaeze Okafor')
    gm = await signIn(k.orgId, k.gm.userId, 'Tunde Bello')
  })

  it('answers every added part for the owner with no guest name, phone or handle', async () => {
    for (const p of PARTS) {
      const result = await run(owner, p.name, p.input, k.vi.id)
      const part = partOf(result.output, p.part)
      expect(errorOf(part), p.part).toBeUndefined()
      const words = JSON.stringify(result.output)
      if (process.env.SHOW) console.log(p.part, JSON.stringify(part).slice(0, 900))
      for (const secret of [GUEST, PHONE, 'sarah_collins', 'blue bag', 'Unauthorized']) {
        expect(words, p.part).not.toContain(secret)
      }
    }
  })

  it('gives the figures each part is about', async () => {
    const deposits = partOf(
      (await run(owner, 'reservations_summary', period, k.vi.id)).output,
      'deposits',
    )
    expect(deposits).toMatchObject({
      hotels: [
        {
          depositsDue: { bookings: 1, stillToPay: '₦50,000.00', pastDueTime: 1 },
          noShows: { count: 1 },
          keptAsRevenue: { afterNoShow: '₦30,000.00', noShowBookings: 1 },
        },
      ],
    })
    const today = (await run(owner, 'today_at_hotel', hotelOnly, k.vi.id)).output
    expect(partOf(today, 'guestChats')).toMatchObject({
      hotels: [{ waitingForReply: 2, longestWaitHours: 5 }],
    })
    expect(partOf(today, 'lostAndFound')).toMatchObject({
      hotels: [{ notClaimed: 1, idDocuments: 1, oldestDaysAgo: 5, dueToReturnOrDispose: 1 }],
    })
    const sync = partOf(
      (await run(owner, 'rooms_and_prices', hotelOnly, k.vi.id)).output,
      'channelSync',
    )
    expect(sync).toMatchObject({
      hotels: [
        {
          lastSevenDays: {
            updatesFailed: 1,
            errorKind: "the channel manager refused the hotel's API key",
          },
          otaBookings: {
            lastSevenDays: expect.arrayContaining([expect.objectContaining({ count: 1 })]),
          },
        },
      ],
    })
    const minibar = partOf(
      (await run(owner, 'restaurant_and_bar', period, k.vi.id)).output,
      'minibar',
    )
    expect(minibar).toMatchObject({ hotels: [{ minibarCharged: '₦6,500.00', charges: 1 }] })
    // Booked today: November so far, today included.
    const november = { ...period, period: 'dates', from: '2026-11-01', to: '2026-11-30' }
    const site = partOf((await run(owner, 'room_figures', november, k.vi.id)).output, 'bookingSite')
    expect(site).toMatchObject({
      bookingsMade: { onTheSite: 1 },
      visits: null,
      note: NO_VISITS,
    })
  })

  it('closes each part with its module off and without its page permission', async () => {
    for (const p of PARTS) {
      const off = { ...owner, features: owner.features.filter((f) => !p.features.includes(f)) }
      const closed = await run(off, p.name, p.input, k.vi.id)
      if (!closed.isError) {
        expect(errorOf(partOf(closed.output, p.part)), p.part).toMatch(
          /^You don't have .+ in Vento\.$/,
        )
      }
      const barred = await run(noRules(owner), p.name, p.input, k.vi.id)
      // Room figures' own part has no page permission beyond Ask Vento's (Analytics) itself.
      if (!barred.isError) {
        expect(errorOf(partOf(barred.output, p.part)), p.part).toMatch(/^You don't have access to /)
      }
    }
    // The front desk reads the deposits due but not the Deposits page's money (folio readers do).
    const desk = await signIn(k.orgId, k.frontDesk.userId, 'Chiamaka Eze')
    const theirs = partOf(
      (await run(desk, 'reservations_summary', period, k.vi.id)).output,
      'deposits',
    )
    expect(errorOf(theirs)).toBeUndefined()
  })

  it('keeps a GM limited to Victoria Island out of Ikeja GRA in every added part', async () => {
    for (const p of PARTS) {
      const ikeja = await run(gm, p.name, { ...p.input, hotel: 'Kora Ikeja GRA' }, null)
      expect(ikeja.isError, p.part).toBe(true)
      const all = await run(gm, p.name, { ...p.input, hotel: 'All hotels' }, null)
      const part = partOf(all.output, p.part) as { hotels?: { hotel: string }[]; error?: string }
      if (Array.isArray(part.hotels)) {
        expect(
          part.hotels.map((h) => h.hotel),
          p.part,
        ).toEqual(['Kora Victoria Island'])
      }
    }
  })

  it("never counts another group's chats, deposits or lost items", async () => {
    const today = (await run(owner, 'today_at_hotel', { hotel: 'All hotels' }, null)).output
    const chats = partOf(today, 'guestChats') as { hotels: { waitingForReply: number }[] }
    expect(chats.hotels.reduce((n, h) => n + h.waitingForReply, 0)).toBe(2)
    const items = partOf(today, 'lostAndFound') as { hotels: { notClaimed: number }[] }
    expect(items.hotels.reduce((n, h) => n + h.notClaimed, 0)).toBe(1)
  })

  it('says who changed a booking, newest 10 first, without the guest', async () => {
    const { output, links } = await run(
      owner,
      'record_history',
      { reference: number.toLowerCase(), hotel: '' },
      null,
    )
    const h = output as {
      record: string
      events: { by: string; detail: string | null }[]
      more: number
    }
    expect(h.record).toBe(`Booking ${number}`)
    expect(h.events).toHaveLength(10)
    expect(h.more).toBeGreaterThanOrEqual(2)
    expect(h.events[0]).toMatchObject({
      by: 'Tunde Bello',
      detail: 'Ms the guest asked for a quieter room',
    })
    expect(JSON.stringify(output)).not.toContain(GUEST)
    expect(links.map((l) => l.to)).toEqual(['/reservations'])
  })

  it('says who changed a folio from its audit trail, only with audit.view', async () => {
    const [folio] = await t.db.select().from(folios).where(eq(folios.id, folioId))
    const { output } = await run(
      owner,
      'record_history',
      { reference: folio?.number ?? '', hotel: '' },
      null,
    )
    expect(output).toMatchObject({
      events: [
        {
          what: 'Payment voided',
          changes: ['amount: 5000.00 → 0.00', 'payerName changed', 'guestPhone changed'],
          reason: 'the guest paid twice',
          by: 'Chiamaka Eze',
        },
      ],
    })
    expect(JSON.stringify(output)).not.toContain(PHONE)
    const desk = await signIn(k.orgId, k.frontDesk.userId, 'Chiamaka Eze')
    const theirs = await run(
      desk,
      'record_history',
      { reference: folio?.number ?? '', hotel: '' },
      null,
    )
    expect(theirs.isError).toBe(true)
    expect(errorOf(theirs.output)).toMatch(/audit log/)
  })

  it('checks the permission before the number, so real and made-up numbers answer alike', async () => {
    const barred = noRules(owner)
    const real = await run(barred, 'record_history', { reference: number, hotel: '' }, null)
    const fake = await run(barred, 'record_history', { reference: 'VI-0000-9999', hotel: '' }, null)
    expect(real.isError).toBe(true)
    expect(real.output).toEqual(fake.output)
  })

  it("leaves housekeeping's button off a today answer with nothing out of order or dirty", async () => {
    const ikeja = await run(owner, 'today_at_hotel', { hotel: 'Kora Ikeja GRA' }, null)
    expect(ikeja.links.map((l) => l.to)).not.toContain('/housekeeping')
    const vi = await run(owner, 'today_at_hotel', hotelOnly, k.vi.id)
    expect(vi.links.map((l) => l.to)).toContain('/front-desk')
  })

  it('gives a housekeeping-only member the housekeeping part beside a plain front desk reason', async () => {
    const ngozi = await person(t, k.orgId, 'Ngozi Obi', 'housekeeping_supervisor')
    await limitTo(t, k.owner, ngozi, [k.vi.id])
    const supervisor = await signIn(k.orgId, ngozi.userId, 'Ngozi Obi')
    const { output, isError } = await run(supervisor, 'today_at_hotel', hotelOnly, k.vi.id)
    expect(isError).toBeUndefined()
    expect(errorOf(output)).toBe("You don't have access to the front desk.")
    expect(partOf(output, 'housekeeping')).toMatchObject({ hotels: [expect.anything()] })
  })

  it("never finds another group's booking, nor one at a hotel the GM can't see", async () => {
    const theirs = await run(owner, 'record_history', { reference: otherNumber, hotel: '' }, null)
    expect(theirs.isError).toBe(true)
    expect(errorOf(theirs.output)).toMatch(/^No booking or bill with that number/)
    const ikeja = await run(
      gm,
      'record_history',
      { reference: number, hotel: 'Kora Ikeja GRA' },
      null,
    )
    expect(ikeja.isError).toBe(true)
  })

  it('looks 30, 60 and 90 nights ahead against last year where kept', async () => {
    const { output } = await run(owner, 'bookings_ahead', { hotel: '', nights: 60 }, k.vi.id)
    const ahead = output as {
      nights: number
      forwardLook: { nights: number }[]
      lastYearNote: string
    }
    expect(ahead.nights).toBe(60)
    expect(ahead.forwardLook.map((w) => w.nights)).toEqual([30, 60, 90])
    expect(ahead.lastYearNote).toMatch(/last year/)
  })

  it('says "more than" once a booking has over 50 changes, and points to the bill for money', async () => {
    await t.db.insert(auditEvents).values(
      Array.from({ length: 45 }, (_, i) => ({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        actorName: 'Tunde Bello',
        action: 'reservation.modified',
        entityType: 'reservation',
        entityId: reservationId,
        before: {},
        after: {},
        createdAt: new Date(Date.now() - (100 + i) * 60_000),
      })),
    )
    const { output } = await run(owner, 'record_history', { reference: number, hotel: '' }, null)
    expect(output).toMatchObject({
      more: 'more than 40',
      capped: expect.stringMatching(/more than 50/),
      note: expect.stringMatching(/Payments, voids and refunds are on the bill/),
    })
  })

  it("gives what's new, capped, and the support contact, or the Vento team without one", async () => {
    const news = await run(owner, 'vento_help', { query: '', topic: 'whats_new' }, null)
    const n = news.output as { entries: unknown[]; more: number }
    expect(n.entries).toHaveLength(WHATS_NEW_CAP)
    expect(n.more).toBeGreaterThan(0)
    const none = await run(owner, 'vento_help', { query: '', topic: 'support' }, null)
    expect(none.output).toMatchObject({
      contact: expect.stringMatching(/Vento team/),
      subscription: expect.any(String),
    })
    const set = await run(owner, 'vento_help', { query: '', topic: 'support' }, null, {
      email: 'support@ventohotels.com',
      whatsapp: null,
    })
    expect(set.output).toMatchObject({ email: 'support@ventohotels.com' })
    expect(set.output).not.toHaveProperty('contact')
  })
})
