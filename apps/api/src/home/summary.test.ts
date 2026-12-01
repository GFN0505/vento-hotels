// Home's figures (spec: docs/specs/stage-1-home-figures.md): front desk's day, the GM's hotel and
// the owner's exceptions strip, each from the service whose screen it opens, and only for hotels
// within the reader's access. Kora Victoria Island on 25 Nov 2026, live since 16 Nov.
import type {
  DayCloseFigures,
  FrontDeskList,
  HomeDesk,
  HomeGroup,
  HomeHotel,
  NightAuditRun,
} from '@vento/shared'
import { newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dayCloses } from '../db/schema/night-audit.ts'
import { charge, inHouse, type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { type Booked, bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { sumByType } from './summary.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("Home's figures", () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  let arriving: Booked
  const desk = (who: Person, propertyId = k.vi.id) =>
    rpc<HomeDesk>(t, who.cookie, 'home/desk', { propertyId })
  const hotel = (who: Person, propertyId = k.vi.id) =>
    rpc<HomeHotel>(t, who.cookie, 'home/hotel', { propertyId })
  const group = (who: Person) => rpc<HomeGroup>(t, who.cookie, 'home/group', {})

  beforeAll(async () => {
    k = await koraFolios(t)
    ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])
    // One guest in house, one still to arrive today.
    await inHouse(t, k, DAY, 0, 2)
    arriving = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure: '2026-11-27',
    })
  }, 180_000)

  it("gives front desk the day as the lists count it, tonight's rooms left and their shift", async () => {
    const before = await desk(k.frontDesk)
    expect(before.status).toBe(200)
    const d = before.data
    expect(d.hotel).toMatchObject({ id: k.vi.id, businessDate: DAY })
    expect(d.arrivals).toEqual({ total: 2, checkedIn: 1, toCome: 1 })
    expect(d.departures).toEqual({ total: 0, checkedOut: 0, due: 0 })
    expect(d.inHouse.rooms).toBe(1)
    expect(d.inHouse.guests).toBeGreaterThan(0)
    expect(d.tonight.sold).toBe(2)
    expect(d.tonight.left).toBe(d.tonight.sellable - 2)
    expect(d.shift).toEqual({ state: 'none' })
    expect(Date.parse(d.asOf)).not.toBeNaN()
  })

  it('counts the day exactly as the Front desk list does', async () => {
    const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'arrivals',
    })
    const { arrivals, departures, inHouse } = (await desk(k.frontDesk)).data
    const c = list.data.counts
    expect(arrivals).toEqual({
      total: c.toCome + c.checkedInToday,
      checkedIn: c.checkedInToday,
      toCome: c.toCome,
    })
    expect(departures).toEqual({
      total: c.departures + c.checkedOutToday,
      checkedOut: c.checkedOutToday,
      due: c.departures,
    })
    expect(inHouse).toEqual({ rooms: c.inHouse, guests: c.inHouseGuests })
  })

  it('leaves out what a role may not read, and refuses those who read no reservations', async () => {
    // Revenue reads reservations but runs no shift, no audit and no leakage.
    expect((await desk(k.sade)).data.shift).toBeNull()
    const revenue = (await hotel(k.sade)).data
    expect(revenue.nightAudit).toBeNull()
    expect(revenue.exceptions).toBeNull()
    expect((await group(k.sade)).status).toBe(403)
    const attendant = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    await limitTo(t, k.owner, attendant, [k.vi.id])
    expect((await desk(attendant)).status).toBe(403)
    expect((await hotel(attendant)).status).toBe(403)
    expect((await group(attendant)).status).toBe(403)
  })

  it('reads only hotels within access, and never another group', async () => {
    expect((await desk(ikejaGm)).status).toBe(404)
    expect((await hotel(ikejaGm)).status).toBe(404)
    // The owner of another group can't read Kora's hotel by its id.
    const other = await t.signUp('Other Owner')
    await t.createOrganization(other.cookie, 'Another Group')
    const outsider = { ...other, memberId: '' }
    expect([403, 404]).toContain((await hotel(outsider)).status)
    expect([403, 404]).toContain((await desk(outsider)).status)
    expect((await hotel(k.owner, newId())).status).toBe(404)
    expect((await hotel(ikejaGm, k.ikeja.id)).status).toBe(200)
  })

  it('gives the GM occupancy tonight, approvals and, once a day closes, the audit and exceptions', async () => {
    const open = (await hotel(k.gm)).data
    expect(open.tonight.sold).toBe(2)
    expect(open.nightAudit).toEqual({ lastClose: null, running: false })
    expect(open.approvals).toBe(0)
    expect(open.exceptions).toEqual({ date: null, count: 0 })
    // Front desk doesn't read leakage; the hotel summary leaves it out rather than refusing.
    expect((await hotel(k.frontDesk)).data.exceptions).toBeNull()
    expect((await group(k.frontDesk)).status).toBe(403)

    // Today's last arrival checks in, so nothing blocks the audit.
    const room = k.dlk[2]
    if (!room) throw new Error('no third Deluxe King')
    const checked = await checkIn(t, k.gm.cookie, arriving.stay, room.id, { businessDate: DAY })
    expect(checked.status).toBe(200)
    // A voided charge is an exception of the day night audit closes.
    const guest = await inHouse(t, k, DAY, 1, 3)
    const laundry = await charge(t, k.frontDesk, guest.stay.id)
    const voided = await rpc(t, k.gm.cookie, 'postings/void', {
      idempotencyKey: newId(),
      postingId: laundry.data.id,
      reason: 'Posted to the wrong room',
    })
    expect(voided.status).toBe(200)
    const closed = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate: DAY,
    })
    expect(closed.data).toMatchObject({ businessDate: DAY })

    const after = (await hotel(k.gm)).data
    expect(after.hotel.businessDate).toBe('2026-11-26')
    expect(after.nightAudit?.lastClose).toMatchObject({
      businessDate: DAY,
      closedByName: 'Tunde Bello',
    })
    expect(after.exceptions?.date).toBe(DAY)
    expect(after.exceptions?.count).toBeGreaterThanOrEqual(1)

    const strip = (await group(k.owner)).data
    expect(strip.closed).toBe(1)
    expect(strip.hotels).toBeGreaterThan(1)
    expect(strip.date).toBe(DAY)
    expect(strip.types.find((type) => type.type === 'void')).toMatchObject({
      label: 'Void',
      count: 1,
      total: '8000.00',
    })
    expect(strip.count).toBe(strip.types.reduce((sum, type) => sum + type.count, 0))
    // The limited GM only sees their own hotel, which hasn't closed a day.
    expect((await group(ikejaGm)).data).toMatchObject({
      hotels: 1,
      closed: 0,
      count: 0,
      lastDay: null,
      month: null,
    })
    // The group's rooms and money come from the closed day, summed as the Manager's flash sums it.
    const flash = await t.db
      .select({ figures: dayCloses.figures })
      .from(dayCloses)
      .where(and(eq(dayCloses.propertyId, k.vi.id), eq(dayCloses.businessDate, DAY)))
    if (!flash[0]) throw new Error('no day close')
    const close = flash[0].figures as DayCloseFigures
    const rooms = close.rooms
    expect(strip.lastDay).toMatchObject({
      occupied: rooms.occupied,
      available: rooms.available,
      adr: rooms.adr,
      revpar: rooms.revpar,
      revenue: close.revenueNet,
    })
    expect(strip.month).toMatchObject({ from: '2026-11-01', occupied: rooms.occupied })
    expect(strip.tonight.sellable).toBeGreaterThan(0)
    expect(strip.tonight.sold).toBeGreaterThanOrEqual(after.tonight.sold)
  }, 180_000)

  // After the audit: an open shift blocks it.
  it("shows front desk their open shift, and says when it's open at another hotel", async () => {
    const shift = await openShift(t, k, k.frontDesk)
    expect((await desk(k.frontDesk)).data.shift).toEqual({
      state: 'open',
      number: shift.number,
      drawerName: 'Desk 1',
    })
    // The owner, with a shift open at Desk 2, looks at Kora Ikeja GRA.
    const owners = await openShift(t, k, k.owner, k.desk2.id)
    expect((await desk(k.owner, k.ikeja.id)).data.shift).toEqual({
      state: 'elsewhere',
      number: owners.number,
      hotelName: 'Kora Victoria Island',
    })
  })
})

