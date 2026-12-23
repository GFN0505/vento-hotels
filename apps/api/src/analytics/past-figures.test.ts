// Past figures (docs/specs/stage-6-past-figures.md): the past_figures import's row checks and
// refusals, rows already in Vento, undo, who may import where, and Analytics summing past days with
// closes. Kora Victoria Island (go-live D, its first night audit) and Ikeja GRA from the city ledger
// fixtures, both closed on D.
import {
  type AnalyticsOverview,
  addDays,
  DATA_IMPORT_COLUMNS,
  type DataImportJob,
  type DataImportUndoPlan,
  type DayCloseFigures,
  dec,
  lastYearOf,
  type NightAuditRun,
  newId,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { type KoraCityLedger, koraCityLedger } from '../city-ledger/testing.ts'
import { pastFigures } from '../db/schema/analytics.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { inHouse } from '../folios/testing.ts'
import { toCsv } from '../imports/csv.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { type Day, dayOfClose, dayOfPast, sumDays } from './days.ts'

describe('a past day', () => {
  it('counts like a close but adds no channel, not even "Not recorded"', () => {
    const past = dayOfPast({
      propertyId: 'a',
      date: '2026-11-01',
      roomsAvailable: 10,
      roomsOccupied: 6,
      roomRevenue: '600000.00',
      foodDrinkRevenue: '90000.00',
      otherRevenue: '10000.00',
    })
    expect(past).toMatchObject({
      revenue: '700000.00',
      departments: { rooms: '600000.00', food: '90000.00', other_operated: '10000.00' },
    })
    const sum = sumDays([past])
    expect(sum).toMatchObject({ days: 1, pastDays: 1, occupied: 6, available: 10 })
    expect(sum.channels.size).toBe(0)
  })
})

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('past figures', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraCityLedger
  const D = DAY
  let close: Day

  const file = (rows: Record<string, string>[]) => {
    const columns = DATA_IMPORT_COLUMNS.past_figures
    return toCsv([
      columns.map((c) => c.header),
      ...rows.map((row) => columns.map((c) => row[c.key] ?? '')),
    ])
  }
  const upload = (who: Person, csv: string, propertyId = k.vi.id) =>
    rpc<DataImportJob>(t, who.cookie, 'dataImport/create', {
      propertyId,
      kind: 'past_figures',
      fileName: 'past-figures.csv',
      content: Buffer.from(csv, 'utf8').toString('base64'),
    })
  const apply = (who: Person, jobId: string) =>
    rpc<DataImportJob>(t, who.cookie, 'dataImport/apply', {
      idempotencyKey: newId(),
      jobId,
      skipProblems: true,
    })
  const overview = (who: Person, input: Record<string, unknown>) =>
    rpc<AnalyticsOverview>(t, who.cookie, 'analytics/overview', {
      period: 'last_30_days',
      compare: 'last_year',
      ...input,
    })
  const day = (date: string, cells: Partial<Record<string, string>> = {}) => ({
    date,
    available: '30',
    occupied: '20',
    roomRevenue: '2,000,000.00',
    foodDrink: '300000',
    other: '50000',
    ...cells,
  })
  const lastYear = lastYearOf(addDays(D, -1)) ?? ''

  beforeAll(async () => {
    k = await koraCityLedger(t)
    await inHouse(t, k, D, 0, 2)
    for (const [who, hotel] of [
      [k.gm, k.vi.id],
      [k.owner, k.ikeja.id],
    ] as const) {
      const run = await rpc<NightAuditRun>(t, who.cookie, 'nightAudit/start', {
        idempotencyKey: newId(),
        propertyId: hotel,
        businessDate: D,
      })
      if (run.data.status !== 'completed') throw new Error(`audit failed: ${run.status}`)
    }
    await switchFeature(t.db, k.orgId, { feature: 'analytics', to: 'on', reason: 'Test' })
    // Go-live on D: the fixtures' hotels have no history before it.
    await setHotel(t, k.vi.id, { liveSince: D })
    const [row] = await t.db.select().from(dayCloses).where(eq(dayCloses.propertyId, k.vi.id))
    if (!row) throw new Error('no close')
    close = dayOfClose(row.propertyId, row.businessDate, row.figures as DayCloseFigures)
  }, 240_000)

  let jobId = ''

  it('refuses go-live and later, more occupied than available, negatives and a date twice', async () => {
    const job = await upload(
      k.gm,
      file([
        day(addDays(D, -3)),
        day(addDays(D, -2), {
          occupied: '25',
          roomRevenue: '₦2,500,000.00',
          foodDrink: '',
          other: '',
        }),
        day(addDays(D, -1), {
          occupied: '30',
          roomRevenue: '3000000',
          foodDrink: '450,000.00',
          other: '0',
        }),
        day(D),
        day(addDays(D, -2)),
        day(addDays(D, -5), { occupied: '31' }),
        day(addDays(D, -6), { roomRevenue: '-100.00' }),
        day('2025-13-01'),
        day(lastYear, {
          occupied: '15',
          roomRevenue: '1,500,000.00',
          foodDrink: '200000',
          other: '10000',
        }),
      ]),
    )
    expect(job.status, JSON.stringify(job.data)).toBe(200)
    expect(job.data.counts).toMatchObject({ rows: 9, ready: 4, problems: 5, duplicates: 0 })
    const at = (row: number) => job.data.problems.find((p) => p.row === row)
    expect(at(5)).toMatchObject({
      column: 'Date',
      message: 'Past figures are for dates before 25 Nov 2026, when Kora Victoria Island went live',
    })
    expect(at(6)?.message).toBe(`23 Nov 2026 appears twice (row 3)`)
    expect(at(7)).toMatchObject({
      column: 'Rooms occupied',
      message: 'More rooms occupied than available',
    })
    expect(at(8)).toMatchObject({ column: 'Room revenue', message: 'Enter ₦0.00 or more' })
    expect(at(9)?.column).toBe('Date')
    expect(job.data.preview[0]?.cells).toEqual([
      '22 Nov 2026',
      '20 of 30',
      '₦2,000,000.00',
      '₦300,000.00',
      '₦50,000.00',
    ])
    const done = await apply(k.gm, job.data.id)
    expect(done.data).toMatchObject({ status: 'applied', counts: { applied: 4 } })
    jobId = done.data.id
    const stored = await t.db.select().from(pastFigures).where(eq(pastFigures.importJobId, jobId))
    expect(stored).toHaveLength(4)
    expect(stored.every((r) => r.organizationId === k.orgId && r.propertyId === k.vi.id)).toBe(true)
    const audited = await auditFor(t, k.orgId, 'data_import.applied', jobId)
    expect(audited).toHaveLength(1)
    expect(audited[0]?.after).toMatchObject({ kind: 'past_figures', applied: 4 })
  })

  it('leaves a date that already has past figures as it is', async () => {
    const again = await upload(k.gm, file([day(addDays(D, -1), { roomRevenue: '1.00' })]))
    expect(again.data.counts).toMatchObject({ ready: 0, duplicates: 1 })
    expect(again.data.duplicates[0]?.message).toBe(
      '24 Nov 2026 already has past figures. To replace them, undo that import first.',
    )
  })

  it('sums past days with closes: tiles, departments, trend, hotels and last year', async () => {
    const one = await overview(k.owner, { propertyId: k.vi.id })
    expect(one.status).toBe(200)
    const o = one.data
    const pastRevenue = dec('2350000').plus('2500000').plus('3450000')
    expect(o.kpis.revenue.value).toBe(toAmount(pastRevenue.plus(close.revenue)))
    expect(o.rooms.occupied).toBe(75 + close.occupied)
    expect(o.rooms.available).toBe(90 + close.available)
    expect(o.kpis.revenue.compared).toBe('1710000.00')
    expect(o.comparison?.hasFigures).toBe(true)
    // Food and drink together, laundry within Other: like for like with the past days.
    expect(o.departments.map((d) => d.key)).toEqual(
      expect.arrayContaining(['rooms', 'food', 'other_operated']),
    )
    expect(o.departments.find((d) => d.key === 'food')?.label).toBe('Food and drink')
    expect(o.departments.some((d) => d.key === 'beverage' || d.key === 'laundry')).toBe(false)
    const total = o.departments.reduce((sum, d) => sum.plus(d.amount), dec('0'))
    expect(toAmount(total)).toBe(o.kpis.revenue.value)
    // Channels: the close's room revenue only, never compared with past days.
    const channels = o.channels.reduce((sum, c) => sum.plus(c.roomRevenue), dec('0'))
    expect(toAmount(channels)).toBe(close.roomRevenue)
    expect(o.channels.every((c) => c.compared === null)).toBe(true)
    expect(o.channels.some((c) => c.label === 'Not recorded')).toBe(false)
    expect(o.channelsNote).toBe('Channels from go-live, 25 Nov 2026.')
    const point = o.trend.points.find((p) => p.date === addDays(D, -3))
    expect(point?.occupancy).toBe('66.7')
    // All hotels: Victoria Island's row carries its past days; the group adds up.
    const all = (await overview(k.owner, { propertyId: null })).data
    const vi = all.hotels?.find((h) => h.id === k.vi.id)
    expect(vi?.revenue.value).toBe(o.kpis.revenue.value)
    expect(all.channelsNote).toBe("Channels from each hotel's go-live.")
  })

  it('counts past figures in Year to date against last year', async () => {
    const ytd = (await overview(k.owner, { propertyId: k.vi.id, period: 'year_to_date' })).data
    expect(ytd.comparison?.hasFigures).toBe(true)
    expect(ytd.kpis.revenue.compared).toBe('1710000.00')
    expect(ytd.notes.some((note) => note.startsWith('No figures'))).toBe(false)
  })

  it("keeps imports to the member's hotels and group", async () => {
    // A GM limited to Ikeja GRA can't import into Victoria Island; the front desk can't import.
    const ikejaGm = await person(t, k.orgId, 'Musa Ikeja', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    expect((await upload(ikejaGm, file([day(addDays(D, -9))]))).status).toBe(404)
    expect((await upload(k.frontDesk, file([day(addDays(D, -9))]))).status).toBe(403)
    // Kora's owner can't import into another group's hotel, nor read another's job.
    expect((await upload(k.owner, file([day(addDays(D, -9))]), k.otherHotel.id)).status).toBe(404)
    expect((await rpc(t, ikejaGm.cookie, 'dataImport/get', { jobId })).status).toBe(404)
  })

  it("reads past days only within the member's hotels and group", async () => {
    // A GM limited to Ikeja GRA: All hotels is Ikeja alone, with none of Victoria Island's days.
    const ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    const theirs = (await overview(ikejaGm, { propertyId: null })).data
    expect(theirs.hotels?.map((h) => h.id)).toEqual([k.ikeja.id])
    const [ikejaClose] = await t.db
      .select()
      .from(dayCloses)
      .where(eq(dayCloses.propertyId, k.ikeja.id))
    if (!ikejaClose) throw new Error('no Ikeja close')
    const ikejaDay = dayOfClose(
      ikejaClose.propertyId,
      ikejaClose.businessDate,
      ikejaClose.figures as DayCloseFigures,
    )
    expect(theirs.kpis.revenue.value).toBe(ikejaDay.revenue)
    expect(theirs.rooms.occupied).toBe(ikejaDay.occupied)
    expect(theirs.comparison?.hasFigures).toBe(false)
    expect(theirs.channelsNote).toBeNull()
    // Another group's owner sees none of Kora's past days.
    const outsider = await person(t, k.otherOrgId, 'Other Owner', 'owner')
    await switchFeature(t.db, k.otherOrgId, { feature: 'analytics', to: 'on', reason: 'Test' })
    const other = await overview(outsider, { propertyId: null })
    expect(other.status).toBe(200)
    expect(other.data.hotels?.some((h) => h.id === k.vi.id || h.id === k.ikeja.id) ?? false).toBe(
      false,
    )
    expect(other.data.kpis.revenue.value).toBe('0.00')
    expect(other.data.channelsNote).toBeNull()
  })

  it('refuses at apply a date go-live has reached since the preview, storing nothing', async () => {
    const date = addDays(D, -20)
    const job = await upload(k.gm, file([day(date)]))
    expect(job.data.counts).toMatchObject({ ready: 1, problems: 0 })
    // Go-live moves back to that date between the preview and Import.
    await setHotel(t, k.vi.id, { liveSince: date })
    try {
      const done = await apply(k.gm, job.data.id)
      expect(done.data).toMatchObject({ status: 'applied', counts: { applied: 0, conflicts: 1 } })
      expect(done.data.conflicts[0]?.message).toMatch(
        /went live on .+: Vento's own closes cover this date/,
      )
      const stored = await t.db
        .select()
        .from(pastFigures)
        .where(eq(pastFigures.importJobId, job.data.id))
      expect(stored).toHaveLength(0)
    } finally {
      await setHotel(t, k.vi.id, { liveSince: D })
    }
  })

  it('undoes within 24 hours, taking the days out of Analytics', async () => {
    const plan = await rpc<DataImportUndoPlan>(t, k.gm.cookie, 'dataImport/undoPlan', { jobId })
    expect(plan.data).toMatchObject({ removed: 4, kept: [], money: null })
    const undone = await rpc<DataImportJob>(t, k.gm.cookie, 'dataImport/undo', {
      idempotencyKey: newId(),
      jobId,
      reason: 'Wrong hotel in the old export',
    })
    expect(undone.data.status).toBe('undone')
    const audited = await auditFor(t, k.orgId, 'data_import.undone', jobId)
    expect(audited).toHaveLength(1)
    expect(audited[0]).toMatchObject({ reason: 'Wrong hotel in the old export' })
    expect(audited[0]?.after).toMatchObject({ kind: 'past_figures', removed: 4 })
    const left = await t.db
      .select()
      .from(pastFigures)
      .where(and(eq(pastFigures.propertyId, k.vi.id), eq(pastFigures.importJobId, jobId)))
    expect(left).toHaveLength(0)
    const o = (await overview(k.owner, { propertyId: k.vi.id })).data
    expect(o.kpis.revenue.value).toBe(close.revenue)
    expect(o.channelsNote).toBeNull()
    expect(o.comparison?.hasFigures).toBe(false)
    // The dates are free again.
    const again = await upload(k.gm, file([day(addDays(D, -1))]))
    expect(again.data.counts).toMatchObject({ ready: 1, duplicates: 0 })
  })
})
