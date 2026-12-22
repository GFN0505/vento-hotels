// Analytics (docs/specs/stage-6-analytics.md): the KPI maths over hand-built days, then against the
// test database: Kora Victoria Island with guests in house (by phone and WhatsApp) and a booking to
// come, Ikeja GRA quiet, both closed by night audit. The figures agree with the Manager's flash and
// the Revenue report, All hotels is the sum of its hotels, the close keeps channels and on the books,
// the backfill rebuilds a version 1 close the same, and access follows the member's hotels.
import {
  type AnalyticsOnTheBooks,
  type AnalyticsOverview,
  addDays,
  type DayCloseFigures,
  type DayCloseFiguresV2,
  dec,
  type HomeGroup,
  type NightAuditRun,
  newId,
  type ReportView,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type KoraCityLedger, koraCityLedger } from '../city-ledger/testing.ts'
import { taxes } from '../db/schema/finance.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { loadHotel } from '../finance/context.ts'
import { inHouse } from '../folios/testing.ts'
import { buildFigures } from '../night-audit/day-close.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { backfillFiguresV2, toVersion2 } from './backfill.ts'
import { type Day, kpisOf, sumDays } from './days.ts'

const day = (over: Partial<Day>): Day => ({
  propertyId: 'a',
  date: '2026-12-01',
  available: 0,
  occupied: 0,
  roomRevenue: '0.00',
  departments: {},
  corrections: '0.00',
  revenue: '0.00',
  channels: [],
  ...over,
})