describe('sumByType', () => {
  const item = (amount: string | null, sign: 'short' | 'over' | null = null, currency = 'NGN') => ({
    id: newId(),
    title: 't',
    by: null,
    approvedBy: null,
    reason: null,
    amount,
    currency: currency as 'NGN',
    sign,
    at: null,
    reservationId: null,
    opens: null,
  })

  it('adds up by type in the report order, shortages negative, naira only', () => {
    const out = sumByType([
      { type: 'cash_variance', label: 'Cash variance', items: [item('7500.00', 'short')] },
      { type: 'discount', label: 'Discount', items: [item('14500.00')] },
      { type: 'cash_variance', label: 'Cash variance', items: [item('1000.00', 'over')] },
      { type: 'market_fx_rate', label: 'Market FX rate', items: [item('10.00', null, 'USD')] },
      { type: 'setup_changed', label: 'Setup changed', items: [item(null)] },
    ])
    expect(out).toEqual([
      { type: 'discount', label: 'Discount', count: 1, total: '14500.00' },
      { type: 'market_fx_rate', label: 'Market FX rate', count: 1, total: null },
      { type: 'cash_variance', label: 'Cash variances', count: 2, total: '-6500.00' },
      { type: 'setup_changed', label: 'Setup changed', count: 1, total: null },
    ])
  })
})
