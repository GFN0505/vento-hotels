// The demo seed loads a working group: people can sign in and see exactly what their role allows.
import type {
  AccountDetail,
  AccountList,
  AgedItem,
  AnalyticsOnTheBooks,
  AnalyticsOverview,
  AuditEventView,
  Board,
  CheckInPrepare,
  CheckOutPrep,
  DepositsList,
  DeskPaymentView,
  Entity,
  FolioPage,
  FrontDeskList,
  FxSummary,
  GroupView,
  HomeSummary,
  ImportJobView,
  ImportSources,
  InvoiceData,
  LateCharges,
  LostItemDetail,
  LostItemsPage,
  MatchingSummary,
  MemberView,
  MinibarList,
  MyShift,
  NightAuditState,
  OpenDiscrepancies,
  Page,
  PayrollRunDetail,
  PayrollRunList,
  PosMenu,
  PowerLog,
  Property,
  PurchaseOrderDetail,
  PurchaseOrderList,
  RateCalendar,
  RatePlanView,
  RequisitionDetail,
  RequisitionList,
  ReservationRow,
  RoomOptions,
  RoomTypeView,
  RoomView,
  ShiftDetail,
  ShiftRow,
  StatementLineView,
  StoreDetail,
  StoresView,
  TapeChart,
  TaxMonthView,
  TaxSetup,
  TransferDetail,
  TransferList,
  WorkOrderBoard,
} from '@vento/shared'
import {
  addDays,
  calendarDateIn,
  dec,
  formatMoney,
  formatRateDate,
  monthLabel,
  newId,
  nightOf,
  toAmount,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { contentHashOf } from '../city-ledger/invoices.ts'
import { organizations } from '../db/schema/auth.ts'
import { switchFeature } from '../features/switches.ts'
import { loadPricing, sourceFor } from '../rates/pricing-data.ts'
import { createTestApp } from '../test/harness.ts'
import { LIVE_DAYS_AGO, seedDemo } from './demo.ts'
import { OPENINGS, securityMemo } from './ledger.ts'
import { weddingDay } from './reservations.ts'
import { fixtureName, ZENITH_XLSX_MAPPING, zenithStatementXlsx } from './statements.ts'
import { ACME_BOUNCE } from './statements-reminders.ts'

const url = process.env.TEST_DATABASE_URL
const PASSWORD = 'Demo-pass-42!'

// What a returning guest's earlier registration may show another hotel's desk (prepare.ts).
const REUSED_KEYS = [
  'addressCity',
  'addressCountry',
  'addressLine',
  'addressRegion',
  'dateOfBirth',
  'hotelName',
  'id',
  'idCountry',
  'idExpiry',
  'idNumberMasked',
  'idType',
  'occupation',
  'purpose',
  'reusableDocument',
  'title',
  'vehiclePlate',
]

describe.skipIf(!url)('demo seed', { timeout: 60_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const run = newId().slice(-8)

  // What a stay's nights cost on a plan at Kora Victoria Island, priced as the seed's bookings are
  // (loadPricing, sourceFor and nightOf, as the quote does): the demo's dates move with today, so a
  // night may fall on the festive season's date prices or not.
  async function nightsAt(
    orgId: string,
    planCode: string,
    typeCode: string,
    arrival: string,
    nights: number,
  ) {
    const found = await t.db.execute<{ property_id: string; plan_id: string; type_id: string }>(sql`
      select p.id as property_id, rp.id as plan_id, rt.id as type_id from properties p
      join rate_plans rp on rp.property_id = p.id and rp.code = ${planCode}
      join room_types rt on rt.property_id = p.id and rt.code = ${typeCode}
      where p.organization_id = ${orgId} and p.name = 'Kora Victoria Island'`)
    const ids = found.rows[0]
    if (!ids) throw new Error(`no ${planCode} ${typeCode}`)
    const last = addDays(arrival, nights - 1)
    const pricing = await loadPricing(
      t.db,
      { organizationId: orgId, propertyId: ids.property_id },
      { from: arrival, to: last },
      { includeArchived: true },
    )
    const plan = pricing.byId.get(ids.plan_id)
    const source = plan ? sourceFor(plan, ids.type_id, pricing) : null
    if (!plan || !source) throw new Error(`${planCode} doesn't sell ${typeCode}`)
    return Array.from({ length: nights }, (_, i) =>
      nightOf(source, plan.adjustment, plan.minStay, addDays(arrival, i)),
    ).reduce((sum, night) => sum.plus(night.price), dec('0'))
  }
  const options = {
    password: PASSWORD,
    slug: `kora-demo-${run}`,
    emailDomain: `kora-${run}.example`,
    storage: t.storage,
    // Analytics' history has its own case below, on its own group.
    analyticsHistory: false,
  }

  const signInAs = async (email: string) => {
    const response = await t.call('/api/auth/sign-in/email', {
      body: { email, password: PASSWORD },
    })
    expect(response.status).toBe(200)
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    const organizations = await t.call('/api/auth/organization/list', { cookie })
    const [group] = (await organizations.json()) as { id: string }[]
    await t.call('/api/auth/organization/set-active', {
      cookie,
      body: { organizationId: group?.id },
    })
    return cookie
  }

  it('loads Kora Hotels Group once, with its people and hotels', async () => {
    const first = await seedDemo(t.db, options)
    expect(first.status).toBe('seeded')
    if (first.status !== 'seeded') return
    expect(first.people).toHaveLength(17)
    expect(first.people[0]).toMatchObject({ name: 'Adaeze Okafor', role: 'owner' })

    const again = await seedDemo(t.db, options)
    expect(again).toEqual({ status: 'exists', organizationId: first.organizationId })
    // The whole group through the real services: over a minute when the full suite runs alongside.
  }, 180_000)

  it('lets the owner sign in and see the whole group', async () => {
    const cookie = await signInAs(`adaeze@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    expect(hotels.data.items.map((h) => h.name).sort()).toEqual([
      'Kora Abuja',
      'Kora Ikeja GRA',
      'Kora Port Harcourt',
      'Kora Victoria Island',
    ])
    const team = await t.rpc<{ items: MemberView[]; total: number }>(cookie, 'members/list', {
      pageSize: 100,
    })
    expect(team.data.total).toBe(17)
    expect(team.data.items.every((m) => m.hasPin)).toBe(true)
  })

  it('gives the group the three companies from the designs, each owning its hotels', async () => {
    const cookie = await signInAs(`adaeze@${options.emailDomain}`)
    const companies = await t.rpc<{ items: Entity[] }>(cookie, 'entities/list', {})
    expect(
      companies.data.items.map((c) => [c.name, c.rcNumber, c.tin, c.hotels.map((h) => h.name)]),
    ).toEqual([
      [
        'Kora Hospitality Ltd',
        'RC 1184402',
        '21847390-0001',
        ['Kora Ikeja GRA', 'Kora Victoria Island'],
      ],
      ['Kora Hotels Abuja Ltd', 'RC 1290517', '22910455-0001', ['Kora Abuja']],
      ['Kora PH Ltd', 'RC 1377281', '23308817-0001', ['Kora Port Harcourt']],
    ])
  })

  it('gives Victoria Island taxes that add up to ₦183,750.00 on a ₦150,000 room, and today’s FX rates', async () => {
    const cookie = await signInAs(`kunle@${options.emailDomain}`)
    const [group] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    await switchFeature(t.db, group?.id ?? '', {
      feature: 'front_desk',
      to: 'on',
      reason: 'Seed test',
    })
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')
    const quote = await t.rpc<{ gross: string }>(cookie, 'taxes/quote', {
      propertyId: vi?.id,
      category: 'accommodation',
      amount: '150000',
      pricing: 'exclusive',
    })
    expect(quote.data.gross).toBe('183750.00')
    const setup = await t.rpc<TaxSetup>(cookie, 'taxes/get', { propertyId: vi?.id })
    const sc = setup.data.taxes.find((tax) => tax.kind === 'service_charge')
    expect(sc?.rates.map((r) => [r.ratePercent, r.status])).toEqual([
      ['12.5', 'scheduled'],
      ['10', 'current'],
    ])
    expect(setup.data.taxes.find((tax) => tax.kind === 'vat')?.rates[0]?.verifiedByName).toBe(
      'Kunle Ade',
    )
    const fx = await t.rpc<FxSummary>(cookie, 'fxRates/summary')
    expect(fx.data.currencies.map((c) => c.latest?.rate)).toEqual(['1620', '1950', '1870'])
    expect(fx.data.currencies[0]?.recent).toHaveLength(30)
  })

  it('leaves Ikeja GRA without a street, and gives only Victoria Island a logo', async () => {
    const cookie = await signInAs(`adaeze@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const byName = Object.fromEntries(hotels.data.items.map((h) => [h.name, h]))
    expect(byName['Kora Victoria Island']).toMatchObject({
      addressLine1: 'Plot 1412 Ahmadu Bello Way',
      lga: 'Eti-Osa',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      logo: { url: expect.any(String) },
    })
    expect(byName['Kora Ikeja GRA']).toMatchObject({ addressLine1: null, logo: null })
    expect(byName['Kora Port Harcourt']).toMatchObject({ lga: 'Obio-Akpor', state: 'Rivers' })
  })

  it('gives every hotel its own email sender, booking site or not', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const found = await t.db.execute<{ name: string; email_sender: string }>(sql`
      select name, email_sender from properties where organization_id = ${org?.id ?? ''}`)
    const senders = Object.fromEntries(found.rows.map((r) => [r.name, r.email_sender]))
    // A test's own copy of the group: the name plus the group's id.
    const own = (org?.id ?? '').slice(-8)
    expect(senders['Kora Victoria Island']).toBe(`kora-victoria-island-${own}`)
    expect(senders['Kora Ikeja GRA']).toBe(`kora-ikeja-gra-${own}`)
    expect(new Set(Object.values(senders)).size).toBe(found.rows.length)
  })

  it('keeps the GM of Victoria Island to Victoria Island', async () => {
    const cookie = await signInAs(`tunde@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    expect(hotels.data.items.map((h) => h.name)).toEqual(['Kora Victoria Island'])
  })

  it("counts each hotel's people, devices and invites for Home, within what the member sees", async () => {
    const byName = async (cookie: string) => {
      const [hotels, home] = await Promise.all([
        t.rpc<{ items: Property[] }>(cookie, 'properties/list', {}),
        t.rpc<HomeSummary>(cookie, 'organization/home', {}),
      ])
      return Object.fromEntries(
        home.data.byHotel.map(({ propertyId, ...counts }) => [
          hotels.data.items.find((h) => h.id === propertyId)?.name,
          counts,
        ]),
      )
    }
    // Three people see every hotel (owner, finance and HR); twelve more work at Victoria Island, Sade
    // also at Ikeja GRA, and Ifeoma at Ikeja GRA only. Ngozi's invite is for Abuja.
    expect(await byName(await signInAs(`adaeze@${options.emailDomain}`))).toEqual({
      'Kora Victoria Island': { people: 16, devices: 7, rooms: 120, ratesSet: true, invites: 0 },
      'Kora Ikeja GRA': { people: 6, devices: 1, rooms: 86, ratesSet: true, invites: 0 },
      'Kora Abuja': { people: 4, devices: 0, rooms: 104, ratesSet: true, invites: 1 },
      'Kora Port Harcourt': { people: 4, devices: 0, rooms: 72, ratesSet: true, invites: 0 },
    })
    const frontDesk = await signInAs(`chiamaka@${options.emailDomain}`)
    expect(await byName(frontDesk)).toEqual({
      'Kora Victoria Island': { people: 16, devices: 7, rooms: 120, ratesSet: true, invites: null },
    })
    const home = await t.rpc<HomeSummary>(frontDesk, 'organization/home', {})
    expect(home.data.members).toBeNull()
  })

  it("matches Home's counts with Members, Devices and Invited for every hotel", async () => {
    const owner = await signInAs(`adaeze@${options.emailDomain}`)
    const home = await t.rpc<HomeSummary>(owner, 'organization/home', {})
    expect(home.data.byHotel).toHaveLength(4)
    for (const hotel of home.data.byHotel) {
      const scoped = { propertyId: hotel.propertyId, pageSize: 100 }
      const [people, devices, invites] = await Promise.all([
        t.rpc<{ total: number }>(owner, 'members/list', scoped),
        t.rpc<{ total: number }>(owner, 'devices/list', scoped),
        t.rpc<{ total: number }>(owner, 'invitations/list', scoped),
      ])
      expect([people.data.total, devices.data.total, invites.data.total]).toEqual([
        hotel.people,
        hotel.devices,
        hotel.invites,
      ])
    }
    const all = await t.rpc<{ total: number }>(owner, 'devices/list', {})
    expect(all.data.total).toBe(home.data.devices)
  })

  it('gives Sade Bakare two of the four hotels, and no way into the others', async () => {
    const cookie = await signInAs(`sade@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    expect(hotels.data.items.map((h) => h.name)).toEqual(['Kora Ikeja GRA', 'Kora Victoria Island'])
    const home = await t.rpc<HomeSummary>(cookie, 'organization/home', {})
    expect(home.data.byHotel.map((row) => row.people).sort((a, b) => a - b)).toEqual([6, 16])
  })

  it('sets up Kora Victoria Island’s rooms exactly as the designs show', async () => {
    const owner = await signInAs(`adaeze@${options.emailDomain}`)
    const home = await t.rpc<HomeSummary>(owner, 'organization/home', {})
    expect(home.data.rooms).toBe(382)

    const seeded = await seedDemo(t.db, options)
    await switchFeature(t.db, seeded.organizationId, {
      feature: 'front_desk',
      to: 'on',
      reason: 'Seed test',
    })
    const gm = await signInAs(`tunde@${options.emailDomain}`)
    const [vi] = (await t.rpc<{ items: Property[] }>(gm, 'properties/list', {})).data.items
    // Go-live 10 days before the seed date, in Lagos (going-live.md: 16 Nov for a 26 Nov seed).
    expect(vi?.liveSince).toBe(addDays(calendarDateIn('Africa/Lagos'), -LIVE_DAYS_AGO))
    const types = await t.rpc<{ items: RoomTypeView[] }>(gm, 'roomTypes/list', {
      propertyId: vi?.id,
    })
    expect(types.data.items.map((type) => [type.code, type.roomCount])).toEqual([
      ['STQ', 36],
      ['DLK', 48],
      ['EXK', 28],
      ['JRS', 8],
    ])
    const find = async (q: string) =>
      (
        await t.rpc<{ items: RoomView[] }>(gm, 'rooms/list', { propertyId: vi?.id, q })
      ).data.items.find((room) => room.number === q)
    expect(await find('401')).toMatchObject({
      features: ['City view'],
      connectingRooms: [{ number: '402' }],
      housekeepingStatus: 'inspected',
    })
    expect(await find('407')).toMatchObject({ accessible: true, features: ['Roll-in shower'] })
    expect((await find('808'))?.roomTypeCode).toBe('STQ')
    expect((await find('809'))?.roomTypeCode).toBe('DLK')
    // Set up before go-live, so the setup raises no "room count changed" exception.
    const history = await t.rpc<{ items: AuditEventView[] }>(owner, 'audit/list', {
      entityType: 'room',
      entityId: (await find('401'))?.id,
    })
    // Its first event (Grace's 06:45 assignment comes later).
    expect(history.data.items.at(-1)).toMatchObject({
      action: 'room.created',
      after: { liveProperty: false },
    })
  })
  it('prices Kora Victoria Island as the rate plans spec shows, and the other hotels too', async () => {
    const seeded = await seedDemo(t.db, options)
    await switchFeature(t.db, seeded.organizationId, {
      feature: 'front_desk',
      to: 'on',
      reason: 'Seed test',
    })
    const owner = await signInAs(`adaeze@${options.emailDomain}`)
    const hotels = (await t.rpc<{ items: Property[] }>(owner, 'properties/list', {})).data.items
    const vi = hotels.find((hotel) => hotel.name === 'Kora Victoria Island')
    const plans = await t.rpc<{ items: RatePlanView[] }>(owner, 'ratePlans/list', {
      propertyId: vi?.id,
    })
    expect(plans.data.items.map((plan) => [plan.code, plan.pricing, plan.bookableBy])).toEqual([
      ['BAR', 'own', 'anyone'],
      ['BB', 'derived', 'anyone'],
      ['NRF', 'derived', 'anyone'],
      ['ACME', 'own', 'corporate_only'],
      ['ACME-BB', 'own', 'corporate_only'],
      // Stage 4 brick 10: the travel agents' plan, linked to Skyline Travel & Tours.
      ['AGNET', 'own', 'corporate_only'],
    ])
    expect(plans.data.items[1]).toMatchObject({
      adjustment: { kind: 'amount', value: '18000.00' },
      mealAllocation: '18000.00',
    })
    expect(plans.data.items[4]).toMatchObject({
      roomTypes: [{ weekday: '130000.00' }],
      mealPlan: 'bed_breakfast',
      cancellation: { kind: 'free_until', hours: 24 },
      deposit: { kind: 'none' },
    })
    // Chiamaka reads Deluxe King B&B on Saturday 5 Dec: ₦183,000, min stay 2.
    const desk = await signInAs(`chiamaka@${options.emailDomain}`)
    const cal = await t.rpc<RateCalendar>(desk, 'rates/calendar', {
      propertyId: vi?.id,
      from: '2026-12-02',
      nights: 4,
    })
    const row = (type: string, plan: string) =>
      cal.data.roomTypes.find((t) => t.code === type)?.rows.find((r) => r.code === plan)
    expect(row('DLK', 'BB')?.cells[3]).toMatchObject({ price: '183000.00', minStay: 2 })
    expect(row('EXK', 'NRF')?.cells[0]?.closedToArrival).toBe(true)
    const festive = await t.rpc<RateCalendar>(desk, 'rates/calendar', {
      propertyId: vi?.id,
      from: '2026-12-18',
      nights: 16,
    })
    expect(festive.data.seasons).toEqual([
      { name: 'Festive season', from: '2026-12-18', to: '2027-01-02' },
    ])
    for (const name of ['Kora Ikeja GRA', 'Kora Abuja', 'Kora Port Harcourt']) {
      const hotel = hotels.find((h) => h.name === name)
      const list = await t.rpc<{ items: RatePlanView[] }>(owner, 'ratePlans/list', {
        propertyId: hotel?.id,
      })
      expect(list.data.items.map((plan) => plan.code)).toEqual(['BAR', 'BB', 'NRF'])
    }
    const home = await t.rpc<HomeSummary>(owner, 'organization/home', {})
    expect(home.data.byHotel.every((hotel) => hotel.ratesSet)).toBe(true)
  })

  it('books the demo reservations through the booking service, counters equal to the stays', async () => {
    const cookie = await signInAs(`adaeze@kora-${run}.example`)
    const today = calendarDateIn('Africa/Lagos')
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const hotel = (name: string) => hotels.data.items.find((h) => h.name === name)?.id ?? ''
    const vi = hotel('Kora Victoria Island')
    const list = (input: Record<string, unknown>) =>
      t.rpc<{ items: ReservationRow[]; total: number }>(cookie, 'reservations/list', {
        view: 'all',
        pageSize: 100,
        ...input,
      })
    const mensah = await list({ propertyId: vi, q: 'mensah' })
    const daniel = mensah.data.items.find((row) => row.guestName === 'Daniel Mensah')
    expect(daniel?.number).toMatch(/^VI-\d{4}-0482$/)
    expect(daniel).toMatchObject({
      roomTypeName: 'Executive King',
      arrival: today,
      source: 'email',
    })
    // 26 from bricks 4 and 6, Mrs Okafor and Mrs Adebayo from brick 7 (Mr Kalu has been in house
    // since D−2, brick 8), and Mrs Lawal from brick 13b.
    expect((await list({ propertyId: vi, arrivalFrom: today, arrivalTo: today })).data.total).toBe(
      29,
    )
    expect((await list({ propertyId: vi })).data.total).toBeGreaterThanOrEqual(140)
    const ikeja = (await list({ propertyId: hotel('Kora Ikeja GRA') })).data.total
    expect(ikeja).toBeGreaterThanOrEqual(15)
    // Kora Abuja's room reserved free (decision 0056) and three site bookings by transfer (decision 0055): two waiting, one released.
    expect((await list({ propertyId: hotel('Kora Abuja') })).data.total).toBe(4)
    // Kora Port Harcourt has none: the accessibility scan's empty list.
    expect((await list({ propertyId: hotel('Kora Port Harcourt') })).data.total).toBe(0)
    // Brick 14: the Ibekwe–Okoli wedding, one booking of 10 rooms with its master folio.
    const wedding = (await list({ propertyId: vi, q: 'ibekwe' })).data.items[0]
    expect(wedding).toMatchObject({ guestName: 'Ibekwe–Okoli wedding', roomTypeName: '10 rooms' })
    const group = await t.rpc<GroupView>(cookie, 'groups/get', {
      reservationId: wedding?.id ?? '',
    })
    expect(group.data).toMatchObject({ named: 7, live: 10, arrival: addDays(today, 10) })
    expect(group.data.master).toMatchObject({ balance: '0.00', status: 'open' })

    const at = async (code: string, date: string) => {
      const result = await t.db.execute<{ booked: number }>(sql`
        select i.booked from room_type_inventory i join room_types rt on rt.id = i.room_type_id
        where i.property_id = ${vi} and rt.code = ${code} and i.date = ${date}`)
      return result.rows[0]?.booked ?? 0
    }
    expect(await at('JRS', weddingDay(today))).toBe(7)
    expect(await at('JRS', addDays(weddingDay(today), 1))).toBe(8)
    expect(await at('DLK', addDays(today, 16))).toBe(45)

    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const drift = await t.db.execute(sql`
      select i.room_type_id, i.date, i.booked, count(n.id)::int as nights
      from room_type_inventory i
      left join stays s on s.room_type_id = i.room_type_id
        and s.status in ('confirmed', 'checked_in', 'checked_out')
      left join stay_nights n on n.stay_id = s.id and n.date = i.date
      where i.organization_id = ${org?.id}
      group by i.id having i.booked <> count(n.id)`)
    expect(drift.rows).toEqual([])

    const discounts = await t.db.execute<{ actor_name: string }>(sql`
      select actor_name from audit_events
      where organization_id = ${org?.id} and action = 'stay.discount_applied'`)
    expect(discounts.rows.map((row) => row.actor_name)).toContain('Chiamaka Eze')
  })

  it('has four closed approvals with their events, and the approver on the two discounts used', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const rows = await t.db.execute<{
      requester_name: string
      approver_name: string
      status: string
      method: string | null
      value: string
      used: boolean
      draft: unknown
    }>(sql`
      select requester_name, approver_name, status, method, value::float::text as value,
             used_at is not null as used, draft
      from approvals where organization_id = ${org?.id} and kind = 'stay_discount'
      order by requested_at`)
    expect(
      rows.rows.map((r) => [
        r.requester_name,
        r.value,
        r.status,
        r.method,
        r.approver_name,
        r.used,
      ]),
    ).toEqual([
      ['Chiamaka Eze', '15', 'approved', 'pin_here', 'Tunde Bello', true],
      ['Sade Bakare', '30', 'approved', 'inbox', 'Adaeze Okafor', true],
      ['Ibrahim Musa', '18', 'declined', 'inbox', 'Tunde Bello', false],
      ['Chiamaka Eze', '14', 'expired', null, 'Tunde Bello', false],
    ])
    expect(rows.rows.every((r) => r.draft === null)).toBe(true)
    const events = await t.db.execute<{ action: string; n: number }>(sql`
      select action, count(*)::int as n from audit_events
      where organization_id = ${org?.id} and action like 'approval.%'
        and entity_id in (select id from approvals where kind = 'stay_discount')
      group by action order by action`)
    expect(events.rows).toEqual([
      { action: 'approval.declined', n: 1 },
      { action: 'approval.expired', n: 1 },
      { action: 'approval.granted', n: 2 },
      { action: 'approval.requested', n: 3 },
    ])
    const approved = await t.db.execute<{ approver: string | null }>(sql`
      select approver_member_id as approver from audit_events
      where organization_id = ${org?.id} and action = 'stay.discount_applied'
        and approver_member_id is not null`)
    expect(approved.rows).toHaveLength(2)
  })

  it('changes, cancels and marks no-shows through the change service, with waivers both ways', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const ended = await t.db.execute<{ status: string; n: number }>(sql`
      select status, count(*)::int as n from reservations
      where organization_id = ${org?.id} and status in ('cancelled', 'no_show')
      group by status order by status`)
    expect(ended.rows).toEqual([
      // Mr Kola Shittu's cancellation (brick 10) is the sixth; Bayo Adeyemi's unpaid site booking,
      // released (Stage 4 brick 2), the seventh; an OTA booking cancelled by its channel (Stage 4
      // brick 5), the eighth; Emeka Obi's site booking at Kora Abuja, released with no transfer
      // (decision 0055), the ninth.
      { status: 'cancelled', n: 9 },
      { status: 'no_show', n: 1 },
    ])
    const penalties = await t.db.execute<{
      kind: string
      status: string
      hotel: string
      waived_by: string | null
      approver: string | null
    }>(sql`
      select p.kind, p.status, pr.name as hotel, p.waived_by_name as waived_by,
             p.approver_name as approver
      from penalties p join properties pr on pr.id = p.property_id
      where p.organization_id = ${org?.id}`)
    expect(penalties.rows).toHaveLength(6)
    expect(penalties.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'late_cancellation', status: 'charged' }),
        expect.objectContaining({ status: 'waived', waived_by: 'Tunde Bello', approver: null }),
        expect.objectContaining({
          status: 'waived',
          waived_by: 'Ibrahim Musa',
          approver: 'Tunde Bello',
        }),
        expect.objectContaining({ kind: 'no_show', status: 'charged' }),
        expect.objectContaining({
          hotel: 'Kora Ikeja GRA',
          status: 'waived',
          waived_by: 'Sade Bakare',
        }),
      ]),
    )
    const waiver = await t.db.execute<{ status: string; used: boolean; method: string }>(sql`
      select status, used_at is not null as used, method from approvals
      where organization_id = ${org?.id} and kind = 'penalty_waiver'`)
    expect(waiver.rows).toEqual([{ status: 'approved', used: true, method: 'inbox' }])
    const exceptions = await t.db.execute<{ actor_name: string }>(sql`
      select actor_name from audit_events
      where organization_id = ${org?.id} and action = 'reservation.penalty_waived'
        and after->>'exception' = 'penalty_waived'`)
    expect(exceptions.rows.map((row) => row.actor_name).sort()).toEqual([
      'Sade Bakare',
      'Tunde Bello',
      'Tunde Bello',
    ])
    const modified = await t.db.execute<{ actor_name: string }>(sql`
      select actor_name from audit_events
      where organization_id = ${org?.id} and action = 'reservation.modified'
        and actor_name not in ('Booking.com', 'Expedia', 'Airbnb')`)
    expect(modified.rows.map((row) => row.actor_name).sort()).toEqual([
      'Chiamaka Eze',
      'Sade Bakare',
    ])
  })

  it('brings OTA bookings in at Victoria Island: new, changed, cancelled and one overbooked (Stage 4 brick 5)', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const events = await t.db.execute<{ kind: string; result: string; n: number }>(sql`
      select kind::text, result::text, count(*)::int as n from channel_events
      where organization_id = ${org?.id} group by 1, 2 order by 1, 2`)
    expect(events.rows).toEqual([
      { kind: 'cancelled', result: 'taken', n: 1 },
      { kind: 'modified', result: 'taken', n: 1 },
      { kind: 'new', result: 'overbooked', n: 1 },
      { kind: 'new', result: 'taken', n: 3 },
    ])
    // No card data kept from the demo revisions' test cards.
    const cards = await t.db.execute(sql`
      select id from channel_events
      where organization_id = ${org?.id} and raw::text ilike '%guarantee%'`)
    expect(cards.rows).toHaveLength(0)
    const cookie = await signInAs(`tunde@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const home = await t.rpc<{ overbooked: { number: string }[] | null }>(cookie, 'home/hotel', {
      propertyId: vi,
    })
    expect(home.data.overbooked).toHaveLength(1)
  })

  it('puts the coming week in rooms, 503 out of order and the statuses on the chart', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const orgId = org?.id ?? ''
    const today = calendarDateIn('Africa/Lagos')
    const cookie = await signInAs(`chiamaka@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const chart = await t.rpc<TapeChart>(cookie, 'tapeChart/get', { propertyId: vi, days: 14 })
    expect(chart.status).toBe(200)
    const roomOf = (number: string) => chart.data.rooms.find((room) => room.number === number)
    const stayOf = (name: string) => chart.data.stays.find((stay) => stay.guestName === name)
    expect(stayOf('Daniel Mensah')?.roomId).toBe(roomOf('502')?.id)
    expect(stayOf('Ngozi Okafor')?.roomId).toBe(roomOf('404')?.id)
    expect(stayOf('Funmilayo Adebayo')?.roomId).toBeNull()
    expect(stayOf('Emeka Kalu')?.roomId).toBe(roomOf('501')?.id)
    expect(stayOf('Rasheed Shittu')?.roomId).toBe(roomOf('402')?.id)
    // Eight arriving this week without a room (Ada Okafor from the booking site among them): 2
    // Deluxe King and 1 Standard Queen today.
    // The OTA bookings from Demo channels (Stage 4 brick 5) are counted on their own below.
    const week = chart.data.stays.filter(
      (stay) => !stay.channel && stay.arrival >= today && stay.arrival <= addDays(today, 6),
    )
    const waiting = week.filter((stay) => stay.roomId === null)
    expect(waiting).toHaveLength(8)
    expect(stayOf('Ada Okafor')).toMatchObject({ roomId: null })
    const typeName = (id: string) => chart.data.roomTypes.find((type) => type.id === id)?.name
    expect(
      waiting
        .filter((stay) => stay.arrival === today)
        .map((stay) => typeName(stay.roomTypeId))
        .sort(),
    ).toEqual(['Deluxe King', 'Deluxe King', 'Standard Queen'])
    // 503 is the only room out of order tonight; 406 ended yesterday, 305 is upcoming.
    const tonight = chart.data.outOfOrder.filter(
      (period) => period.from <= today && period.backInService > today,
    )
    expect(tonight.map((period) => period.roomNumber)).toEqual(['503'])
    expect(
      chart.data.outOfOrder.map((p) => [p.roomNumber, p.from, p.backInService]).sort(),
    ).toEqual([
      ['305', addDays(today, 6), addDays(today, 8)],
      ['406', addDays(today, -3), addDays(today, -1)],
      ['503', today, addDays(today, 2)],
    ])
    const exk = chart.data.roomTypes.find((type) => type.name === 'Executive King')
    const night = exk?.nights.find((n) => n.date === today)
    expect(night?.rooms).toBe(28)
    expect(night?.left).toBe(28 - 1 - (night?.booked ?? 0))
    expect(
      Object.fromEntries(
        ['502', '301', '403', '504', '1102', '303', '408', '503', '305'].map((n) => [
          n,
          roomOf(n)?.status,
        ]),
      ),
    ).toEqual({
      '502': 'dirty',
      '301': 'dirty',
      '403': 'dirty',
      '504': 'dirty',
      '1102': 'dirty',
      '303': 'clean',
      '408': 'clean',
      '503': 'dirty',
      '305': 'inspected',
    })
    expect(roomOf('301')?.statusBy).toBe('Grace Akpan')
    // Mr Chidi Eze: Deluxe King is full in rooms on D+4, so Room move offers Executive King.
    const chidi = stayOf('Chidi Eze')
    expect(chidi?.roomId).toBeTruthy()
    const dlk = chart.data.roomTypes.find((type) => type.name === 'Deluxe King')
    // −1: a channel sold one more on that night, the demo's overbooked OTA booking (Stage 4 brick 5).
    expect(dlk?.nights.find((n) => n.date === addDays(today, 4))?.left).toBe(-1)
    const choices = await t.rpc<RoomOptions>(cookie, 'stays/roomOptions', {
      stayId: chidi?.id,
      version: chidi?.version,
    })
    expect(choices.data.sameType).toEqual([])
    expect(choices.data.otherTypes.map((type) => type.name)).toContain('Executive King')
    // Mrs Okafor has Deluxe King rooms free: only those are offered.
    const ngozi = stayOf('Ngozi Okafor')
    const hers = await t.rpc<RoomOptions>(cookie, 'stays/roomOptions', {
      stayId: ngozi?.id,
      version: ngozi?.version,
    })
    expect(hers.data.sameType.length).toBeGreaterThan(0)
    expect(hers.data.otherTypes).toEqual([])

    // No room holds two stays on a night, and no stay sits in a room out of order.
    const doubled = await t.db.execute(sql`
      select a.id from stays a join stays b on a.room_id = b.room_id and a.id < b.id
        and coalesce(a.room_from, a.arrival) < b.departure
        and coalesce(b.room_from, b.arrival) < a.departure
      where a.organization_id = ${orgId} and a.status in ('confirmed', 'checked_in')
        and b.status in ('confirmed', 'checked_in')`)
    expect(doubled.rows).toEqual([])
    const inOoo = await t.db.execute(sql`
      select s.id from stays s join room_out_of_order o on o.room_id = s.room_id
        and o.status = 'active' and coalesce(s.room_from, s.arrival) < o.back_in_service
        and o.from_date < s.departure
      where s.organization_id = ${orgId} and s.status in ('confirmed', 'checked_in')`)
    expect(inOoo.rows).toEqual([])
    const drift = await t.db.execute(sql`
      select i.id from room_type_inventory i
      left join stays s on s.room_type_id = i.room_type_id
        and s.status in ('confirmed', 'checked_in', 'checked_out')
      left join stay_nights n on n.stay_id = s.id and n.date = i.date
      where i.organization_id = ${orgId}
      group by i.id having i.booked <> count(n.id)`)
    expect(drift.rows).toEqual([])

    const events = await t.db.execute<{ action: string; n: number; exceptions: number }>(sql`
      select action, count(*)::int as n,
        count(*) filter (where after->>'exception' = 'out_of_order' and after->>'liveProperty' = 'true')::int as exceptions
      from audit_events
      where organization_id = ${orgId} and action like 'room.out_of_order%'
      group by action`)
    expect(events.rows).toEqual([{ action: 'room.out_of_order', n: 4, exceptions: 4 }])
    const moved = await t.db.execute<{ reason: string }>(sql`
      select reason from audit_events
      where organization_id = ${orgId} and action = 'stay.room_moved'`)
    expect(moved.rows).toEqual([{ reason: 'Maintenance' }])
    const statuses = await t.db.execute<{ actor_name: string }>(sql`
      select distinct actor_name from audit_events
      where organization_id = ${orgId} and action = 'room.status_changed' and after->>'source' = 'chart'`)
    expect(statuses.rows.map((row) => row.actor_name).sort()).toEqual([
      'Adaeze Okafor',
      'Chiamaka Eze',
      'Grace Akpan',
    ])
  })

  it('puts guests in house, checked in through the service, with registrations encrypted and masked', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const orgId = org?.id ?? ''
    const today = calendarDateIn('Africa/Lagos')
    const cookie = await signInAs(`chiamaka@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const house = await t.rpc<FrontDeskList>(cookie, 'frontDesk/list', {
      propertyId: vi,
      tab: 'in_house',
    })
    expect(house.status).toBe(200)
    const names = house.data.items.map((row) => row.guestName)
    expect(names).toEqual(
      expect.arrayContaining(['Emeka Kalu', 'Claire Dubois', 'Kwame Asante', 'Tobi Ogunleye']),
    )
    expect(house.data.counts.inHouse).toBeGreaterThanOrEqual(20)
    const departures = await t.rpc<FrontDeskList>(cookie, 'frontDesk/list', {
      propertyId: vi,
      tab: 'departures',
    })
    expect(departures.data.items.map((row) => row.guestName)).toContain('Kwame Asante')
    // An arrival waits for Mr Asante's room ("Due out"), and one is in a dirty room.
    const arrivals = await t.rpc<FrontDeskList>(cookie, 'frontDesk/list', {
      propertyId: vi,
      tab: 'arrivals',
    })
    expect(arrivals.data.items.some((row) => row.readiness === 'due_out')).toBe(true)
    expect(arrivals.data.items.some((row) => row.readiness === 'dirty')).toBe(true)
    expect(arrivals.data.counts.checkedInToday).toBeGreaterThanOrEqual(3)
    expect(house.data.items.some((row) => row.waitingForRoom)).toBe(true)
    // Tunde's skip (ID photo to add) and Chiamaka's paper card (Registration not finished).
    expect(
      house.data.items.filter((row) => row.idPhotoMissing && !row.registrationUnfinished),
    ).toHaveLength(1)
    expect(house.data.items.filter((row) => row.registrationUnfinished)).toHaveLength(1)
    expect(house.data.counts.unfinished).toBe(1)
    // Tonight adds up: occupied + arriving + not in a room yet = the stays booked over tonight.
    const tonight = house.data.tonight
    const booked = await t.db.execute<{ n: number }>(sql`
      select count(*)::int as n from stays
      where property_id = ${vi} and status in ('confirmed', 'checked_in')
        and arrival <= ${today} and departure > ${today}`)
    expect(tonight.occupied + tonight.arriving + tonight.unassigned).toBe(booked.rows[0]?.n)

    // Ms Ebere Nnamdi stays in 308 whatever the date: room service and post to room name her there.
    expect(house.data.items.find((row) => row.guestName === 'Ebere Nnamdi')?.room?.number).toBe(
      '308',
    )

    // Mr Kalu: 503 on the nights before the move, 501 from today.
    const kalu = house.data.items.find((row) => row.guestName === 'Emeka Kalu')
    expect(kalu?.room?.number).toBe('501')
    const segments = await t.db.execute<{ number: string; from_date: string; to_date: string }>(sql`
      select r.number, g.from_date::text, g.to_date::text from stay_room_segments g
      join rooms r on r.id = g.room_id where g.stay_id = ${kalu?.stayId ?? ''}`)
    expect(segments.rows).toEqual([
      { number: '503', from_date: addDays(today, -2), to_date: today },
    ])

    // No checked-in stay without a room; ID numbers are ciphertext; no full number in any event.
    const roomless = await t.db.execute(sql`
      select id from stays where organization_id = ${orgId} and status = 'checked_in' and room_id is null`)
    expect(roomless.rows).toEqual([])
    const registrations = await t.db.execute<{
      cipher: string | null
      masked: string | null
      nationality: string
      occupation: string | null
      next_destination: string | null
      visa_type: string | null
    }>(sql`
      select id_number_cipher as cipher, id_number_masked as masked, nationality, occupation,
        next_destination, visa_type from guest_registrations where organization_id = ${orgId}`)
    expect(registrations.rows.length).toBeGreaterThan(20)
    // One paper card still to type in (Finish details later): no ID number yet.
    expect(registrations.rows.filter((row) => row.cipher === null)).toHaveLength(1)
    for (const row of registrations.rows.filter((r) => r.cipher !== null)) {
      expect(row.cipher).toMatch(/^v1\./)
      expect(row.masked).toMatch(/•/)
      if (row.nationality !== 'NG') {
        expect(row.occupation).toBeTruthy()
        expect(row.next_destination).toBeTruthy()
        expect(row.visa_type).toBeTruthy()
      }
    }
    const leaks = await t.db.execute(sql`
      select id from audit_events where organization_id = ${orgId}
        and (after::text like '%19FR48213%' or after::text like '%22233344455%')`)
    expect(leaks.rows).toEqual([])
    // Mrs Dubois' passport was revealed by Tunde; Femi Ogunleye's check-in was reversed.
    const reveals = await t.db.execute<{ actor_name: string; reason: string }>(sql`
      select actor_name, reason from audit_events
      where organization_id = ${orgId} and action = 'guest.id_revealed'`)
    expect(reveals.rows).toEqual([
      { actor_name: 'Tunde Bello', reason: 'Immigration officer at the desk' },
    ])
    const reversed = await t.db.execute<{ actor_name: string; exception: string }>(sql`
      select actor_name, after->>'exception' as exception from audit_events
      where organization_id = ${orgId} and action = 'stay.check_in_reversed'`)
    expect(reversed.rows).toEqual([{ actor_name: 'Tunde Bello', exception: 'check_in_reversed' }])
    // Mrs Okafor is a returning guest: her October registration is offered at check-in.
    const ngozi = arrivals.data.items.find((row) => row.guestName === 'Ngozi Okafor')
    const prepared = await t.rpc<CheckInPrepare>(cookie, 'checkIn/prepare', {
      stayId: ngozi?.stayId,
    })
    expect(prepared.data.previous?.idNumberMasked).toBe('••••••6612')
    expect(prepared.data.previous?.hotelName).toBe('Kora Ikeja GRA')
    expect(prepared.data.previous?.reusableDocument).not.toBeNull()
    // Chiamaka works only at Victoria Island: the Ikeja stay's own details never reach her.
    expect(Object.keys(prepared.data.previous ?? {}).sort()).toEqual(REUSED_KEYS)
    // The Okoro family fits a Standard Queen with its sofa bed, and 302 is free tonight.
    const stq = await t.db.execute<{ max_adults: number; max_children: number }>(sql`
      select max_adults, max_children from room_types where property_id = ${vi} and code = 'STQ'`)
    expect(stq.rows[0]).toEqual({ max_adults: 2, max_children: 2 })
    const r302 = await t.db.execute(sql`
      select s.id from stays s join rooms r on r.id = s.room_id
      where r.property_id = ${vi} and r.number = '302' and s.status in ('confirmed', 'checked_in')
        and s.arrival < ${addDays(today, 2)} and s.departure > ${today}`)
    expect(r302.rows).toEqual([])
    // Kora Ikeja GRA: Ifeoma's house and Mr Becker.
    const ifeoma = await signInAs(`ifeoma@kora-${run}.example`)
    const theirs = await t.rpc<{ items: Property[] }>(ifeoma, 'properties/list', {})
    const ikeja = theirs.data.items.find((h) => h.name === 'Kora Ikeja GRA')?.id ?? ''
    const ikejaHouse = await t.rpc<FrontDeskList>(ifeoma, 'frontDesk/list', {
      propertyId: ikeja,
      tab: 'in_house',
    })
    expect(ikejaHouse.data.items.map((row) => row.guestName)).toContain('Thomas Becker')
  })

  it("leaves Chiamaka's shift open on Desk 1 with no figures, Desk 2 free, and the three differences", async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const orgId = org?.id ?? ''
    const cookie = await signInAs(`chiamaka@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const mine = await t.rpc<MyShift>(cookie, 'cash/myShift', { propertyId: vi })
    expect(mine.data.shift).toMatchObject({
      status: 'open',
      number: 1,
      openingFloat: '50000.00',
      drawer: { name: 'Desk 1' },
      handover: {
        floatLeft: '50000.00',
        difference: '0.00',
        fromShift: { number: 2, memberName: 'Tunde Bello' },
      },
    })
    const blind = /"(expected|counted|lines|totalDifference|cashCounted)"\s*:\s*(?!null)/
    expect(JSON.stringify(mine.data)).not.toMatch(blind)
    expect(
      mine.data.drawers.map((d) => [
        d.name,
        d.busy?.memberName ?? null,
        d.lastClose?.floatKept ?? null,
      ]),
    ).toEqual([
      ['Desk 1', 'Chiamaka Eze', '50000.00'],
      ['Desk 2', null, '20000.00'],
    ])
    const tunde = await signInAs(`tunde@kora-${run}.example`)
    const open = await t.rpc<ShiftDetail>(tunde, 'cash/shifts/get', { id: mine.data.shift?.id })
    expect(JSON.stringify(open.data)).not.toMatch(blind)
    const list = await t.rpc<Page<ShiftRow>>(tunde, 'cash/shifts/list', { propertyId: vi })
    // Halima's history shifts on Desk 2 (seed/analytics.ts) aside: the cash seed's own.
    const own = list.data.items.filter((row) => row.memberName !== 'Halima Yusuf')
    expect(
      own.map((row) => [
        row.number,
        row.drawerName,
        row.memberName,
        row.status,
        row.totalDifference,
        row.handoverDifference,
        row.approvedBy,
      ]),
    ).toEqual([
      [1, 'Desk 1', 'Chiamaka Eze', 'open', null, '0.00', null],
      [3, 'Desk 2', 'Ibrahim Musa', 'closed', '12500.00', '0.00', 'Tunde Bello'],
      [2, 'Desk 1', 'Tunde Bello', 'closed', '0.00', '2500.00', null],
      [1, 'Desk 1', 'Chiamaka Eze', 'closed', '2500.00', '0.00', null],
    ])
    const exceptions = await t.db.execute<{
      action: string
      stage: string
      actor: string
      reason: string
    }>(sql`
      select action, after->>'stage' as stage, actor_name as actor, reason from audit_events
      where organization_id = ${orgId} and after->>'exception' = 'cash_variance'
        and after->>'liveProperty' = 'true'
      order by created_at, id`)
    expect(exceptions.rows.map((row) => [row.action, row.stage, row.actor])).toEqual([
      ['cashier_shift.closed', 'close', 'Chiamaka Eze'],
      ['cashier_shift.opened', 'handover', 'Tunde Bello'],
      ['cashier_shift.closed', 'close', 'Ibrahim Musa'],
    ])
    const night = own[1]
    const detail = await t.rpc<ShiftDetail>(tunde, 'cash/shifts/get', { id: night?.id })
    expect(detail.data.shift).toMatchObject({
      status: 'closed',
      floatKept: '20000.00',
      dropNgn: '12500.00',
      dropBagNumber: 'S-2210',
      closeApproval: { name: 'Tunde Bello', method: 'inbox' },
    })
    await expect(
      t.db.execute(
        sql`update cashier_shift_count_lines set counted = 0 where organization_id = ${orgId}`,
      ),
    ).rejects.toMatchObject({ cause: { code: '23001' } })
  })

  it('seeds folios through the services: tax lines add up, payments on shifts, references unique', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const orgId = org?.id ?? ''
    // Every charge's net + tax lines + rounding = its gross.
    const off = await t.db.execute(sql`
      select p.id from folio_postings p
      left join posting_tax_lines l on l.posting_id = p.id
      where p.organization_id = ${orgId}
      group by p.id having p.net + coalesce(sum(l.amount), 0) + p.rounding <> p.gross`)
    expect(off.rows).toEqual([])
    // No payment without a shift except transfer refunds, city ledger settlements (brick 12: no
    // money moves at the desk) and the booking site's (Stage 4 brick 2: no one at a desk);
    // references unique.
    const shiftless = await t.db.execute(sql`
      select id from payments where organization_id = ${orgId} and shift_id is null
        and not (method = 'bank_transfer' and direction = 'out') and method <> 'city_ledger'
        and by_member_id is not null`)
    expect(shiftless.rows).toEqual([])
    const twice = await t.db.execute(sql`
      select reference from payments where organization_id = ${orgId} and reference is not null
        and direction = 'in' and reverses_id is null group by method, pos_terminal_id, reference
        having count(*) > 1`)
    expect(twice.rows).toEqual([])
    // Room nights posted at check-out: Mr Okeke's one, Mr Okonkwo's three (brick 12) and the Room
    // 304 walk-in's one (brick 9); every other night was posted by last night's audit (brick 13),
    // apart from Analytics' history, written as posted on each night (seed/analytics.ts).
    const nights = await t.db.execute<{ n: number }>(sql`
      select (select count(*) from room_night_charges c join stays s on s.id = c.stay_id
          where c.organization_id = ${orgId} and s.quote_hash <> 'seed:analytics')
        - (select coalesce(sum(nights_posted), 0) from night_audit_runs where organization_id = ${orgId})
        as n`)
    expect(Number(nights.rows[0]?.n)).toBe(5)
    // Room 304 out 2 h 50 min after check-in on D − 1: the owner's quick turn (owner-morning step 3),
    // charged that night's Best available price for a Standard Queen.
    const D = calendarDateIn('Africa/Lagos')
    const night304 = await nightsAt(orgId, 'BAR', 'STQ', addDays(D, -1), 1)
    const quick = await t.db.execute<{ words: string; by: string }>(sql`
      select after->>'words' as words, actor_name as by from audit_events
      where organization_id = ${orgId} and action = 'stay.checked_out'
        and after->>'exception' = 'quick_turn'`)
    expect(quick.rows).toEqual([
      {
        words: `Room 304 checked out 2 h 50 min after check-in. Charged ${formatMoney({ amount: toAmount(night304), currency: 'NGN' })} (full night), taxes included. No refund.`,
        by: 'Chiamaka Eze',
      },
    ])
    // The void and the refund carry their exceptions.
    const exceptions = await t.db.execute<{ exception: string }>(sql`
      select after->>'exception' as exception from audit_events
      where organization_id = ${orgId} and action in ('posting.reversed', 'payment.refunded')
        and after->>'exception' is not null order by created_at`)
    expect(exceptions.rows.map((row) => row.exception)).toEqual(['refund', 'void'])
    // Balances: Mr Asante owes ₦14,500.00 plus his nights; Mr Kalu has ₦38,000.00 credit.
    const cookie = await signInAs(`tunde@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const departures = await t.rpc<FrontDeskList>(cookie, 'frontDesk/list', {
      propertyId: vi,
      tab: 'departures',
    })
    const asante = departures.data.items.find((row) => row.guestName === 'Kwame Asante')
    // Due at check-out: ₦14,500.00 of extras once his three nights are covered by the ₦450,000.00
    // transfer. A night on the seeded Saturday 5 Dec price (₦165,000.00) adds the difference, so the
    // nights come from his folio rather than the calendar.
    const asanteFolio = await t.rpc<FolioPage>(cookie, 'folios/get', { stayId: asante?.stayId })
    const asanteNights = asanteFolio.data.postings.items
      .filter((p) => p.kind === 'charge' && p.department === 'rooms')
      .reduce((sum, p) => sum.plus(p.gross), dec('0'))
    expect(asanteFolio.data.postings.items.filter((p) => p.department === 'rooms')).toHaveLength(3)
    expect(asante?.balance).toBe(toAmount(asanteNights.minus('450000').plus('14500')))
    const house = await t.rpc<FrontDeskList>(cookie, 'frontDesk/list', {
      propertyId: vi,
      tab: 'in_house',
    })
    const kalu = house.data.items.find((row) => row.guestName === 'Emeka Kalu')
    const kaluFolio = await t.rpc<FolioPage>(cookie, 'folios/get', { stayId: kalu?.stayId })
    // ₦38,000.00 credit before the audits posted his nights D−2 and D−1 (Best available Executive
    // King, at those nights' prices; brick 13).
    const kaluNights = await nightsAt(orgId, 'BAR', 'EXK', addDays(D, -2), 2)
    expect(kaluFolio.data.folios[0]?.balance).toBe(toAmount(kaluNights.minus('38000')))
    const held = await t.rpc<DepositsList>(cookie, 'deposits/list', { propertyId: vi })
    // His ₦183,750.00 deposit less the first-night penalty (Best available Deluxe King on D+1).
    const firstNight = await nightsAt(orgId, 'BAR', 'DLK', addDays(D, 1), 1)
    expect(held.data.items.find((row) => row.guestName === 'Kola Shittu')).toMatchObject({
      held: toAmount(dec('183750').minus(firstNight)),
      needsDecision: true,
    })
    // Brick 11: the statement Kunle imported matched her transfer by its reference.
    expect(held.data.items.find((row) => row.guestName === 'Ngozi Okafor')).toMatchObject({
      held: '150000.00',
      notConfirmed: false,
      paidBy: 'Transfer · matched',
    })
  })

  it('imports the statement and report as Kunle and matches two deposits; the fixture gives the spec’s result', async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    const orgId = org?.id ?? ''
    const D = calendarDateIn('Africa/Lagos')
    const matched = await t.db.execute<{ how: string; rule: string; guest: string }>(sql`
      select after->>'how' as how, after->>'rule' as rule, after->>'guestName' as guest from audit_events
      where organization_id = ${orgId} and action = 'payment.matched' order by after->>'guestName'`)
    // Both matches can share a timestamp, so order by name.
    expect(matched.rows).toEqual([
      { how: 'auto', rule: 'rrn', guest: 'Mr Kola Shittu' },
      { how: 'auto', rule: 'reference', guest: 'Mrs Ngozi Okafor' },
    ])
    const kunle = await signInAs(`kunle@kora-${run}.example`)
    const tunde = await signInAs(`tunde@kora-${run}.example`)
    const hotels = await t.rpc<{ items: Property[] }>(kunle, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
    const ikeja = hotels.data.items.find((h) => h.name === 'Kora Ikeja GRA')?.id ?? ''
    const summary = await t.rpc<MatchingSummary>(kunle, 'matching/summary', { propertyId: vi })
    // Brick 12 adds Acme's D−1 line, left for the owner (its D−2 line was received to the ledger).
    expect(summary.data).toMatchObject({ linesToMatch: 4, matchedToday: 2, neverImported: false })
    const aged = await t.rpc<{ items: AgedItem[] }>(tunde, 'matching/aged', { propertyId: vi })
    expect(aged.data.items.map((item) => item.words)).toContain(
      `Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · ${formatRateDate(addDays(D, -3), false)} · 3 days`,
    )
    const lines = await t.rpc<Page<StatementLineView>>(kunle, 'matching/lines/list', {
      propertyId: vi,
    })
    const balogun = lines.data.items.find((line) => line.from === 'Transfer · BALOGUN T')
    expect(balogun?.sharedWith).toEqual(['Kora Ikeja GRA'])
    const atIkeja = await t.rpc<Page<StatementLineView>>(kunle, 'matching/lines/list', {
      propertyId: ikeja,
    })
    expect(atIkeja.data.items.map((line) => line.from)).toContain('Transfer · BALOGUN T')
    const desk = await t.rpc<Page<DeskPaymentView>>(kunle, 'matching/payments/list', {
      propertyId: vi,
    })
    expect(desk.data.items.find((p) => p.guestName.endsWith('Kwame Asante'))?.confirmation).toBe(
      'Not confirmed',
    )
    // The owner's file: the Columns step (another layout), then the spec's preview and result.
    const sources = await t.rpc<ImportSources>(kunle, 'imports/statement/sources', {
      propertyId: vi,
    })
    const zenith = sources.data.accounts.find((a) => a.short === 'Zenith Bank ••••4471')
    expect(zenith?.label).toBe(
      'Zenith Bank ••••4471 · NGN · guest transfers, Moniepoint settlements, OPay settlements',
    )
    const content = zenithStatementXlsx(D).toString('base64')
    const created = await t.rpc<ImportJobView>(kunle, 'imports/statement/create', {
      propertyId: vi,
      kind: 'bank_statement',
      bankAccountId: zenith?.id,
      fileName: fixtureName(D),
      content,
    })
    expect(created.data).toMatchObject({ status: 'uploaded', headersChanged: true })
    const previewed = await t.rpc<ImportJobView>(kunle, 'imports/statement/mapping', {
      jobId: created.data.id,
      mapping: ZENITH_XLSX_MAPPING,
      content,
    })
    // Finance is off here, so the SMS alert charge is skipped as a debit, not money out.
    expect(previewed.data.counts).toEqual({
      rows: 9,
      credits: 6,
      debits: 1,
      moneyOut: 0,
      declined: 0,
      duplicates: 1,
      problems: 1,
    })
    expect(previewed.data.errors.map((e) => e.message)).toEqual([
      "Row 9: date 31/11/2026 isn't a real date. Fix it in the file or skip the row.",
    ])
    const applied = await t.rpc<ImportJobView>(kunle, 'imports/apply', {
      idempotencyKey: newId(),
      jobId: created.data.id,
      skipProblems: true,
    })
    expect(applied.data.result).toEqual({
      imported: 6,
      moneyOut: 0,
      matched: 1,
      settlements: 2,
      paystack: 0,
      suggestedLines: 2,
      suggestedPayments: 1,
      left: 1,
    })
    // No card number stored anywhere: the report's card column was never mapped.
    const cards = await t.db.execute(sql`
      select 1 from import_rows where organization_id = ${orgId} and raw::text like '%******%'
      union all select 1 from statement_lines where organization_id = ${orgId} and narration like '%******%'`)
    expect(cards.rows).toEqual([])
  })
  // --- Brick 12: corporate accounts and the city ledger ------------------------------------------

  const orgIdOf = async () => {
    const [org] = await t.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, options.slug))
    return org?.id ?? ''
  }
  const viOf = async (cookie: string) => {
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    return hotels.data.items.find((h) => h.name === 'Kora Victoria Island')?.id ?? ''
  }
  const accountsFor = (cookie: string, input: Record<string, unknown> = {}) =>
    t.rpc<AccountList>(cookie, 'corporate/list', { pageSize: 100, ...input })

  it('gives Acme its balance, ageing and past terms with Kora Hospitality Ltd, Halden over its limit', async () => {
    const kunle = await signInAs(`kunle@kora-${run}.example`)
    const list = await accountsFor(kunle)
    expect(list.data.items.map((row) => [row.number, row.name])).toEqual(
      expect.arrayContaining([
        ['CL-0001', 'Acme Energy Ltd'],
        ['CL-0002', 'Halden Oil Services'],
        ['CL-0003', 'Brightwater Capital Ltd'],
      ]),
    )
    const byName = (name: string) => list.data.items.find((row) => row.name === name)
    const acme = await t.rpc<AccountDetail>(kunle, 'corporate/get', {
      accountId: byName('Acme Energy Ltd')?.id,
    })
    expect(acme.data).toMatchObject({
      tin: '10293847-0001',
      rcNumber: 'RC 845512',
      contactName: 'Olumide Bassey',
      billingEmail: 'accounts@acme-energy.example',
      paysFor: 'room_nights',
      creditLimit: '15000000.00',
      paymentTermsDays: 30,
    })
    expect(acme.data.companies.map((c) => [c.name, c.balance])).toEqual([
      ['Kora Hospitality Ltd', '4420000.00'],
    ])
    expect(acme.data.companies[0]?.ageing).toMatchObject({
      d0_30: '2700000.00',
      d31_60: '1720000.00',
      d61_90: '0.00',
      d90: '0.00',
      pastTerms: '1720000.00',
      total: '4420000.00',
    })
    expect(acme.data.rates.map((rate) => rate.planName).sort()).toEqual([
      'Acme Energy',
      'Acme Energy B&B',
    ])
    expect(byName('Halden Oil Services')).toMatchObject({
      credit: { status: 'over', limit: '10000000.00' },
      figures: {
        // Stage 5 brick 3: its ₦1,425,000.00 transfer and ₦75,000.00 WHT on PH/2611/0251.
        balance: '11950000.00',
        ageing: {
          d0_30: '2700000.00',
          d31_60: '3850000.00',
          d61_90: '1900000.00',
          d90: '3500000.00',
        },
      },
    })
    expect(byName('Brightwater Capital Ltd')).toMatchObject({
      credit: { limit: '5000000.00' },
      figures: { balance: '0.00' },
    })
    // Tunde works only at Victoria Island: Halden is Kora Port Harcourt's client.
    const tunde = await signInAs(`tunde@kora-${run}.example`)
    const atVi = await accountsFor(tunde, { propertyId: await viOf(tunde) })
    expect(atVi.data.items.map((row) => row.name)).toContain('Acme Energy Ltd')
    expect(atVi.data.items.map((row) => row.name)).not.toContain('Halden Oil Services')
  })

  it('issues KHL-000118 to Acme at Mr Okonkwo’s check-out, frozen by its hash; the next is KHL-000119', async () => {
    const orgId = await orgIdOf()
    const D = calendarDateIn('Africa/Lagos')
    const invoices = await t.db.execute<{
      number_text: string
      issue_date: string
      amount: string
      snapshot: InvoiceData
      content_hash: string
    }>(sql`
      select number_text, issue_date::text, amount::text, snapshot, content_hash
      from city_ledger_invoices where organization_id = ${orgId} and kind = 'stay'`)
    expect(invoices.rows.map((row) => [row.number_text, row.issue_date, row.amount])).toEqual([
      ['KHL-000118', addDays(D, -6), '540000.00'],
    ])
    const issued = invoices.rows[0]
    expect(issued && contentHashOf(issued.snapshot)).toBe(issued?.content_hash)
    expect(JSON.stringify(issued?.snapshot)).toContain('Chinedu Okonkwo')
    const owner = await signInAs(`adaeze@${options.emailDomain}`)
    const companies = await t.rpc<{ items: Entity[] }>(owner, 'entities/list', {})
    expect(
      companies.data.items.map((c) => [
        c.name,
        c.invoiceNumbering?.next,
        c.invoiceNumbering?.fixed,
      ]),
    ).toEqual([
      ['Kora Hospitality Ltd', 'KHL-000119', true],
      ['Kora Hotels Abuja Ltd', 'KHA-000001', false],
      ['Kora PH Ltd', 'KPH-000001', false],
    ])
    // City ledger settlements move no money at the desk: never on a shift.
    const onShift = await t.db.execute<{ shifted: number; all: number }>(sql`
      select count(*) filter (where shift_id is not null)::int as shifted, count(*)::int as all
      from payments where organization_id = ${orgId} and method = 'city_ledger'`)
    expect(onShift.rows[0]).toEqual({ shifted: 0, all: 1 })
  })

  it('receives the D−2 Acme transfer to the city ledger and leaves the D−1 line suggested for Acme', async () => {
    const orgId = await orgIdOf()
    const kunle = await signInAs(`kunle@kora-${run}.example`)
    const vi = await viOf(kunle)
    const lines = await t.rpc<Page<StatementLineView>>(kunle, 'matching/lines/list', {
      propertyId: vi,
    })
    const left = lines.data.items.find(
      (line) => line.narration === 'ACME ENERGY LTD PYT KHL-000118',
    )
    expect(left).toMatchObject({
      status: 'unmatched',
      amount: '540000.00',
      cityLedger: { name: 'Acme Energy Ltd', number: 'CL-0001', reason: 'invoice_number' },
      canReceive: true,
    })
    const received = await t.db.execute<{ status: string; amount: string; by_name: string }>(sql`
      select l.status, r.amount::text, r.by_name from statement_lines l
      join city_ledger_receipts r on r.statement_line_id = l.id
      where l.organization_id = ${orgId} and l.narration = 'TRF FROM ACME ENERGY LTD CL-0001'`)
    expect(received.rows).toEqual([
      { status: 'matched', amount: '2000000.00', by_name: 'Kunle Ade' },
    ])
  })

  it('bills Mr Ajibola’s and Mr Mensah’s room nights to Acme, guaranteed by the company', async () => {
    const orgId = await orgIdOf()
    const billed = await t.db.execute<{
      name: string
      routing: string
      guarantee: string
      account: string | null
      status: string
    }>(sql`
      select g.first_name || ' ' || g.last_name as name, s.routing, r.guarantee, a.name as account,
        s.status from stays s
      join reservations r on r.id = s.reservation_id
      join guests g on g.id = s.guest_id
      left join corporate_accounts a on a.id = s.bill_to_account_id
      where s.organization_id = ${orgId}
        and g.first_name || ' ' || g.last_name in ('Kayode Ajibola', 'Daniel Mensah', 'Chinedu Okonkwo')
      order by g.last_name`)
    expect(billed.rows).toEqual([
      {
        name: 'Kayode Ajibola',
        routing: 'room_nights',
        guarantee: 'company',
        account: 'Acme Energy Ltd',
        status: 'checked_in',
      },
      {
        name: 'Daniel Mensah',
        routing: 'room_nights',
        guarantee: 'company',
        account: 'Acme Energy Ltd',
        status: 'confirmed',
      },
      {
        name: 'Chinedu Okonkwo',
        routing: 'room_nights',
        guarantee: 'company',
        account: 'Acme Energy Ltd',
        status: 'checked_out',
      },
    ])
    // Due out today: the minibar on Folio A, his three nights to Folio B, settled to Acme.
    const chiamaka = await signInAs(`chiamaka@kora-${run}.example`)
    const vi = await viOf(chiamaka)
    const departures = await t.rpc<FrontDeskList>(chiamaka, 'frontDesk/list', {
      propertyId: vi,
      tab: 'departures',
    })
    const ajibola = departures.data.items.find((row) => row.guestName === 'Kayode Ajibola')
    const prep = await t.rpc<CheckOutPrep>(chiamaka, 'checkOut/prepare', {
      stayId: ajibola?.stayId,
    })
    // His nights were posted to Folio B by last night's audit (brick 13): none left for check-out.
    expect(prep.data.nightsTotal).toBe('0.00')
    expect(
      prep.data.folios.map((f) => [f.letter, f.balance, f.cityLedger?.available ?? null]),
    ).toEqual([
      ['A', '4500.00', null],
      ['B', '390000.00', true],
    ])
    // Mrs Dubois' Folio B stays a named payer, not an account.
    const dubois = await t.db.execute<{ payer_name: string; account: string | null }>(sql`
      select f.payer_name, f.corporate_account_id::text as account from folios f
      join stays s on s.id = f.stay_id join guests g on g.id = s.guest_id
      where f.organization_id = ${orgId} and g.last_name = 'Dubois' and f.letter = 'B'`)
    expect(dubois.rows).toEqual([{ payer_name: 'Lumière SARL', account: null }])
  })

  it("connects Demo Paystack for Kora Hospitality Ltd: Mr Shittu's deposit verified, Mrs Dubois' request expired", async () => {
    const orgId = (await seedDemo(t.db, options)).organizationId
    const connections = await t.db.execute<{ provider: string; mode: string; sealed: string }>(sql`
      select c.provider::text, c.mode::text, c.secret_key_sealed as sealed from payment_provider_connections c
      join entities e on e.id = c.entity_id
      where c.organization_id = ${orgId} and c.status = 'active' and e.name = 'Kora Hospitality Ltd'`)
    expect(connections.rows).toEqual([
      { provider: 'demo', mode: 'test', sealed: expect.stringMatching(/^v1\./) },
    ])
    // No secret anywhere unsealed: the demo key starts "demo_".
    const leaked = await t.db.execute(sql`
      select 1 from payment_provider_connections where organization_id = ${orgId}
        and (secret_key_sealed like '%demo\\_%' or webhook_token_sealed like 'demo\\_%')
      union all select 1 from audit_events where organization_id = ${orgId} and after::text like '%demo\\_%'`)
    expect(leaked.rows).toEqual([])
    const deposit = await t.db.execute<Record<string, string>>(sql`
      select p.provider_reference, p.guest_fee::text, p.gross_paid::text, p.amount_ngn::text, p.deposit::text
      from payments p join payment_requests r on r.id = p.payment_request_id
      join stays s on s.id = r.stay_id join guests g on g.id = s.guest_id
      where p.organization_id = ${orgId} and g.last_name = 'Shittu' and g.first_name = 'Rasheed'`)
    expect(deposit.rows).toEqual([
      {
        provider_reference: expect.stringMatching(/^vh_/),
        guest_fee: '2000.00',
        gross_paid: '152000.00',
        amount_ngn: '150000.00',
        deposit: 'true',
      },
    ])
    const expired = await t.db.execute<{ status: string; payment_id: string | null }>(sql`
      select r.status::text, r.payment_id from payment_requests r join folios f on f.id = r.folio_id
      where r.organization_id = ${orgId} and f.letter = 'B'`)
    expect(expired.rows).toEqual([{ status: 'expired', payment_id: null }])
    // Never in the matching pool; the settlement is there to set aside.
    const kunle = await signInAs(`kunle@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(kunle, 'properties/list', {})
    const vi = hotels.data.items.find((h) => h.name === 'Kora Victoria Island')
    const pool = await t.rpc<{ items: { methodWords?: string; id: string }[] }>(
      kunle,
      'matching/payments/list',
      { propertyId: vi?.id },
    )
    const paystackIds = await t.db.execute<{ id: string }>(
      sql`select id from payments where organization_id = ${orgId} and method = 'paystack'`,
    )
    // Mr Shittu's, Mrs Lawal's after the settlement was fetched (brick 13b), and Ngozi Eze's deposit
    // on the booking site (Stage 4 brick 2).
    expect(paystackIds.rows.length).toBe(3)
    expect(pool.data.items.some((p) => paystackIds.rows.some((row) => row.id === p.id))).toBe(false)
    const settlements = await t.db.execute<{ net: string }>(
      sql`select net_total::text as net from provider_settlements where organization_id = ${orgId}`,
    )
    // Mr Shittu's ₦150,000.00 and Mrs Lawal's full stay (brick 13b), the guest paying the fees,
    // and Ngozi Eze's site deposit as Paystack pays it out (what she paid less the fee on it).
    const site = await t.db.execute<{ net: string }>(sql`
      select (p.gross_paid - coalesce(p.provider_fee, 0))::text as net from payments p
      join payment_requests q on q.id = p.payment_request_id
      where p.organization_id = ${orgId} and q.kind::text = 'checkout'`)
    // Mrs Lawal's full stay: Non-refundable Standard Queen, D → D+2, at that week's prices.
    const lawal = await nightsAt(orgId, 'NRF', 'STQ', calendarDateIn('Africa/Lagos'), 2)
    expect(settlements.rows).toEqual([
      {
        net: toAmount(
          dec('150000.00')
            .plus(lawal)
            .plus(site.rows[0]?.net ?? '0'),
        ),
      },
    ])
  })

  it('closed last night at every hotel; Kora Victoria Island has tonight’s checks to fix', async () => {
    const orgId = (await seedDemo(t.db, options)).organizationId
    const D = calendarDateIn('Africa/Lagos')
    const D1 = addDays(D, -1)
    const closes = await t.db.execute<{
      name: string
      by: string
      balanced: boolean
      status: string
    }>(sql`
      select p.name, c.closed_by_name as by, (c.figures->>'balanced')::boolean as balanced,
        r.status::text as status
      from day_closes c join properties p on p.id = c.property_id
      join night_audit_runs r on r.id = c.run_id
      where c.organization_id = ${orgId} and c.business_date = ${D1}::date order by p.name`)
    expect(closes.rows).toHaveLength(4)
    for (const row of closes.rows)
      expect(row).toMatchObject({ balanced: true, status: 'completed' })
    expect(closes.rows.find((r) => r.name === 'Kora Victoria Island')?.by).toBe('Ibrahim Musa')
    const uncharged = await t.db.execute(sql`
      select n.id from stay_nights n join stays s on s.id = n.stay_id
      left join room_night_charges c on c.stay_night_id = n.id and c.reversal_posting_id is null
      where s.organization_id = ${orgId} and s.status = 'checked_in' and n.date <= ${D1}::date
        and c.id is null`)
    expect(uncharged.rows).toEqual([])
    // The close's stayover step (Stage 2 brick 1): every room in house since before D is dirty or
    // was changed by the desk this morning (303), each turned once, by the person who closed.
    const stayovers = await t.db.execute<{ status: string; turned: number }>(sql`
      select r.housekeeping_status::text as status,
        (select count(*)::int from audit_events e where e.entity_id = r.id
          and e.action = 'room.status_changed' and e.after->>'source' = 'stayover') as turned
      from stays s join rooms r on r.id = s.room_id join properties p on p.id = s.property_id
      where s.organization_id = ${orgId} and p.name = 'Kora Victoria Island'
        and s.status = 'checked_in' and s.arrival < ${D}::date and r.number <> '303'`)
    expect(stayovers.rows.length).toBeGreaterThan(10)
    for (const row of stayovers.rows) expect(row.status).toBe('dirty')
    expect(stayovers.rows.every((row) => row.turned <= 1)).toBe(true)
    expect(stayovers.rows.some((row) => row.turned === 1)).toBe(true)
    const ibrahim = await signInAs(`ibrahim@kora-${run}.example`)
    const vi = await viOf(ibrahim)
    const state = await t.rpc<NightAuditState>(ibrahim, 'nightAudit/state', { propertyId: vi })
    expect(state.data.hotel.businessDate).toBe(D)
    expect(state.data.lastClose?.closedByName).toBe('Ibrahim Musa')
    const blocks = state.data.checks.filter((c) => c.tone === 'block').map((c) => c.kind)
    expect(blocks).toEqual(expect.arrayContaining(['departures', 'shifts']))
    expect(state.data.arrivals.length).toBeGreaterThan(0)
  })

  it('arrives four guests with the spec’s cover: not covered, part covered, Acme, a deposit', async () => {
    const chiamaka = await signInAs(`chiamaka@kora-${run}.example`)
    const vi = await viOf(chiamaka)
    const arrivals = await t.rpc<FrontDeskList>(chiamaka, 'frontDesk/list', {
      propertyId: vi,
      tab: 'arrivals',
    })
    const row = (name: string) => arrivals.data.items.find((r) => r.guestName === name)
    // Mrs Adebayo: nothing paid; Mrs Okafor: her matched ₦150,000.00 deposit counts.
    expect(Number(row('Funmilayo Adebayo')?.cover?.notCovered)).toBeGreaterThan(0)
    // Her stay is Bed & breakfast Deluxe King, D → D+2, at that week's prices.
    const okafor = await nightsAt(await orgIdOf(), 'BB', 'DLK', calendarDateIn('Africa/Lagos'), 2)
    expect(row('Ngozi Okafor')?.cover).toEqual({
      notCovered: toAmount(okafor.minus('150000')),
      companyName: null,
    })
    expect(row('Daniel Mensah')?.cover).toEqual({
      notCovered: '0.00',
      companyName: expect.stringMatching(/^Acme Energy/),
    })
    expect(row('Bisi Lawal')?.cover).toEqual({ notCovered: '0.00', companyName: null })
    const prepared = await t.rpc<CheckInPrepare>(chiamaka, 'checkIn/prepare', {
      stayId: row('Ngozi Okafor')?.stayId,
    })
    expect(prepared.data.cover).toMatchObject({
      total: toAmount(okafor),
      received: '150000.00',
      notCovered: toAmount(okafor.minus('150000')),
    })
    expect(prepared.data.cover?.payments[0]).toMatchObject({
      amount: '150000.00',
      method: 'bank_transfer',
      deposit: true,
      how: 'matched',
    })
    // No walk-in not paid written by brick 13b's code.
    const orgId = await orgIdOf()
    const unpaid = await t.db.execute(sql`
      select id from audit_events where organization_id = ${orgId}
        and after->>'exception' = 'walk_in_unpaid'`)
    expect(unpaid.rows).toEqual([])
  })

  it('gives Blessing her 8 rooms on floors 4 and 5, assigned by Grace (room-attendant-shift.md)', async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const grace = await signInAs(`grace@kora-${run}.example`)
    const vi = await viOf(grace)
    const board = await t.rpc<Board>(grace, 'housekeeping/board', { propertyId: vi })
    expect(board.status).toBe(200)
    expect(board.data.can.assign).toBe(true)
    const hers = board.data.rooms
      .filter((r) => r.assignment?.attendantName === 'Blessing Udo')
      .map((r) => r.number)
      .sort()
    expect(hers).toEqual(['401', '402', '403', '404', '405', '502', '503', '504'])
    const blessing = board.data.attendants.find((a) => a.name === 'Blessing Udo')
    // Deluxe Kings on 4 (1.0 each), Executive Kings on 5 (1.5 each).
    expect(blessing).toMatchObject({ rooms: 8, done: 0, credits: '9.5', floors: [4, 5] })
    expect(board.data.attendants.map((a) => a.name)).toEqual([
      'Blessing Udo',
      'Grace Akpan',
      'Peter Eko',
    ])
    const events = await t.db.execute<{ actor: string }>(sql`
      select actor_name as actor from audit_events where organization_id = ${orgId}
        and action = 'room.assigned'`)
    expect(events.rows).toHaveLength(8)
    expect(events.rows.every((row) => row.actor === 'Grace Akpan')).toBe(true)
  })
  it("puts this morning's work orders on Sani's board at Victoria Island (stage-2-work-orders.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const sani = await signInAs(`sani@kora-${run}.example`)
    const vi = await viOf(sani)
    const board = await t.rpc<WorkOrderBoard>(sani, 'workOrders/board', { propertyId: vi })
    expect(board.status).toBe(200)
    // Every room out of order tonight, work order or not: 503 from the tape chart seed (D8).
    expect(board.data.counts).toEqual({ open: 3, urgent: 1, outOfOrder: 1 })
    // Urgent first; the rest by when they were reported (all "now" when seeded before 06:30).
    expect(board.data.items[0]?.number).toBe('WO-0001')
    expect(
      board.data.items
        .map((i) => [i.number, i.room?.number ?? i.location, i.status])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['WO-0001', '702', 'open'],
      ['WO-0002', '905', 'assigned'],
      ['WO-0003', 'Main kitchen', 'in_progress'],
      ['WO-0004', 'Lobby lift', 'resolved'],
    ])
    expect(board.data.items[0]?.room?.occupancy).toBe('stayover')
    expect(board.data.items.find((i) => i.number === 'WO-0002')?.assignee?.name).toBe('Sani Bello')
  })
  it("leaves Blessing's 10:00 skipper in 406 open for Tunde, with check times at every hotel (stage-2-room-checks.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const times = await t.db.execute<{ times: string[] }>(sql`
      select room_check_times as times from properties where organization_id = ${orgId}`)
    expect(times.rows).toHaveLength(4)
    expect(times.rows.every((r) => r.times.join() === '10:00,16:00,22:00')).toBe(true)
    const tunde = await signInAs(`tunde@kora-${run}.example`)
    const vi = await viOf(tunde)
    const open = await t.rpc<OpenDiscrepancies>(tunde, 'roomChecks/discrepancies', {
      propertyId: vi,
    })
    // 10:00 today (last night's 22:00 when the seed runs before 10:00).
    expect(open.data.items.map((d) => [d.kind, d.roomNumber, d.canResolve])).toEqual([
      ['skipper', '406', true],
    ])
    expect(open.data.items[0]?.words).toMatch(
      /^Room 406 · shown vacant, found used at (10|22):00 \(attendant: Blessing Udo\)$/,
    )
    const room = await t.db.execute<{ status: string }>(sql`
      select housekeeping_status as status from rooms where property_id = ${vi} and number = '406'`)
    expect(room.rows[0]?.status).toBe('dirty')
    const audit = await t.rpc<NightAuditState>(tunde, 'nightAudit/state', { propertyId: vi })
    expect(audit.data.checks.find((c) => c.kind === 'room_discrepancies')?.tone).toBe('block')
  })
  it("prices Victoria Island's minibar all-in and leaves 808's late charge for the desk (stage-2-minibar.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const chiamaka = await signInAs(`chiamaka@kora-${run}.example`)
    const vi = await viOf(chiamaka)
    const grace = await signInAs(`grace@kora-${run}.example`)
    const list = await t.rpc<MinibarList>(grace, 'minibar/items', { propertyId: vi })
    expect(list.data.items.map((i) => [i.name, i.price, i.taxCategory])).toEqual([
      ['Cashew nuts', '5000.00', 'food'],
      ['Chapman can', '2500.00', 'beverage'],
      ['Chivita juice', '3000.00', 'beverage'],
      ['Coca-Cola', '2500.00', 'beverage'],
      ['Roasted nuts', '2000.00', 'food'],
      ['Water 75cl', '1000.00', 'beverage'],
    ])
    const late = await t.rpc<LateCharges>(chiamaka, 'minibar/lateCharges', { propertyId: vi })
    expect(late.data.items.map((i) => [i.roomNumber, i.total, i.byName])).toEqual([
      ['808', '4500.00', 'Blessing Udo'],
    ])
  })
  it("keeps Victoria Island's found items: one due to dispose, a passport first (stage-2-lost-and-found.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const grace = await signInAs(`grace@kora-${run}.example`)
    const vi = await viOf(grace)
    const held = await t.rpc<LostItemsPage>(grace, 'lostItems/list', { propertyId: vi })
    expect(held.data.items.map((i) => [i.number, i.description, i.roomNumber ?? i.place])).toEqual([
      ['LF-0005', 'Passport, green', 'Lobby'],
      ['LF-0001', 'Phone charger, black', '304'],
      ['LF-0002', 'Gold earring, bathroom', '1101'],
      ['LF-0004', 'Black sweater, size L', '614'],
    ])
    expect(held.data.counts).toEqual({ held: 4, due: 2 })
    const closed = await t.rpc<LostItemsPage>(grace, 'lostItems/list', {
      propertyId: vi,
      view: 'closed',
    })
    expect(closed.data.items.map((i) => [i.number, i.status])).toEqual([['LF-0003', 'returned']])
    const charger = held.data.items.find((i) => i.number === 'LF-0001')
    const detail = await t.rpc<LostItemDetail>(grace, 'lostItems/get', { id: charger?.id })
    expect(detail.data.stay?.inHouse).toBe(false)
    expect(detail.data.foundByName).toBe('Blessing Udo')
  })
  it("logs Victoria Island's week of power and diesel, with the target (stage-2-power-log.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'housekeeping', to: 'on', reason: 'Seed test' })
    const sani = await signInAs(`sani@kora-${run}.example`)
    const vi = await viOf(sani)
    const log = await t.rpc<PowerLog>(sani, 'powerLog/get', { propertyId: vi })
    expect(log.data.generators.map((g) => [g.name, g.tankLitres])).toEqual([
      ['Generator 1 · 500 kVA diesel', 15000],
      ['Generator 2 · 500 kVA diesel', 15000],
    ])
    expect(log.data.days.every((d) => d.saved)).toBe(true)
    expect(log.data).toMatchObject({ price: '1150.00', target: '11000.00' })
    expect(log.data.tiles.used).toEqual({ litres: '5600.0', cost: '6440000.00' })
    expect(log.data.tiles.tank).toMatchObject({ percent: 62, daysLeft: 23 })
    expect(log.data.deliveries).toEqual([
      expect.objectContaining({ litres: '4000.0', byName: 'Sani Bello' }),
    ])
    // Last night's close gives yesterday its cost per occupied room.
    expect(log.data.days.at(-2)?.perRoom).not.toBeNull()
  })
  it('sets up Calabash, the Pool bar and Room service with tables and the all-in menu (stage-3-outlets-and-menus.md, stage-3-room-service.md)', async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'restaurant_pos', to: 'on', reason: 'Seed test' })
    const femi = await signInAs(`femi@kora-${run}.example`)
    const vi = await viOf(femi)
    const menu = await t.rpc<PosMenu>(femi, 'pos/menu', { propertyId: vi })
    expect(
      menu.data.outlets.map((o) => [
        o.name,
        o.kind,
        o.closesAt,
        o.pricesIncludeTaxes,
        o.tables.length,
      ]),
    ).toEqual([
      ['Calabash restaurant', 'restaurant', '23:00', true, 16],
      ['Pool bar', 'bar', '00:00', true, 12],
      ['Room service', 'room_service', '23:30', true, 0],
    ])
    expect(menu.data.outlets[0]?.areas).toEqual(['Main hall', 'Terrace', 'Private room'])
    expect(menu.data.stations.map((s) => s.name)).toEqual(['BAR-2', 'GRILL-1', 'KITCHEN-1'])
    const [calabash, pool, roomService] = menu.data.outlets
    const price = (name: string, outletId?: string) =>
      menu.data.items.find((i) => i.name === name)?.prices.find((p) => p.outletId === outletId)
        ?.price
    expect(price('Star lager', calabash?.id)).toBe('4000.00')
    expect(price('Star lager', pool?.id)).toBe('3500.00')
    expect(price('Hennessy VS', calabash?.id)).toBeUndefined()
    expect(price('Grilled tilapia', calabash?.id)).toBe('24000.00')
    // Room service's own prices (brick 6b), from the kitchen and the bar.
    expect(price('Goat meat pepper soup', roomService?.id)).toBe('12000.00')
    expect(price('Chapman', roomService?.id)).toBe('6500.00')
    expect(price('Grilled tilapia', roomService?.id)).toBeUndefined()
    expect(
      menu.data.stations.filter((s) => s.outletIds.includes(roomService?.id ?? '')).length,
    ).toBe(3)
    const tilapia = menu.data.items.find((i) => i.name === 'Grilled tilapia')
    expect(
      tilapia?.groups.map((g) => [g.name, g.options.map((o) => `${o.name} ${o.price}`)]),
    ).toEqual([
      ['Side', ['Fried plantain 3000.00']],
      ['Preparation', ['Extra pepper 0.00', 'No onions 0.00']],
    ])
  })
  it('gives the POS tablets their outlets (stage-3-take-orders.md)', async () => {
    const orgId = await orgIdOf()
    const rows = await t.db.execute<{ name: string; outlet: string | null }>(sql`
      select d.name, o.name as outlet from devices d left join pos_outlets o on o.id = d.home_outlet_id
      where d.organization_id = ${orgId} and d.kind = 'pos' order by d.name`)
    expect(rows.rows.map((row) => [row.name, row.outlet])).toEqual([
      ['POS-VI-03', 'Calabash restaurant'],
      ['POS-VI-04', 'Calabash restaurant'],
      ['POS-VI-05', 'Pool bar'],
    ])
  })
  it('puts KDS-VI-01 at the pass with Calabash tables 7, 8 and 14 sent (stage-3-kitchen-display.md)', async () => {
    const orgId = await orgIdOf()
    const stations = await t.db.execute<{ name: string }>(sql`
      select s.name from kitchen_display_stations k join devices d on d.id = k.device_id
      join pos_stations s on s.id = k.station_id
      where d.organization_id = ${orgId} and d.name = 'KDS-VI-01' and d.kind = 'kitchen_display'
      order by s.name`)
    expect(stations.rows.map((row) => row.name)).toEqual(['GRILL-1', 'KITCHEN-1'])
    const tickets = await t.db.execute<{ tbl: string; station: string; offline: boolean }>(sql`
      select tb.name as tbl, s.name as station, t.printed_offline as offline from pos_tickets t
      join pos_checks c on c.id = t.check_id join pos_tables tb on tb.id = c.table_id
      join pos_stations s on s.id = t.station_id join pos_outlets o on o.id = c.outlet_id
      where t.organization_id = ${orgId} and t.bumped_at is null
        and o.name = 'Calabash restaurant' order by t.number`)
    expect(
      tickets.rows.map((row) => `${row.tbl} ${row.station}${row.offline ? ' offline' : ''}`),
    ).toEqual([
      '7 KITCHEN-1',
      '7 BAR-2',
      '8 KITCHEN-1',
      '8 GRILL-1',
      '14 GRILL-1 offline',
      '14 BAR-2 offline',
    ])
  })
  it("puts last night's Pool bar void after send on table 3 in the report (stage-3-voids-and-comps.md)", async () => {
    const orgId = await orgIdOf()
    const events = await t.db.execute<{
      business_date: string
      actor_name: string
      reason: string
      amount: string
      self: string
      exception: string
    }>(sql`
      select e.business_date::text, e.actor_name, e.reason, e.after->>'amount' as amount,
        e.after->>'selfApproved' as self, e.after->>'exception' as exception
      from audit_events e join properties p on p.id = e.property_id
      where e.organization_id = ${orgId} and e.action = 'pos_check.line_voided_after_send'
        and p.name = 'Kora Victoria Island'
      order by e.after->>'amount'`)
    const [vi] = (
      await t.db.execute<{ d: string }>(sql`
        select (business_date - 1)::text as d from properties
        where organization_id = ${orgId} and name = 'Kora Victoria Island'`)
    ).rows
    expect(events.rows).toEqual(
      ['18000.00', '20000.00'].map((amount) => ({
        business_date: vi?.d,
        actor_name: 'Femi Adeyemi',
        reason: 'Entered on the wrong table: re-rung on table 6',
        amount,
        self: 'true',
        exception: 'pos_void_after_send',
      })),
    )
  })
  it("asks a deposit on Victoria Island's site, Paystack or not: Ngozi Eze paid, Bayo Adeyemi released (stage-4-site-payments.md)", async () => {
    const orgId = await orgIdOf()
    const sites = await t.db.execute<{ name: string; payment: string; percent: string | null }>(sql`
      select p.name, s.payment::text as payment, s.deposit_percent::text as percent
      from booking_sites s join properties p on p.id = s.property_id
      where s.organization_id = ${orgId} order by p.name`)
    expect(sites.rows).toEqual([
      { name: 'Kora Abuja', payment: 'deposit', percent: null },
      { name: 'Kora Ikeja GRA', payment: 'hotel', percent: null },
      { name: 'Kora Victoria Island', payment: 'deposit', percent: null },
    ])
    const free = await t.db.execute<{ guest: string; status: string; busy: number }>(sql`
      select g.first_name || ' ' || g.last_name as guest, b.release_status::text as status,
        jsonb_array_length(s.guarantee_dates) as busy
      from site_bookings b join reservations r on r.id = b.reservation_id
      join guests g on g.id = r.guest_id join booking_sites s on s.property_id = r.property_id
      where b.organization_id = ${orgId} and g.last_name = 'Yusuf'`)
    expect(free.rows).toEqual([{ guest: 'Halima Yusuf', status: 'holding', busy: 1 }])
    const bookings = await t.db.execute<{
      guest: string
      status: string
      paid: string
      reservation: string
    }>(sql`
      select g.first_name || ' ' || g.last_name as guest, b.payment_status::text as status,
        r.status::text as reservation,
        coalesce((select sum(p.amount_ngn) from payments p join payment_requests q
          on q.id = p.payment_request_id where q.reservation_id = r.id), 0)::numeric(14,2)::text as paid
      from site_bookings b join reservations r on r.id = b.reservation_id
      join guests g on g.id = r.guest_id
      where b.organization_id = ${orgId} and b.payment_status is not null order by guest`)
    expect(bookings.rows.map(({ paid, ...rest }) => ({ ...rest, paid: dec(paid).gt(0) }))).toEqual([
      { guest: 'Bayo Adeyemi', status: 'released', reservation: 'cancelled', paid: false },
      { guest: 'Ngozi Eze', status: 'paid', reservation: 'confirmed', paid: true },
    ])
  })
  it("opens Chiamaka's guest inbox on Ada Okafor's unread chat and Mr Mensah's she handles (stage-4-whatsapp-inbox.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'booking_engine', to: 'on', reason: 'Seed test' })
    const cookie = await signInAs(`chiamaka@${options.emailDomain}`)
    const list = await t.rpc<{
      items: {
        guestName: string
        unread: number
        linked: boolean
        handler: { name: string } | null
      }[]
      counts: { unread: number; mine: number; unassigned: number }
    }>(cookie, 'inbox/list', { channel: 'whatsapp' })
    expect(list.status).toBe(200)
    // Instagram's chats (brick 7) and the booking assistant's (brick 8) sit beside these two.
    const byName = (name: string) => list.data.items.find((item) => item.guestName === name)
    expect(byName('Ada Okafor')).toMatchObject({ unread: 1, linked: false, handler: null })
    expect(byName('Daniel Mensah')).toMatchObject({
      unread: 0,
      linked: true,
      handler: { name: 'Chiamaka Eze' },
    })
    expect(list.data.counts.mine).toBe(1)
    const replies = await t.db.execute<{ n: string }>(sql`
      select count(*)::text as n from quick_replies where organization_id = ${orgId}`)
    expect(Number(replies.rows[0]?.n)).toBe(5)
  })

  it('has the booking assistant on at Victoria Island, one chat quoted and one handed over (stage-4-booking-assistant.md)', async () => {
    const orgId = await orgIdOf()
    const settings = await t.db.execute<{ on: boolean; daily_cap: number; length: number }>(sql`
      select s.on, s.daily_cap, length(s.what_to_know) as length from assistant_settings s
      where s.organization_id = ${orgId}`)
    expect(settings.rows).toEqual([{ on: true, daily_cap: 300, length: expect.any(Number) }])
    const chats = await t.db.execute<{
      channel: string
      unread: number
      handler: string | null
      reasons: string[] | null
      reply: string
    }>(sql`
      select c.channel::text as channel, c.unread, c.handler_member_id as handler,
        c.assistant_reasons::text[] as reasons, m.body as reply
      from conversations c
      join conversation_messages m on m.conversation_id = c.id and m.by_assistant
      where c.organization_id = ${orgId}
      order by c.channel::text`)
    const [instagram, whatsapp] = chats.rows
    expect(whatsapp?.reply).toContain('assistant')
    expect(whatsapp?.reply).toMatch(/₦[\d,]+/)
    expect(whatsapp?.reply).toContain('channel=whatsapp')
    expect(instagram).toMatchObject({
      unread: 1,
      handler: null,
      reasons: ['discount', 'group'],
    })
  })

  it("asks the first night by transfer at Kora Abuja: Chidi Nwosu said he's paid, Funke Bello hasn't, Emeka Obi released (decision 0055)", async () => {
    const orgId = await orgIdOf()
    const holds = await t.db.execute<{
      guest: string
      status: string
      said: number
      account: string
      reservation: string
    }>(sql`
      select g.first_name || ' ' || g.last_name as guest, h.status::text as status,
        h.said_paid_count as said, h.account_number as account, r.status::text as reservation
      from transfer_holds h join reservations r on r.id = h.reservation_id
      join guests g on g.id = r.guest_id
      where h.organization_id = ${orgId} order by guest`)
    expect(holds.rows).toEqual([
      {
        guest: 'Chidi Nwosu',
        status: 'awaiting',
        said: 1,
        account: '0690001122',
        reservation: 'confirmed',
      },
      {
        guest: 'Emeka Obi',
        status: 'released',
        said: 0,
        account: '0690001122',
        reservation: 'cancelled',
      },
      {
        guest: 'Funke Bello',
        status: 'awaiting',
        said: 0,
        account: '0690001122',
        reservation: 'confirmed',
      },
    ])
    const site = await t.db.execute<{ on: boolean; rule: string; hold: number }>(sql`
      select s.transfer_on as on, s.deposit_rule::text as rule, s.transfer_hold_minutes as hold
      from booking_sites s join properties p on p.id = s.property_id
      where s.organization_id = ${orgId} and p.name = 'Kora Abuja'`)
    expect(site.rows).toEqual([{ on: true, rule: 'first_night', hold: 120 }])
  })

  it("logs Mr Mensah's pre-arrival, Ada Okafor's confirmation and Ngozi Eze's failed SMS (stage-4-guest-messages.md)", async () => {
    const orgId = await orgIdOf()
    const templates = await t.db.execute<{ n: string }>(sql`
      select count(*)::text as n from guest_message_templates
      where organization_id = ${orgId} and "on"`)
    expect(Number(templates.rows[0]?.n)).toBeGreaterThanOrEqual(3)
    const log = await t.db.execute<{
      guest: string
      kind: string
      channel: string | null
      status: string
      reason: string | null
    }>(sql`
      select g.first_name || ' ' || g.last_name as guest, m.kind::text as kind,
        m.channel::text as channel, m.status::text as status, m.reason
      from guest_messages m join guests g on g.id = m.guest_id
      where m.organization_id = ${orgId} and m.status::text <> 'skipped'
        and m.kind::text not like 'transfer_%'
      order by guest, kind, channel`)
    expect(log.rows).toEqual([
      {
        guest: 'Ada Okafor',
        kind: 'confirmation',
        channel: 'email',
        status: 'delivered',
        reason: null,
      },
      {
        guest: 'Ada Okafor',
        kind: 'confirmation',
        channel: 'whatsapp',
        status: 'read',
        reason: null,
      },
      {
        guest: 'Daniel Mensah',
        kind: 'pre_arrival',
        channel: 'whatsapp',
        status: 'read',
        reason: null,
      },
      {
        guest: 'Halima Yusuf',
        kind: 'confirmation',
        channel: 'email',
        status: 'delivered',
        reason: null,
      },
      {
        guest: 'Halima Yusuf',
        kind: 'confirmation',
        channel: 'sms',
        status: 'delivered',
        reason: null,
      },
      {
        guest: 'Ngozi Eze',
        kind: 'confirmation',
        channel: 'sms',
        status: 'failed',
        reason: 'Number not reachable',
      },
      {
        guest: 'Ngozi Eze',
        kind: 'confirmation',
        channel: 'whatsapp',
        status: 'failed',
        reason: 'Not on WhatsApp · SMS sent instead',
      },
    ])
    const queued = await t.db.execute<{ n: string }>(sql`
      select count(*)::text as n from guest_messages
      where organization_id = ${orgId} and status::text = 'queued'`)
    expect(queued.rows[0]?.n).toBe('0')
  })
  it("has Mr Kwame Mensah at two hotels, the Ama Owusu pair, a blacklisted guest and Victoria Island's block (stage-4-guest-profiles.md)", async () => {
    const orgId = await orgIdOf()
    const kwame = await t.db.execute<{
      hotel: string
      status: string
      vip: boolean
      prefs: string[]
    }>(sql`
      select p.name as hotel, r.status::text as status, g.vip, g.preferences as prefs
      from reservations r join guests g on g.id = r.guest_id join properties p on p.id = r.property_id
      where r.organization_id = ${orgId} and g.first_name = 'Kwame' and g.last_name = 'Mensah'
      order by r.arrival`)
    expect(kwame.rows).toEqual([
      expect.objectContaining({ hotel: 'Kora Victoria Island', status: 'checked_out', vip: true }),
      expect.objectContaining({ hotel: 'Kora Ikeja GRA', status: 'confirmed' }),
    ])
    expect(kwame.rows[0]?.prefs).toEqual(['High floor', 'Extra pillows'])
    const amas = await t.db.execute<{ n: string }>(sql`
      select count(distinct id)::text as n from guests
      where organization_id = ${orgId} and first_name = 'Ama' and last_name = 'Owusu'
        and phone = '+233205551289' and archived_at is null`)
    expect(amas.rows[0]?.n).toBe('2')
    const blocked = await t.db.execute<{ name: string; on: boolean }>(sql`
      select name, block_blacklisted_guests as on from properties
      where organization_id = ${orgId} and name in ('Kora Victoria Island', 'Kora Ikeja GRA')
      order by name`)
    expect(blocked.rows).toEqual([
      { name: 'Kora Ikeja GRA', on: false },
      { name: 'Kora Victoria Island', on: true },
    ])
    const segun = await t.db.execute<{ reason: string; events: string }>(sql`
      select g.blacklist_reason as reason,
        (select count(*) from guest_blacklist_events e where e.guest_id = g.id)::text as events
      from guests g where g.organization_id = ${orgId} and g.blacklisted`)
    expect(segun.rows).toEqual([{ reason: expect.stringContaining('room 214'), events: '1' }])
  })
  it('puts Victoria Island on Demo channels with a sync log, Ikeja not connected (stage-4-channel-send.md)', async () => {
    const orgId = await orgIdOf()
    const connections = await t.db.execute<{ hotel: string; provider: string; mapped: string }>(sql`
      select p.name as hotel, c.provider::text as provider,
        (select count(*) from channel_mappings m where m.property_id = c.property_id and m.on)::text
          as mapped
      from channel_connections c join properties p on p.id = c.property_id
      where c.organization_id = ${orgId} and c.connected`)
    expect(connections.rows).toEqual([
      // 3 channels × 4 room types on BAR.
      { hotel: 'Kora Victoria Island', provider: 'demo', mapped: '12' },
    ])
    const pushes = await t.db.execute<{ kind: string; status: string; attempts: number }>(sql`
      select kind::text as kind, status::text as status, attempts from channel_pushes
      where organization_id = ${orgId} order by created_at`)
    expect(pushes.rows).toEqual([
      { kind: 'full_resync', status: 'sent', attempts: 1 },
      { kind: 'change', status: 'sent', attempts: 1 },
      { kind: 'change', status: 'sent', attempts: 2 },
      { kind: 'change', status: 'sent', attempts: 1 },
    ])
  })
  it("opens the three companies' ledgers at go-live, locks the month before and leaves Kunle's accrual for Adaeze (stage-5-chart-of-accounts.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'finance', to: 'on', reason: 'Seed test' })
    const cookie = await signInAs(`kunle@${options.emailDomain}`)
    const overview = await t.rpc<{
      companies: {
        id: string
        name: string
        unmapped: number
        waiting: number
        suspense: { balance: string; items: number }
      }[]
    }>(cookie, 'ledger/overview', {})
    expect(overview.status).toBe(200)
    // Stage 5 brick 2: Laundry is left unmapped at Kora Hospitality Ltd, so its charges wait in
    // Suspense.
    expect(overview.data.companies.map((c) => [c.name, c.unmapped, c.waiting])).toEqual([
      ['Kora Hospitality Ltd', 1, 1],
      ['Kora Hotels Abuja Ltd', 0, 0],
      ['Kora PH Ltd', 0, 0],
    ])
    const hospitality = overview.data.companies[0]
    expect(Number(hospitality?.suspense.balance)).toBeGreaterThan(0)
    expect(hospitality?.suspense.items).toBe(1)
    // Last night's day close at each hotel with anything on its books is in its company's ledger.
    const posts = await t.db.execute<{ hotel: string; balanced: boolean }>(sql`
      select p.name as hotel, j.total_debit = j.total_credit as balanced
      from ledger_journals j join properties p on p.id = j.property_id
      where j.organization_id = ${orgId} and j.source = 'night_audit' and j.status = 'posted'
      order by p.name`)
    expect(posts.rows.map((r) => r.hotel)).toContain('Kora Victoria Island')
    expect(posts.rows.every((r) => r.balanced)).toBe(true)
    const openings = await t.db.execute<{
      company: string
      date: string
      debit: string
      credit: string
      city: string
    }>(sql`
      select e.name as company, j.date::text as date, j.total_debit::text as debit,
        j.total_credit::text as credit,
        coalesce((select sum(l.debit - l.credit) from ledger_journal_lines l
          join ledger_accounts a on a.id = l.account_id
          where l.journal_id = j.id and a.role = 'city_ledger_control'), 0)::text as city
      from ledger_journals j join entities e on e.id = j.entity_id
      where j.organization_id = ${orgId} and j.source = 'opening' and j.status = 'posted'
      order by e.name`)
    const asOf = addDays(calendarDateIn('Africa/Lagos'), -(LIVE_DAYS_AGO + 1))
    const sum = (rows: readonly (readonly [string, string, string])[], side: 1 | 2) =>
      toAmount(rows.reduce((total, r) => total.plus(r[side] || '0'), dec('0')))
    expect(openings.rows).toEqual([
      {
        company: 'Kora Hospitality Ltd',
        date: asOf,
        debit: sum(OPENINGS.hospitality, 1),
        credit: sum(OPENINGS.hospitality, 2),
        city: '5880000.00',
      },
      {
        company: 'Kora Hotels Abuja Ltd',
        date: asOf,
        debit: sum(OPENINGS.abuja, 1),
        credit: sum(OPENINGS.abuja, 2),
        city: '0',
      },
      {
        company: 'Kora PH Ltd',
        date: asOf,
        debit: sum(OPENINGS.ph, 1),
        credit: sum(OPENINGS.ph, 2),
        city: '13450000.00',
      },
    ])
    for (const row of openings.rows) expect(row.debit).toBe(row.credit)
    // The control agrees with the city ledger opening balances of each company.
    const cityOpenings = await t.db.execute<{ company: string; total: string }>(sql`
      select e.name as company, sum(i.amount)::text as total
      from city_ledger_invoices i join entities e on e.id = i.entity_id
      where i.organization_id = ${orgId} and i.kind = 'opening' group by e.name order by e.name`)
    expect(cityOpenings.rows).toEqual([
      { company: 'Kora Hospitality Ltd', total: '5880000.00' },
      { company: 'Kora PH Ltd', total: '13450000.00' },
    ])
    const locked = await t.db.execute<{ month: string; by: string }>(sql`
      select distinct month, locked_by_name as by from ledger_periods
      where organization_id = ${orgId} and status = 'locked'`)
    const [y, m] = asOf.split('-').map(Number)
    const before = m === 1 ? `${(y ?? 0) - 1}-12` : `${y}-${String((m ?? 1) - 1).padStart(2, '0')}`
    expect(locked.rows).toEqual([{ month: before, by: 'Kunle Ade' }])
    const waiting = await t.db.execute<{ memo: string; debit: string; approver: string }>(sql`
      select j.memo, j.total_debit::text as debit, u.name as approver
      from ledger_journals j join approvals a on a.id = j.approval_id
      join members m on m.id = a.approver_member_id join users u on u.id = m.user_id
      where j.organization_id = ${orgId} and j.status = 'pending_approval'`)
    expect(waiting.rows).toEqual([
      {
        memo: securityMemo(calendarDateIn('Africa/Lagos')),
        debit: '3250000.00',
        approver: 'Adaeze Okafor',
      },
    ])
  })
  it("short-pays Halden by WHT, leaves Tunde's credit note for Kunle and bills Skyline through its account (stage-5-allocation-credit-notes.md)", async () => {
    const orgId = await orgIdOf()
    const wht = await t.db.execute<{
      legacy: string
      amount: string
      certificate: string | null
    }>(sql`
      select i.legacy_number as legacy, w.amount::text as amount, w.certificate_number as certificate
      from city_ledger_wht w join city_ledger_invoices i on i.id = w.invoice_id
      where w.organization_id = ${orgId} and w.released_at is null`)
    expect(wht.rows).toEqual([{ legacy: 'PH/2611/0251', amount: '75000.00', certificate: null }])
    // Every active receipt is allocated in full: Acme's ₦2,000,000.00 to its oldest opening balance.
    const receipts = await t.db.execute<{ amount: string; allocated: string }>(sql`
      select r.amount::text as amount,
        coalesce((select sum(a.amount) from city_ledger_allocations a
          where a.receipt_id = r.id and a.released_at is null), 0)::text as allocated
      from city_ledger_receipts r
      where r.organization_id = ${orgId} and r.reversed_at is null order by r.amount`)
    expect(receipts.rows).toEqual([
      { amount: '1425000.00', allocated: '1425000.00' },
      { amount: '2000000.00', allocated: '2000000.00' },
    ])
    const notes = await t.db.execute<{
      status: string
      amount: string
      number: string | null
      drafted: string
      kind: string
    }>(sql`
      select c.status, c.amount::text as amount, c.number_text as number, c.drafted_by_name as drafted,
        q.kind
      from credit_notes c join approvals q on q.id = c.approval_id
      where c.organization_id = ${orgId}`)
    expect(notes.rows).toEqual([
      {
        status: 'pending',
        amount: '73500.00',
        number: null,
        drafted: 'Tunde Bello',
        kind: 'credit_note',
      },
    ])
    const skyline = await t.db.execute<{ account: string | null }>(sql`
      select a.name as account from travel_agents t
      left join corporate_accounts a on a.id = t.bills_to_account_id
      where t.organization_id = ${orgId} and t.name = 'Skyline Travel & Tours'`)
    expect(skyline.rows).toEqual([{ account: 'Skyline Travel & Tours Ltd' }])
  })

  it("turns Kora Hospitality Ltd's reminders on and logs Acme's statement and a bounced reminder (stage-5-statements-reminders.md)", async () => {
    const orgId = await orgIdOf()
    const switches = await t.db.execute<{ name: string; on: boolean }>(sql`
      select name, reminders_on as on from entities where organization_id = ${orgId} order by name`)
    expect(switches.rows.find((r) => r.name === 'Kora Hospitality Ltd')?.on).toBe(true)
    expect(switches.rows.filter((r) => r.on)).toHaveLength(1)
    const log = await t.db.execute<{ kind: string; status: string; reason: string | null }>(sql`
      select m.kind, m.status, m.reason from city_ledger_messages m
      join corporate_accounts a on a.id = m.account_id
      where m.organization_id = ${orgId} and a.name = 'Acme Energy Ltd' order by m.kind -- enum order`)
    expect(log.rows).toEqual([
      { kind: 'statement', status: 'delivered', reason: null },
      { kind: 'past_7', status: 'failed', reason: ACME_BOUNCE },
    ])
  })

  it("files November's VAT before go-live, paid and matched, and keeps December's VAT to its tax lines (stage-5-tax-returns.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'finance', to: 'on', reason: 'Seed test' })
    const cookie = await signInAs(`kunle@${options.emailDomain}`)
    const december = await t.rpc<TaxMonthView>(cookie, 'tax/month', {})
    expect(december.status).toBe(200)
    expect(december.data.company.name).toBe('Kora Hospitality Ltd')
    const vat = december.data.returns.find((r) => r.key === 'vat:NRS')
    expect(vat?.status).toBe('open')
    // Output VAT lines less input VAT: the ledger agrees with the tax lines stored at posting.
    const live = vat?.live
    expect(Number(live?.output)).toBeGreaterThan(0)
    expect(live?.check).toEqual({ output: live?.output, input: live?.input, net: live?.net })
    expect(live?.net).toBe(toAmount(dec(live?.output ?? '0').minus(live?.input ?? '0')))
    expect(december.data.returns.find((r) => r.key === 'consumption_tax:LA')?.status).toBe('open')
    // The month before the ledger opens (relative to the demo's business date).
    const filedMonth = await t.db.execute<{ month: string }>(sql`
      select month from tax_returns where organization_id = ${orgId} and unfiled_at is null`)
    expect(filedMonth.rows).toHaveLength(1)
    const november = await t.rpc<TaxMonthView>(cookie, 'tax/month', {
      month: filedMonth.rows[0]?.month,
    })
    const paid = november.data.returns.find((r) => r.key === 'vat:NRS')
    expect(paid).toMatchObject({
      status: 'paid',
      paid: '3280000.00',
      filed: { byName: 'Kunle Ade', figures: { toPay: '3280000.00', preGoLive: true } },
    })
    expect(paid?.payments[0]).toMatchObject({ matched: true, receiptNumber: 'NRS-VAT-2026-118842' })
  })

  it('gives Victoria Island stores that agree with the ledger, tilapia at its reorder level and a bar count waiting for Tunde (stage-5-stores.md)', async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'finance', to: 'on', reason: 'Seed test' })
    await switchFeature(t.db, orgId, { feature: 'inventory', to: 'on', reason: 'Seed test' })
    const [vi] = (
      await t.db.execute<{ id: string }>(sql`
        select id from properties where organization_id = ${orgId} and name = 'Kora Victoria Island'`)
    ).rows
    const kunle = await signInAs(`kunle@${options.emailDomain}`)
    const overview = await t.rpc<StoresView>(kunle, 'stores/overview', { propertyId: vi?.id })
    expect(overview.status).toBe(200)
    expect(overview.data.stores.map((s) => s.name)).toEqual([
      'Bar store',
      'Fuel store',
      'Housekeeping store',
      'Kitchen store',
      'Main store',
    ])
    // The kitchen count moved stores and ledger alike: they still agree on every stock account.
    const ledger = overview.data.ledger ?? []
    expect(ledger.map((l) => l.accountNumber)).toEqual(['1310', '1320', '1330', '1340'])
    expect(ledger.every((l) => l.difference === '0.00')).toBe(true)
    // Opening drinks less TR-VI-0001's two crushed cans of malt (brick 11).
    expect(ledger.find((l) => l.accountNumber === '1320')?.stores).toBe('3099200.00')
    // Opening food stock, the kitchen count's ₦13,100.00 short, GRN-VI-0001's croaker (brick 10)
    // and RQ-VI-0001's 4 kg of tilapia issued to the kitchen (brick 11).
    expect(ledger.find((l) => l.accountNumber === '1310')?.stores).toBe('2477700.00')
    const musa = await signInAs(`musa@${options.emailDomain}`)
    const kitchenId = overview.data.stores.find((s) => s.name === 'Kitchen store')?.id
    const kitchen = await t.rpc<StoreDetail>(musa, 'stores/get', { storeId: kitchenId })
    // Musa sees tilapia first and flagged, but no quantity (the count is blind); Kunle sees it.
    const tilapia = kitchen.data.lines.find((l) => l.name === 'Tilapia (whole)')
    expect(tilapia).toMatchObject({ onHand: null, reorder: '12.000', below: true })
    expect(kitchen.data.lines[0]?.name).toBe('Tilapia (whole)')
    expect(kitchen.data.counts[0]).toMatchObject({ status: 'posted', total: null })
    const seen = await t.rpc<StoreDetail>(kunle, 'stores/get', { storeId: kitchenId })
    expect(seen.data.lines.find((l) => l.name === 'Tilapia (whole)')?.onHand).toBe('8.000')
    expect(seen.data.counts[0]).toMatchObject({ status: 'posted', total: '-13100.00' })
    const bar = overview.data.stores.find((s) => s.name === 'Bar store')
    expect(bar?.waiting).toBe(true)
    const waiting = await t.db.execute<{ approver: string; total: string }>(sql`
      select approver_name as approver, total::text from stock_counts
      where organization_id = ${orgId} and status = 'pending_approval'`)
    expect(waiting.rows).toEqual([{ approver: 'Tunde Bello', total: '-85600.00' }])
  })

  it('gives PO-VI-0001 to Bariga Fresh Fish, approved by Tunde, sent and part received (stage-5-purchase-orders.md)', async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'finance', to: 'on', reason: 'Seed test' })
    await switchFeature(t.db, orgId, { feature: 'inventory', to: 'on', reason: 'Seed test' })
    const [vi] = (
      await t.db.execute<{ id: string }>(sql`
        select id from properties where organization_id = ${orgId} and name = 'Kora Victoria Island'`)
    ).rows
    const musa = await signInAs(`musa@${options.emailDomain}`)
    const list = await t.rpc<PurchaseOrderList>(musa, 'purchaseOrders/list', { propertyId: vi?.id })
    expect(list.data.items).toHaveLength(1)
    const order = await t.rpc<PurchaseOrderDetail>(musa, 'purchaseOrders/get', {
      orderId: list.data.items[0]?.id,
    })
    expect(order.data).toMatchObject({
      number: 'PO-VI-0001',
      status: 'partially_received',
      total: '260000.00',
      raisedByName: 'Musa Danladi',
      approvedByName: 'Tunde Bello',
      sent: { method: 'print', byName: 'Tunde Bello' },
      can: { receive: true },
    })
    expect(order.data.lines.map((l) => [l.name, l.received, l.toCome])).toEqual([
      ['Tilapia (whole)', '0.000', '3.000'],
      ['Croaker (whole)', '2.000', '0.000'],
    ])
    expect(order.data.receipts).toHaveLength(1)
    expect(order.data.receipts[0]).toMatchObject({
      number: 'GRN-VI-0001',
      value: '110000.00',
      receivedByName: 'Musa Danladi',
      bill: null,
    })
    const journal = await t.db.execute<{ number: string; debit: string; credit: string }>(sql`
      select a.number, l.debit::text, l.credit::text from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id
      join ledger_accounts a on a.id = l.account_id
      where j.organization_id = ${orgId} and j.source = 'goods_receipt' order by l.line_no`)
    expect(journal.rows).toEqual([
      { number: '1310', debit: '110000.00', credit: '0.00' },
      { number: '2030', debit: '0.00', credit: '110000.00' },
    ])
  })

  it('gives RQ-VI-0001 raised, approved and issued by three people, and TR-VI-0001 received short at Ikeja (stage-5-requisitions.md)', async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'finance', to: 'on', reason: 'Seed test' })
    await switchFeature(t.db, orgId, { feature: 'inventory', to: 'on', reason: 'Seed test' })
    const hotels = await t.db.execute<{ id: string; name: string }>(sql`
      select id, name from properties where organization_id = ${orgId}`)
    const hotelId = (name: string) => hotels.rows.find((h) => h.name === name)?.id
    const kunle = await signInAs(`kunle@${options.emailDomain}`)
    const list = await t.rpc<RequisitionList>(kunle, 'requisitions/list', {
      propertyId: hotelId('Kora Victoria Island'),
    })
    // RQ-VI-0002 and RQ-VI-0003 stay open for the storekeeper's Home (stage-5-role-homes-polish.md).
    expect(list.data.items.map((r) => [r.number, r.status]).sort()).toEqual([
      ['RQ-VI-0001', 'issued'],
      ['RQ-VI-0002', 'approved'],
      ['RQ-VI-0003', 'submitted'],
    ])
    const rq = await t.rpc<RequisitionDetail>(kunle, 'requisitions/get', {
      requisitionId: list.data.items.find((r) => r.number === 'RQ-VI-0001')?.id,
    })
    expect(rq.data).toMatchObject({
      number: 'RQ-VI-0001',
      status: 'issued',
      department: 'kitchen',
      storeName: 'Kitchen store',
      raisedByName: 'Tunde Bello',
      approvedByName: 'Femi Adeyemi',
    })
    expect(rq.data.issues[0]).toMatchObject({ issuedByName: 'Musa Danladi', value: '19200.00' })
    const issued = await t.db.execute<{ number: string; debit: string; credit: string }>(sql`
      select a.number, l.debit::text, l.credit::text from ledger_journal_lines l
      join ledger_journals j on j.id = l.journal_id
      join ledger_accounts a on a.id = l.account_id
      where j.organization_id = ${orgId} and j.source = 'stock_issue' order by l.line_no`)
    expect(issued.rows).toEqual([
      { number: '5110', debit: '19200.00', credit: '0.00' },
      { number: '1310', debit: '0.00', credit: '19200.00' },
    ])
    const transfers = await t.rpc<TransferList>(kunle, 'transfers/list', {
      propertyId: hotelId('Kora Ikeja GRA'),
    })
    expect(transfers.data.items).toHaveLength(1)
    const tr = await t.rpc<TransferDetail>(kunle, 'transfers/get', {
      transferId: transfers.data.items[0]?.id,
    })
    expect(tr.data).toMatchObject({
      number: 'TR-VI-0001',
      status: 'received',
      betweenHotels: true,
      to: { hotelName: 'Kora Ikeja GRA', storeName: 'Main store' },
      received: { byName: 'Adaeze Okafor', reason: 'Two cans crushed in the bus' },
      shortQuantity: '2.000',
      shortValue: '800.00',
    })
    const short = await t.db.execute<{ property: string; exception: string }>(sql`
      select p.name as property, a.after->>'exception' as exception from audit_events a
      join properties p on p.id = a.property_id
      where a.organization_id = ${orgId} and a.action = 'transfer.received'`)
    expect(short.rows).toEqual([{ property: 'Kora Ikeja GRA', exception: 'transfer_short' }])
  })

  it("has Chiamaka's annual leave and Tolu's unpaid day approved (stage-5-leave.md)", async () => {
    const rows = await t.db.execute<{ name: string; type: string; status: string; days: number }>(
      sql`select e.full_name as name, l.type, l.status, l.days from leave_requests l
        join employees e on e.id = l.employee_id
        where l.organization_id = ${await orgIdOf()} order by e.full_name`,
    )
    expect(rows.rows.map((r) => [r.name, r.type, r.status])).toEqual([
      ['Chiamaka Eze', 'annual', 'approved'],
      ['Tolu Bankole', 'unpaid', 'approved'],
    ])
  })

  it("marks the pay rules in force checked by Kunle and leaves this month's payroll to prepare (stage-5-payroll-run.md)", async () => {
    const orgId = await orgIdOf()
    await switchFeature(t.db, orgId, { feature: 'hr_payroll', to: 'on', reason: 'Seed test' })
    const cookie = await signInAs(`yetunde@${options.emailDomain}`)
    const list = await t.rpc<PayrollRunList>(cookie, 'payrollRuns/list', {})
    expect(list.status).toBe(200)
    expect(list.data.total).toBe(0)
    const next = list.data.next
    expect(next?.companyName).toBe('Kora Hospitality Ltd')
    expect(next?.words).toBe(`Prepare ${monthLabel(next?.month ?? '', false)}`)
    // D34: the demo's clock-ins cover only the last few days of a month rostered from its start,
    // so Prepare warns before sharing service charge (early in a month they may cover enough),
    // and goes on with a reason.
    const prepare = (attendanceReason?: string) =>
      t.rpc<PayrollRunDetail & { data?: { code?: string; basis?: string } }>(
        cookie,
        'payrollRuns/prepare',
        { entityId: next?.entityId, month: next?.month, idempotencyKey: newId(), attendanceReason },
      )
    const first = await prepare()
    if (first.status !== 200) {
      expect(first.status).toBe(409)
      expect(first.data.data).toMatchObject({ code: 'ATTENDANCE_SHORT', basis: 'roster' })
    }
    const run = first.status === 200 ? first : await prepare('Clock-ins only started at go-live')
    expect(run.status).toBe(200)
    // All 25, the 3 casuals included (brick 15); every rule in force checked, the service charge
    // share's too, so it can be approved. Victoria Island's pool is shared by attendance days.
    expect(run.data.totals.headcount).toBe(25)
    expect(run.data.toVerify).toEqual([])
    expect(run.data.serviceCharge.daysFrom).toBe('attendance')
    expect(run.data.serviceCharge.pools.map((p) => p.hotelName)).toContain('Kora Victoria Island')
    // Joy and Danjuma (no bank details) and Kelechi Ibe, a casual with no clock-ins: nothing to pay.
    // Mary Okon and Hauwa Sani, the casuals on the roster, are paid only for days they clocked in
    // this month, which depends on the weekday and hour the seed ran (Mary is off on Mondays and
    // Tuesdays, Hauwa on Wednesdays and Thursdays), so either may be held too.
    const clockedIn = await t.db.execute<{ name: string }>(sql`
      select distinct e.full_name as name from clock_events c
      join employees e on e.id = c.employee_id
      where c.organization_id = ${orgId} and c.kind = 'in'
        and to_char(c.at at time zone 'Africa/Lagos', 'YYYY-MM') = ${next?.month ?? ''}`)
    const worked = new Set(clockedIn.rows.map((r) => r.name))
    const idle = ['Mary Okon', 'Hauwa Sani'].filter((name) => !worked.has(name))
    expect(run.data.held.count).toBe(3 + idle.length)
    // Brick 16: Tolu's approved unpaid day yesterday comes off his pay, by name.
    const tolu = run.data.lines.find((l) => l.fullName === 'Tolu Bankole')
    expect(tolu?.unpaidLeave?.days).toBe(1)
    expect(tolu?.earnings.map((e) => e.name)).toContain('Unpaid leave · 1 day')
    const discarded = await t.rpc<PayrollRunDetail>(cookie, 'payrollRuns/discard', {
      runId: run.data.id,
      version: run.data.version,
      reason: 'Seed test: leave the month to prepare',
    })
    expect(discarded.data.status).toBe('discarded')
  })

  it('agrees every subledger with its control account, apart from the open business date (stage-5-finance-home.md, accounting check)', async () => {
    const orgId = await orgIdOf()
    // [company, control, ledger, subledger, recorded on the open business date]
    const rows = await t.db.execute<{
      company: string
      control: string
      ledger: string
      sub: string
      open: string
    }>(sql`
      with bal as (
        select a.entity_id, a.number, coalesce(sum(l.debit - l.credit), 0) v
        from ledger_accounts a
        join ledger_journal_lines l on l.account_id = a.id
        join ledger_journals j on j.id = l.journal_id and j.status = 'posted'
        where a.organization_id = ${orgId}
        group by 1, 2
      ),
      ent as (select id, name from entities where organization_id = ${orgId})
      select e.name as company, 'city ledger' as control,
        coalesce((select sum(v) from bal where entity_id = e.id and number = '1220'), 0)::text as ledger,
        (coalesce((select sum(amount) from city_ledger_invoices where entity_id = e.id and status = 'issued'), 0)
          - coalesce((select sum(amount) from city_ledger_receipts where entity_id = e.id and reversed_at is null), 0)
          - coalesce((select sum(amount) from credit_notes where entity_id = e.id and status = 'approved'), 0)
          - coalesce((select sum(amount) from city_ledger_wht where entity_id = e.id and released_at is null), 0))::text as sub,
        (coalesce((select sum(i.amount) from city_ledger_invoices i join properties p on p.id = i.property_id
            where i.entity_id = e.id and i.status = 'issued' and i.business_date >= p.business_date), 0)
          + coalesce((select sum(-r.amount) from city_ledger_receipts r join properties p on p.id = r.property_id
            where r.entity_id = e.id and r.reversed_at is null and r.business_date >= p.business_date), 0)
          + coalesce((select sum(-w.amount) from city_ledger_wht w join properties p on p.id = w.property_id
            where w.entity_id = e.id and w.released_at is null and w.business_date >= p.business_date), 0))::text as open
      from ent e
      union all
      select e.name, 'payables',
        coalesce((select -sum(v) from bal where entity_id = e.id and number = '2010'), 0)::text,
        coalesce((select sum(b.total - coalesce((select sum(case when bp.reverses_id is null then bp.gross else -bp.gross end)
          from bill_payments bp where bp.bill_id = b.id), 0)) from bills b
          where b.entity_id = e.id and b.status in ('approved', 'part_paid', 'paid')), 0)::text, '0'
      from ent e
      union all
      select e.name, 'stock',
        coalesce((select sum(v) from bal where entity_id = e.id and number in ('1310', '1320')), 0)::text,
        coalesce((select sum(round(coalesce((select sum(m.quantity) from stock_movements m
          where m.store_item_id = si.id), 0) * si.average_cost, 2)) from store_items si
          join properties p on p.id = si.property_id where p.entity_id = e.id), 0)::text, '0'
      from ent e
      union all
      select e.name, 'unbilled receipts',
        coalesce((select -sum(v) from bal where entity_id = e.id and number = '2030'), 0)::text,
        coalesce((select sum(g.value) from goods_receipts g where g.entity_id = e.id
          and not exists (select 1 from bills b where b.goods_receipt_id = g.id
            and b.status in ('approved', 'part_paid', 'paid'))), 0)::text, '0'
      from ent e
      order by 1, 2`)
    expect(rows.rows).toHaveLength(12)
    for (const row of rows.rows) {
      expect(
        dec(row.sub).minus(row.ledger).minus(row.open).toFixed(2),
        `${row.company} ${row.control}`,
      ).toBe('0.00')
    }
    // Something on every control, so the check isn't trivially true.
    expect(rows.rows.filter((r) => r.control === 'payables').map((r) => r.sub)).toEqual([
      '7630000.00',
      '3900000.00',
      '4600000.00',
    ])
    expect(
      rows.rows.filter((r) => r.control === 'stock').every((r) => dec(r.sub).greaterThan(0)),
    ).toBe(true)
    // Mr Okonkwo's check-out on D−6 was closed and posted with KHL-000118.
    const D6 = addDays(calendarDateIn('Africa/Lagos'), -6)
    const closes = await t.db.execute<{ posted: number }>(sql`
      select count(*)::int as posted from ledger_journals j join properties p on p.id = j.property_id
      where j.organization_id = ${orgId} and j.source = 'night_audit' and j.date = ${D6}::date
        and p.name = 'Kora Victoria Island'`)
    expect(closes.rows[0]?.posted).toBe(1)
  })
  it("names a hotel on every opening invoice, so each hotel's Owed to us adds up to All hotels", async () => {
    const orgId = await orgIdOf()
    const openings = await t.db.execute<{ legacy: string; hotel: string | null }>(sql`
      select i.legacy_number as legacy, p.name as hotel from city_ledger_invoices i
      left join properties p on p.id = i.property_id
      where i.organization_id = ${orgId} and i.kind = 'opening' order by 1`)
    expect(openings.rows).toEqual([
      { legacy: 'PH/2608/0117', hotel: 'Kora Port Harcourt' },
      { legacy: 'PH/2609/0164', hotel: 'Kora Port Harcourt' },
      { legacy: 'PH/2610/0208', hotel: 'Kora Port Harcourt' },
      { legacy: 'PH/2611/0251', hotel: 'Kora Port Harcourt' },
      { legacy: 'VI/2610/0214', hotel: 'Kora Victoria Island' },
      { legacy: 'VI/2611/0362', hotel: 'Kora Victoria Island' },
    ])
    const cookie = await signInAs(`adaeze@${options.emailDomain}`)
    const hotels = await t.rpc<{ items: Property[] }>(cookie, 'properties/list', {})
    const owed = async (propertyId: string | null) =>
      (
        await t.rpc<{ owedToUs: { total: string } | null }>(cookie, 'finance/overview', {
          propertyId,
        })
      ).data.owedToUs?.total ?? '0.00'
    const each = await Promise.all(hotels.data.items.map((h) => owed(h.id)))
    const all = await owed(null)
    expect(dec(all).greaterThan(0)).toBe(true)
    expect(toAmount(each.reduce((sum, v) => sum.plus(v), dec('0')))).toBe(all)
  })

  it('closes every night since go-live at every hotel, with occupancy, rates and channels Analytics can show (stage-6-analytics.md)', {
    timeout: 120_000,
  }, async () => {
    // A group of its own, seeded with the history as `pnpm db:seed` does.
    const domain = `kora-${run}-analytics.example`
    const seeded = await seedDemo(t.db, {
      ...options,
      slug: `kora-demo-${run}-analytics`,
      emailDomain: domain,
      analyticsHistory: true,
    })
    const orgId = seeded.organizationId
    await switchFeature(t.db, orgId, { feature: 'analytics', to: 'on', reason: 'Seed test' })
    const D = calendarDateIn('Africa/Lagos')
    const closes = await t.db.execute<{ n: number; v2: number }>(sql`
      select count(*)::int as n,
        count(*) filter (where c.figures->>'schemaVersion' = '2')::int as v2
      from day_closes c where c.organization_id = ${orgId}
        and c.business_date >= ${addDays(D, -LIVE_DAYS_AGO)}::date`)
    expect(closes.rows[0]).toEqual({ n: 4 * LIVE_DAYS_AGO, v2: 4 * LIVE_DAYS_AGO })
    const cookie = await signInAs(`adaeze@${domain}`)
    const all = await t.rpc<AnalyticsOverview>(cookie, 'analytics/overview', {
      propertyId: null,
      period: 'last_30_days',
      compare: 'previous_period',
    })
    expect(all.status).toBe(200)
    const occupancy = Number(all.data.kpis.occupancy.value)
    expect(occupancy).toBeGreaterThan(55)
    expect(occupancy).toBeLessThan(85)
    const hotels = all.data.hotels ?? []
    expect(hotels).toHaveLength(4)
    const adr = (name: string) => Number(hotels.find((h) => h.name === name)?.adr.value)
    const rates = hotels.map((h) => Number(h.adr.value))
    expect(adr('Kora Victoria Island')).toBe(Math.max(...rates))
    expect(adr('Kora Port Harcourt')).toBe(Math.min(...rates))
    expect(all.data.channels.map((c) => c.label)).toEqual(
      expect.arrayContaining(['Booking.com', 'Expedia', 'Walk-in', 'WhatsApp', 'Phone']),
    )
    // The last 30 days reach before go-live: food and drink together, laundry within Other.
    const departments = all.data.departments.map((d) => d.key)
    expect(departments).toEqual(expect.arrayContaining(['rooms', 'food', 'other_operated']))
    expect(all.data.channelsNote).toBe("Channels from each hotel's go-live.")
    // Past figures (stage-6-past-figures.md): every date from 1 January last year (13 months at
    // least) to the day before go-live, at each hotel, so Year to date reads against last year.
    const past = await t.db.execute<{ n: number; first: string; last: string; hotels: number }>(sql`
      select count(*)::int as n, min(business_date)::text as first, max(business_date)::text as last,
        count(distinct property_id)::int as hotels
      from past_figures where organization_id = ${orgId}`)
    const live = addDays(D, -LIVE_DAYS_AGO)
    expect(past.rows[0]).toMatchObject({ hotels: 4, last: addDays(live, -1) })
    expect((past.rows[0]?.first ?? '') <= `${Number(live.slice(0, 4)) - 1}-01-01`).toBe(true)
    const ytd = await t.rpc<AnalyticsOverview>(cookie, 'analytics/overview', {
      propertyId: null,
      period: 'year_to_date',
      compare: 'last_year',
    })
    expect(ytd.data.comparison?.hasFigures).toBe(true)
    expect(dec(ytd.data.kpis.revenue.compared ?? '0').greaterThan(0)).toBe(true)
    // December is the strong month: last December's occupancy above last year's as a whole.
    const december = ytd.data.trend.points
      .filter((p) => p.comparedDate?.slice(5, 7) === '12' && p.comparedOccupancy !== null)
      .map((p) => Number(p.comparedOccupancy))
    expect(december.length).toBeGreaterThan(0)
    const mean = december.reduce((a, b) => a + b, 0) / december.length
    expect(mean).toBeGreaterThan(Number(ytd.data.kpis.occupancy.compared))
    const books = await t.rpc<AnalyticsOnTheBooks>(cookie, 'analytics/onTheBooks', {
      propertyId: null,
    })
    const next30 = books.data.windows.find((w) => w.nights === 30)
    expect(next30?.booked).toBeGreaterThan(500)
    expect(books.data.nightly).toHaveLength(90)
  })
})
