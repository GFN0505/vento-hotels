// Fix brief steps-to-cut 5: Charge late check-out prefills the hotel's rule on the last night's room
// rate: half until 18:00 on the hotel clock, a full night after, from the rule in force on the
// business date. The clock is faked (Date only); Kora Victoria Island is in Africa/Lagos (UTC+1).
import type { ChartRoom, LateCheckOutPrice } from '@vento/shared'
import { addDays, dec, newId } from '@vento/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditFor, type KoraApprovals, koraApprovals } from '../approvals/testing.ts'
import { lateCheckOutRules } from '../db/schema/front-desk.ts'
import { setHotel } from '../finance/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { allowPayLater, checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { afterHalfUntil } from './late-check-out.ts'

const url = process.env.TEST_DATABASE_URL
const lagos = { timeZone: 'Africa/Lagos' }

describe('afterHalfUntil', () => {
  it('is false up to the time on the day of departure, true after it and on later days', () => {
    expect(afterHalfUntil('2026-11-30', lagos, '18:00', new Date('2026-11-30T16:59:00Z'))).toBe(
      false,
    ) // 17:59
    expect(afterHalfUntil('2026-11-30', lagos, '18:00', new Date('2026-11-30T17:00:30Z'))).toBe(
      false,
    ) // 18:00
    expect(afterHalfUntil('2026-11-30', lagos, '18:00', new Date('2026-11-30T17:01:00Z'))).toBe(
      true,
    ) // 18:01
    expect(afterHalfUntil('2026-11-30', lagos, '18:00', new Date('2026-11-30T23:30:00Z'))).toBe(
      true,
    ) // 00:30 the next day
  })
})

describe.skipIf(!url)('frontDesk.lateCheckOut', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  afterEach(() => vi.useRealTimers())
  let k: KoraApprovals
  let dlk: ChartRoom[]
  let stayId: string
  const today = addDays(DAY, 2)

  const priceAt = async (iso: string, cookie = k.frontDesk.cookie) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
    const res = await rpc<LateCheckOutPrice>(t, cookie, 'frontDesk/lateCheckOut', { stayId })
    vi.useRealTimers()
    return res
  }

  beforeAll(async () => {
    k = await koraApprovals(t)
    await allowPayLater(t, k.orgId)
    dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
    await setHotel(t, k.vi.id, { businessDate: DAY })
    const b = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bb.id,
      arrival: DAY,
      departure: today,
    })
    const room = dlk[0]
    if (!room) throw new Error('no room')
    const done = await checkIn(t, k.owner.cookie, b.stay, room.id, { businessDate: DAY })
    expect(done.status, JSON.stringify(done.data)).toBe(200)
    stayId = b.stay.id
    await setHotel(t, k.vi.id, { businessDate: today })
  })

  it('prefills half the last night’s room rate until 18:00 and a full night after', async () => {
    const half = await priceAt(`${today}T15:00:00Z`) // 16:00 in Lagos
    expect(half.status, JSON.stringify(half.data)).toBe(200)
    expect(half.data).toMatchObject({ after: false, percent: '50', halfUntil: '18:00' })
    const night = half.data.nightRate ?? '0'
    expect(dec(night).greaterThan(0)).toBe(true)
    expect(half.data.price).toBe(dec(night).dividedBy(2).toFixed(2))

    const full = await priceAt(`${today}T18:30:00Z`) // 19:30 in Lagos
    expect(full.data).toMatchObject({ after: true, percent: '100', price: night })
  })

  it('uses the rule in force on the business date, so a later change applies from its day', async () => {
    await t.db.insert(lateCheckOutRules).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      effectiveFrom: addDays(today, 1),
      halfUntil: '15:00',
      beforePercent: '25',
    })
    const now = await priceAt(`${today}T15:00:00Z`)
    expect(now.data).toMatchObject({ after: false, percent: '50' })
    await setHotel(t, k.vi.id, { businessDate: addDays(today, 1) })
    const later = await priceAt(`${addDays(today, 1)}T13:00:00Z`) // 14:00, the day after departure
    expect(later.data).toMatchObject({ after: true, percent: '100', halfUntil: '15:00' })
    await setHotel(t, k.vi.id, { businessDate: today })
  })

  it('asks why a late check-out is charged below the rule, and reports it as a discount', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${today}T15:00:00Z`)) // 16:00: half a night
    const charge = (extra: Record<string, unknown>) =>
      rpc<{ gross: string }>(t, k.frontDesk.cookie, 'postings/charge', {
        idempotencyKey: newId(),
        id: newId(),
        stayId,
        letter: 'A',
        chargeCode: 'late_check_out',
        qty: 1,
        unitGross: '1000.00',
        ...extra,
      })
    const refused = await charge({})
    expect(refused.status, JSON.stringify(refused.data)).toBe(400)
    expect(JSON.stringify(refused.data)).toContain('LATE_CHECK_OUT_BELOW_RULE')
    const posted = await charge({ reason: 'Agreed at booking' })
    vi.useRealTimers()
    expect(posted.status, JSON.stringify(posted.data)).toBe(200)
    const [event] = (await auditFor(t, k.orgId, 'posting.charged')).filter(
      (e) => (e.after as { chargeCode?: string }).chargeCode === 'late_check_out',
    )
    expect(event?.reason).toBe('Agreed at booking')
    expect(event?.after).toMatchObject({ exception: 'discount', chargeCode: 'late_check_out' })
  })

  it("never reads another group's stay", async () => {
    const res = await priceAt(`${today}T15:00:00Z`, k.other.cookie)
    expect(res.status).toBe(404)
  })
})