describe('KPI maths', () => {
  it('sums every day first and divides once, never averaging daily ratios', () => {
    const sum = sumDays([
      day({ available: 10, occupied: 9, roomRevenue: '900000.00', revenue: '1000000.00' }),
      day({ available: 100, occupied: 10, roomRevenue: '1000000.00', revenue: '1000000.00' }),
    ])
    const k = kpisOf(sum)
    // (9 + 10) / (10 + 100), not the mean of 90% and 10%.
    expect(k.occupancy).toBe('17.3')
    expect(k.adr).toBe('100000.00')
    expect(k.revpar).toBe('17272.73')
    expect(k.trevpar).toBe('18181.82')
    expect(k.revenue).toBe('2000000.00')
  })

  it('rounds once, half up, at the end', () => {
    const k = kpisOf(
      sumDays([
        day({ available: 3, occupied: 3, roomRevenue: '100.00' }),
        day({ available: 3, occupied: 3, roomRevenue: '100.01' }),
      ]),
    )
    expect(k.adr).toBe('33.34')
  })

  it('shows nothing to divide by as null, and a day without channels as not recorded', () => {
    const sum = sumDays([day({ occupied: 2, roomRevenue: '50.00', channels: null })])
    expect(kpisOf(sum)).toMatchObject({ occupancy: null, revpar: null, trevpar: null })
    expect(sum.channels.get('unknown|')).toMatchObject({ nights: 2 })
  })
})

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('analytics', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  let viewer: Person
  let desk: Person
  const D = DAY
  const overview = (who: Person, input: Record<string, unknown>) =>
    rpc<AnalyticsOverview & { data?: { code?: string } }>(t, who.cookie, 'analytics/overview', {
      period: 'this_month',
      compare: 'previous_period',
      ...input,
    })
  const books = (who: Person, propertyId: string | null) =>
    rpc<AnalyticsOnTheBooks>(t, who.cookie, 'analytics/onTheBooks', { propertyId })
  const closeOf = async (propertyId: string) => {
    const [close] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, propertyId))
    return close
  }
  const audit = async (who: Person, propertyId: string) => {
    const run = await rpc<NightAuditRun>(t, who.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId,
      businessDate: D,
    })
    if (run.data.status !== 'completed')
      throw new Error(`audit failed: ${JSON.stringify(run.data)}`)
  }

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await inHouse(t, k, D, 0, 2)
    await inHouse(t, k, D, 1, 3)
    const chat = await bookStay(
      t,
      k.frontDesk.cookie,
      k.vi.id,
      {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bar.id,
        arrival: D,
        departure: addDays(D, 2),
      },
      { source: 'whatsapp' },
    )
    const room = k.dlk[2]
    if (!room) throw new Error('no room')
    const checked = await checkIn(t, k.gm.cookie, chat.stay, room.id, { businessDate: D })
    if (checked.status !== 200) throw new Error(`check-in failed: ${checked.data.message}`)
    // To come: three nights from D + 3.
    await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: addDays(D, 3),
      departure: addDays(D, 6),
    })
    await audit(k.gm, k.vi.id)
    await audit(k.owner, k.ikeja.id)
    viewer = await person(t, k.orgId, 'Bisi Viewer', 'viewer')
    desk = k.frontDesk
    await switchFeature(t.db, k.orgId, { feature: 'analytics', to: 'on', reason: 'Test' })
  }, 240_000)

  it('keeps room revenue, channels and on the books in the close (figures version 2)', async () => {
    const f = (await closeOf(k.vi.id))?.figures as DayCloseFiguresV2
    expect(f.schemaVersion).toBe(2)
    expect(f.rooms.occupied).toBe(3)
    const nights = f.channels.reduce((n, c) => n + c.nights, 0)
    const revenue = f.channels.reduce((sum, c) => sum.plus(c.roomRevenue), dec('0'))
    expect(nights).toBe(f.rooms.occupied)
    expect(revenue.toFixed(2)).toBe(f.rooms.roomRevenue)
    expect(f.channels.map((c) => [c.source, c.nights])).toEqual([
      ['phone', 2],
      ['whatsapp', 1],
    ])
    expect(dec(f.rooms.adr).toFixed(2)).toBe(
      dec(f.rooms.roomRevenue).div(f.rooms.occupied).toDecimalPlaces(2).toFixed(2),
    )
    // After D: the in-house guests' nights left (1, 2 and 1) and the three nights to come.
    expect(f.onTheBooks?.next30.nights).toBe(1 + 2 + 1 + 3)
    expect(f.onTheBooks?.next30.available).toBe(30 * f.rooms.active)
  })

  it("equals the Manager's flash and the Revenue report for the same hotel and dates", async () => {
    const f = (await closeOf(k.vi.id))?.figures as DayCloseFigures
    const mine = await overview(k.gm, { propertyId: k.vi.id })
    expect(mine.status).toBe(200)
    expect(mine.data.period).toMatchObject({ from: '2026-11-01', to: D })
    const flash = await rpc<ReportView>(t, k.gm.cookie, 'reports/get', {
      propertyId: k.vi.id,
      report: 'flash',
      date: D,
    })
    const figure = (label: string) => flash.data.figures.find((x) => x.label === label)
    expect(mine.data.kpis.occupancy.value).toBe(figure('Occupancy')?.value)
    expect(mine.data.kpis.adr.value).toBe(figure('ADR')?.value)
    expect(mine.data.kpis.revpar.value).toBe(figure('RevPAR')?.value)
    expect(mine.data.kpis.revenue.value).toBe(f.revenueNet)
    const report = await rpc<ReportView>(t, k.finance.cookie, 'reports/get', {
      propertyId: k.vi.id,
      report: 'revenue',
      from: '2026-11-01',
      to: D,
    })
    expect(mine.data.kpis.revenue.value).toBe(report.data.tables[0]?.total?.net)
    // Departments and channels add up.
    const departments = mine.data.departments.reduce((sum, d) => sum.plus(d.amount), dec('0'))
    expect(departments.toFixed(2)).toBe(mine.data.kpis.revenue.value)
    const channels = mine.data.channels.reduce((sum, c) => sum.plus(c.roomRevenue), dec('0'))
    expect(channels.toFixed(2)).toBe(mine.data.rooms.roomRevenue)
    expect(mine.data.channels.map((c) => c.label)).toEqual(['Phone', 'WhatsApp'])
    // One hotel: no Hotels; nothing closed in October.
    expect(mine.data.hotels).toBeNull()
    expect(mine.data.kpis.revenue.compared).toBeNull()
    expect(mine.data.comparison).toMatchObject({ label: '1–25 Oct', hasFigures: false })
    expect(mine.data.trend.points).toHaveLength(25)
    expect(mine.data.trend.points.at(-1)?.occupancy).toBe(f.rooms.occupancyPercent)
    expect(mine.data.trend.points[0]?.occupancy).toBeNull()
  })

  it('adds All hotels up from its hotels, naming one not live yet', async () => {
    const all = await overview(k.owner, { propertyId: null })
    expect(all.status).toBe(200)
    const hotels = all.data.hotels ?? []
    expect(hotels.map((h) => h.name)).toEqual(['Kora Victoria Island', 'Kora Ikeja GRA'])
    const revenue = hotels.reduce((sum, h) => sum.plus(h.revenue.value ?? '0'), dec('0'))
    expect(revenue.toFixed(2)).toBe(all.data.kpis.revenue.value)
    const vi = (await closeOf(k.vi.id))?.figures as DayCloseFigures
    const ik = (await closeOf(k.ikeja.id))?.figures as DayCloseFigures
    expect(all.data.rooms.available).toBe(vi.rooms.available + ik.rooms.available)
    expect(all.data.kpis.occupancy.value).toBe(
      dec(String(vi.rooms.occupied + ik.rooms.occupied))
        .div(vi.rooms.available + ik.rooms.available)
        .times(100)
        .toFixed(1),
    )
    expect(all.data.notes).toContain("Kora Port Harcourt isn't live yet.")
    // Home's group month is the same sum.
    const home = await rpc<HomeGroup>(t, k.owner.cookie, 'home/group', {})
    expect(home.data.month?.revenue).toBe(all.data.kpis.revenue.value)
    expect(home.data.month?.occupancyPercent).toBe(all.data.kpis.occupancy.value)
    expect(home.data.month?.adr).toBe(all.data.kpis.adr.value)
  })

  it('compares year to date with last year only', async () => {
    const ytd = await overview(k.owner, { propertyId: null, period: 'year_to_date' })
    expect(ytd.data.compare).toBe('last_year')
    expect(ytd.data.period.from).toBe('2026-01-01')
    expect(ytd.data.comparison).toMatchObject({ from: '2025-01-01', to: '2025-11-25' })
    expect(ytd.data.trend.unit).toBe('week')
  })

  it('reads on the books from tonight, confirmed and in house only', async () => {
    const vi = await books(k.gm, k.vi.id)
    expect(vi.status).toBe(200)
    expect(vi.data.from).toBe(addDays(D, 1))
    const next30 = vi.data.windows.find((w) => w.nights === 30)
    expect(next30?.booked).toBe(7)
    expect(next30?.lastYear).toBeNull()
    expect(vi.data.keptFrom).toBe(addDays(D, 1))
    expect(vi.data.nightly).toHaveLength(90)
    expect(vi.data.nightly.find((n) => n.date === addDays(D, 3))?.booked).toBe(1)
    const f = (await closeOf(k.vi.id))?.figures as DayCloseFiguresV2
    expect(next30?.roomRevenue).toBe(f.onTheBooks?.next30.roomRevenue)
  })

  it('keeps each member to their hotels', async () => {
    // The GM of Victoria Island: All hotels is Victoria Island alone; Ikeja is not found.
    const gmAll = await overview(k.gm, { propertyId: null })
    expect(gmAll.data.hotels?.map((h) => h.name)).toEqual(['Kora Victoria Island'])
    expect((await overview(k.gm, { propertyId: k.ikeja.id })).status).toBe(404)
    // A viewer reads it; the front desk can't.
    expect((await overview(viewer, { propertyId: null })).status).toBe(200)
    const refused = await overview(desk, { propertyId: k.vi.id })
    expect(refused.status).toBe(403)
    expect((await books(desk, k.vi.id)).status).toBe(403)
    // A viewer limited to Ikeja sees Ikeja's figures only.
    const narrow = await person(t, k.orgId, 'Ike Viewer', 'viewer')
    await limitTo(t, k.owner, narrow, [k.ikeja.id])
    const theirs = await overview(narrow, { propertyId: null })
    expect(theirs.data.hotels?.map((h) => h.name)).toEqual(['Kora Ikeja GRA'])
  })

  it("doesn't find another group's hotel", async () => {
    expect((await overview(k.owner, { propertyId: k.otherHotel.id })).status).toBe(404)
    expect((await books(k.owner, k.otherHotel.id)).status).toBe(404)
  })

  it('adds hotels on different business dates up by date, each window from its own tonight', async () => {
    // Ikeja books a night five days on, then is put one night behind Victoria Island.
    await bookStay(t, k.owner.cookie, k.ikeja.id, {
      roomTypeId: k.ikType.id,
      ratePlanId: k.ikBar.id,
      arrival: addDays(D, 5),
      departure: addDays(D, 6),
    })
    await t.db.update(properties).set({ businessDate: D }).where(eq(properties.id, k.ikeja.id))
    try {
      const [all, vi, ik] = await Promise.all([
        books(k.owner, null),
        books(k.owner, k.vi.id),
        books(k.owner, k.ikeja.id),
      ])
      expect(ik.data.from).toBe(D)
      expect(all.data.from).toBe(addDays(D, 1))
      const on = (list: AnalyticsOnTheBooks, date: string) =>
        list.nightly.find((n) => n.date === date) ?? { booked: 0, available: 0 }
      for (const night of all.data.nightly) {
        expect(night.booked, night.date).toBe(
          on(vi.data, night.date).booked + on(ik.data, night.date).booked,
        )
      }
      // Ikeja's own night on D + 5 lands on that date's bar, not on an offset one.
      expect(on(all.data, addDays(D, 5)).booked).toBe(on(vi.data, addDays(D, 5)).booked + 1)
      for (const nights of [30, 90]) {
        const window = (list: AnalyticsOnTheBooks) => list.windows.find((w) => w.nights === nights)
        expect(window(all.data)?.booked).toBe(
          (window(vi.data)?.booked ?? 0) + (window(ik.data)?.booked ?? 0),
        )
        expect(window(all.data)?.available).toBe(
          (window(vi.data)?.available ?? 0) + (window(ik.data)?.available ?? 0),
        )
      }
    } finally {
      await t.db
        .update(properties)
        .set({ businessDate: addDays(D, 1) })
        .where(eq(properties.id, k.ikeja.id))
    }
  })

  it("closes the day when on the books can't be priced (taxes not set up), keeping it null", async () => {
    const access = { organizationId: k.orgId }
    const user = { id: k.owner.userId, name: 'Adaeze Okafor' }
    const owner = await loadAccess(t.db, k.orgId, user)
    if (!owner) throw new Error('no owner access')
    const hotel = await loadHotel(t.db, owner, k.vi.id)
    const rollback = new Error('rollback')
    await expect(
      t.db.transaction(async (tx) => {
        // Victoria Island's service charge moved away: its taxes are no longer set up.
        await tx
          .update(taxes)
          .set({ propertyId: k.ph.id })
          .where(and(eq(taxes.propertyId, k.vi.id), eq(taxes.kind, 'service_charge')))
        const { figures } = await buildFigures(
          tx,
          { organizationId: k.orgId, propertyId: k.vi.id },
          addDays(D, 1),
          { hotel, access },
        )
        expect(figures.schemaVersion).toBe(2)
        expect(figures.onTheBooks).toBeNull()
        throw rollback
      }),
    ).rejects.toBe(rollback)
  })

  it('is off when the analytics switch is off', async () => {
    await switchFeature(t.db, k.orgId, { feature: 'analytics', to: 'off', reason: 'Test' })
    const off = await overview(k.owner, { propertyId: null })
    expect(off.status).toBe(403)
    expect(off.data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'analytics', to: 'on', reason: 'Test' })
  })

  // Last: it adds a close the earlier tests don't expect.
  it('brings a version 1 close to version 2 with the same channels as a fresh one', async () => {
    const close = await closeOf(k.vi.id)
    if (!close) throw new Error('no close')
    const fresh = close.figures as DayCloseFiguresV2
    const { channels: _, onTheBooks: __, ...rest } = fresh
    const { roomRevenue: ___, ...rooms } = fresh.rooms
    const v1 = { ...rest, schemaVersion: 1 as const, rooms }
    const rebuilt = await toVersion2(t.db, { ...close, figures: v1 })
    expect(rebuilt.channels).toEqual(fresh.channels)
    expect(rebuilt.rooms.roomRevenue).toBe(fresh.rooms.roomRevenue)
    expect(rebuilt.onTheBooks).toBeNull()
    // A version 1 close in the table: the backfill rewrites it once, and nothing else may change it.
    const [run] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate: addDays(D, -1),
        startedByMemberId: k.owner.memberId,
        startedByUserId: k.owner.userId,
        startedByName: 'Adaeze Okafor',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning({ id: nightAuditRuns.id })
    const { id: _id, createdAt: _c, updatedAt: _u, ...row } = close
    await t.db
      .insert(dayCloses)
      .values({ ...row, runId: run?.id ?? '', businessDate: addDays(D, -1), figures: v1 })
    // The guard lets only a backfill through: channels adding up to the close, on the books null.
    const [v1Row] = await t.db
      .select()
      .from(dayCloses)
      .where(and(eq(dayCloses.propertyId, k.vi.id), eq(dayCloses.businessDate, addDays(D, -1))))
    const good = await toVersion2(t.db, {
      propertyId: k.vi.id,
      businessDate: addDays(D, -1),
      figures: v1,
    })
    const write = (figures: unknown) =>
      t.db
        .update(dayCloses)
        .set({ figures })
        .where(eq(dayCloses.id, v1Row?.id ?? ''))
    const off = toAmount(dec(good.rooms.roomRevenue).plus('0.01'))
    await expect(write({ ...good, rooms: { ...good.rooms, roomRevenue: off } })).rejects.toThrow()
    const available = good.rooms.available + 1
    await expect(write({ ...good, rooms: { ...good.rooms, available } })).rejects.toThrow()
    const kept = { next30: { nights: 0, available: 0, roomRevenue: '0.00' } }
    await expect(write({ ...good, onTheBooks: { ...kept, next90: kept.next30 } })).rejects.toThrow()
    await expect(t.db.delete(dayCloses).where(eq(dayCloses.id, v1Row?.id ?? ''))).rejects.toThrow()
    expect(await backfillFiguresV2(t.db, k.orgId)).toEqual([{ organizationId: k.orgId, count: 1 }])
    const [old] = await t.db
      .select()
      .from(dayCloses)
      .where(and(eq(dayCloses.propertyId, k.vi.id), eq(dayCloses.businessDate, addDays(D, -1))))
    const after = old?.figures as DayCloseFiguresV2
    expect(after.schemaVersion).toBe(2)
    expect(after.channels.reduce((n, c) => n + c.nights, 0)).toBe(after.rooms.occupied)
    expect(after.revenueNet).toBe(fresh.revenueNet)
    expect(await backfillFiguresV2(t.db, k.orgId)).toEqual([])
    await expect(
      t.db
        .update(dayCloses)
        .set({ figures: { ...after, revenueNet: '1.00' } })
        .where(eq(dayCloses.id, old?.id ?? '')),
    ).rejects.toThrow()
  })
})
