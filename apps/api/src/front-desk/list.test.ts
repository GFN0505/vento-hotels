// Departures' past check-out flag through frontDesk.list (spec: stage-1-late-check-out.md): the
// hotel's clock and time zone against its check-out time on the business date. The clock is faked
// (Date only) around each read; Kora Victoria Island is in Africa/Lagos (UTC+1).
import type { ChartRoom, FrontDeskList } from '@vento/shared'
import { addDays } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type KoraApprovals, koraApprovals } from '../approvals/testing.ts'
import { properties } from '../db/schema/tenancy.ts'
import { setHotel } from '../finance/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { allowPayLater, checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('frontDesk.list past check-out', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  afterEach(() => vi.useRealTimers())
  let k: KoraApprovals
  let dlk: ChartRoom[]
  const today = addDays(DAY, 1)

  const departuresAt = async (iso: string) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
    const list = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'departures',
    })
    vi.useRealTimers()
    expect(list.status).toBe(200)
    return list.data
  }

  let leaving: string
  let staying: string
  beforeAll(async () => {
    k = await koraApprovals(t)
    await allowPayLater(t, k.orgId)
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    await setHotel(t, k.vi.id, { businessDate: DAY })
    // One guest leaves on `today`, one the day after; both checked in on DAY.
    for (const [nights, i] of [
      [1, 0],
      [2, 1],
    ] as const) {
      const b = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
        roomTypeId: k.types.dlk.id,
        ratePlanId: k.bb.id,
        arrival: DAY,
        departure: addDays(DAY, nights),
      })
      const room = dlk[i]
      if (!room) throw new Error(`no room ${i}`)
      const done = await checkIn(t, k.owner.cookie, b.stay, room.id, { businessDate: DAY })
      expect(done.status, JSON.stringify(done.data)).toBe(200)
      if (nights === 1) leaving = b.stay.id
      else staying = b.stay.id
    }
    await setHotel(t, k.vi.id, { businessDate: today })
  })

  it('flags the departure only after the check-out time on the hotel clock', async () => {
    const before = await departuresAt(`${today}T10:30:00Z`) // 11:30 in Lagos
    expect(before.hotel.checkOutTime).toBe('12:00')
    expect(before.items.find((row) => row.stayId === leaving)?.pastCheckOut).toBe(false)
    expect(before.counts.pastCheckOut).toBe(0)

    const after = await departuresAt(`${today}T11:30:00Z`) // 12:30 in Lagos
    expect(after.items.find((row) => row.stayId === leaving)?.pastCheckOut).toBe(true)
    expect(after.counts.pastCheckOut).toBe(1)
    expect(after.counts.departures).toBe(1)
    // The front desk may post a charge (Charge late check-out).
    expect(after.can.post).toBe(true)

    const inHouse = await rpc<FrontDeskList>(t, k.frontDesk.cookie, 'frontDesk/list', {
      propertyId: k.vi.id,
      tab: 'in_house',
    })
    expect(inHouse.data.items.find((row) => row.stayId === staying)?.pastCheckOut).toBe(false)
  })

  it("follows the hotel's own check-out time and stays overdue after midnight until night audit", async () => {
    await t.db.update(properties).set({ checkOutTime: '11:00' }).where(eq(properties.id, k.vi.id))
    const eleven = await departuresAt(`${today}T10:30:00Z`) // 11:30 in Lagos
    expect(eleven.hotel.checkOutTime).toBe('11:00')
    expect(eleven.counts.pastCheckOut).toBe(1)

    const night = await departuresAt(`${today}T23:30:00Z`) // 00:30 the next day in Lagos
    expect(night.counts.pastCheckOut).toBe(1)

    // An early audit: the business date is ahead of the calendar, so nobody is overdue early.
    await setHotel(t, k.vi.id, { businessDate: addDays(today, 1) })
    const early = await departuresAt(`${today}T22:30:00Z`) // 23:30 in Lagos, business date tomorrow
    expect(early.items.find((row) => row.stayId === staying)?.pastCheckOut).toBe(false)
    expect(early.items.find((row) => row.stayId === leaving)?.pastCheckOut).toBe(true)
    await setHotel(t, k.vi.id, { businessDate: today })
    await t.db.update(properties).set({ checkOutTime: '12:00' }).where(eq(properties.id, k.vi.id))
  })
})
