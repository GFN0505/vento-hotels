// Deposits, penalties on the folio, forfeits, the walk-in's Payment card, early check-out and market
// FX rates (spec: stage-1-folios-and-payments.md, "Tests"), through the real HTTP flow. Kora
// Victoria Island on 25 Nov 2026: arrivals from 26 Nov are past their free cancellation.
import { addDays, type DepositsList, dec, newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import { penalties } from '../db/schema/reservations.ts'
import { fxRateFor } from '../finance/fx-rates.ts'
import {
  charge,
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  take,
} from '../folios/testing.ts'
import { bookStay, cancel, rpc } from '../reservations/change/testing.ts'
import { nigerian } from '../reservations/check-in/testing.ts'
import { DAY, quote } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('deposits, penalties and walk-ins', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
  })

  const deposits = (segment: 'all' | 'decision' = 'all') =>
    rpc<DepositsList>(t, k.gm.cookie, 'deposits/list', { propertyId: k.vi.id, segment })

  it('takes a deposit before arrival on Folio A; a late cancel posts the penalty from it', async () => {
    const b = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: addDays(DAY, 1),
      departure: addDays(DAY, 3),
    })
    const deposit = await take(t, k.frontDesk, b.stay.id, [
      {
        method: 'pos_terminal',
        amount: '300000',
        posTerminalId: k.terminal.id,
        reference: nextRrn(),
      },
    ])
    expect(deposit.status).toBe(200)
    const held = await deposits()
    expect(held.data.items.find((r) => r.number === b.number)).toMatchObject({
      held: '300000.00',
      status: 'confirmed',
    })
    const cancelled = await cancel(t, k.frontDesk.cookie, b.id)
    expect(cancelled.status).toBe(200)
    const [penalty] = await t.db.select().from(penalties).where(eq(penalties.reservationId, b.id))
    expect(penalty?.status).toBe('charged')
    const first = b.stay.nights[0]?.gross ?? '0'
    const folio = await folioOf(t, k.gm, b.stay.id)
    expect(folio.data.folios[0]?.balance).toBe((-(300000 - Number(first))).toFixed(2))
    const row = (await deposits('decision')).data.items.find((r) => r.number === b.number)
    expect(row?.needsDecision).toBe(true)
    // Forfeit: GM, with a reason; not the front desk.
    const desk = await rpc(t, k.frontDesk.cookie, 'deposits/forfeit', {
      idempotencyKey: newId(),
      folioId: row?.folioId,
      reason: 'Guest agreed to forfeit',
    })
    expect(desk.status).toBe(403)
    const forfeited = await rpc(t, k.gm.cookie, 'deposits/forfeit', {
      idempotencyKey: newId(),
      folioId: row?.folioId,
      reason: 'Guest agreed to forfeit',
    })
    expect(forfeited.status).toBe(200)
    expect((await folioOf(t, k.gm, b.stay.id)).data.folios[0]?.balance).toBe('0.00')
    expect((await deposits()).data.items.some((r) => r.number === b.number)).toBe(false)
    const [event] = await auditFor(t, k.orgId, 'penalty.charged')
    expect(event).toBeTruthy()
  })

  it('reverses a charged penalty when it is waived', async () => {
    const b = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.stq.id,
      ratePlanId: k.bar.id,
      arrival: addDays(DAY, 1),
      departure: addDays(DAY, 2),
    })
    await cancel(t, k.frontDesk.cookie, b.id)
    const [penalty] = await t.db.select().from(penalties).where(eq(penalties.reservationId, b.id))
    const waived = await rpc(t, k.gm.cookie, 'penalties/waive', {
      idempotencyKey: newId(),
      penaltyId: penalty?.id,
      reason: 'Flight cancelled',
    })
    expect(waived.status).toBe(200)
    expect((await folioOf(t, k.gm, b.stay.id)).data.folios[0]?.balance).toBe('0.00')
  })

  it('takes the walk-in payment in the same transaction, or records Pay later', async () => {
    const departure = addDays(DAY, 1)
    const quoted = await quote(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.jrs.id,
      ratePlanId: k.bar.id,
      arrival: DAY,
      departure,
    })
    const walkIn = (roomId: string, extra: Record<string, unknown>) =>
      rpc<{ stayId: string }>(t, k.gm.cookie, 'walkIn/checkIn', {
        booking: {
          idempotencyKey: newId(),
          propertyId: k.vi.id,
          guest: {
            kind: 'new',
            fields: {
              firstName: 'Emeka',
              lastName: 'Okoro',
              phone: '+2348031234567',
              nationality: 'NG',
            },
          },
          source: 'direct',
          stays: [
            {
              roomTypeId: k.types.jrs.id,
              ratePlanId: k.bar.id,
              arrival: DAY,
              departure,
              adults: 1,
              children: 0,
              quoteHash: quoted.data.quoteHash,
              roomId,
            },
          ],
        },
        registrations: [nigerian({ firstName: 'Emeka', lastName: 'Okoro' })],
        idDocument: { kind: 'skip', reason: 'Camera not working' },
        printCard: false,
        durationSeconds: 50,
        ...extra,
      })
    const rooms = await import('../tape-chart/testing.ts').then((m) =>
      m.roomsOf(t, k.owner.cookie, k.vi.id, k.types.jrs.id),
    )
    // The GM takes it on his own shift.
    await openShift(t, k, k.gm, k.desk2.id)
    const total = quoted.data.totals.total
    const paid = await walkIn(rooms[0]?.id ?? '', {
      payment: { lines: [{ id: newId(), method: 'cash', amount: total }] },
    })
    expect(paid.data.message ?? paid.status).toBe(200)
    expect((await folioOf(t, k.gm, paid.data.stayId)).data.folios[0]?.balance).toBe(
      (-Number(total)).toFixed(2),
    )
    const later = await walkIn(rooms[1]?.id ?? '', {
      payLater: { reason: 'Guest paying by transfer shortly' },
    })
    expect(later.status).toBe(200)
    // Brick 13b: the In house row reads Pay later (the GM's own permission, with the reason).
    const list = await rpc<{ items: { stayId: string; inHouseCover: string | null }[] }>(
      t,
      k.gm.cookie,
      'frontDesk/list',
      {
        propertyId: k.vi.id,
        tab: 'in_house',
      },
    )
    expect(list.data.items.find((r) => r.stayId === later.data.stayId)?.inHouseCover).toBe(
      'pay_later',
    )
    expect(list.data.items.find((r) => r.stayId === paid.data.stayId)?.inHouseCover).toBeNull()
  })

  it('checks out early, releasing the nights from the business date', async () => {
    const g = await inHouse(t, k, DAY, 5, 3)
    await charge(t, k.frontDesk, g.stay.id, { unitGross: '1000' })
    const prep = await rpc<{ early: { released: string[] } | null; folios: { balance: string }[] }>(
      t,
      k.frontDesk.cookie,
      'checkOut/prepare',
      { stayId: g.stay.id },
    )
    expect(prep.data.early?.released).toEqual([addDays(DAY, 1), addDays(DAY, 2)])
    await take(t, k.frontDesk, g.stay.id, [
      { method: 'cash', amount: prep.data.folios[0]?.balance ?? '0' },
    ])
    const version = (await folioOf(t, k.frontDesk, g.stay.id)).data.stay.version
    const out = await rpc<{ early: boolean; nightsPosted: number; message?: string }>(
      t,
      k.frontDesk.cookie,
      'checkOut/checkOut',
      {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        version,
      },
    )
    expect(out.data.message ?? '').toBe('')
    expect(out.data).toMatchObject({ early: true, nightsPosted: 1 })
  })

  // D51 (stage-6 test fixes): a market rate far from the CBN rate (a typo, a missing digit) is
  // refused until finance confirms it; how far is the group's setting (20% unless changed).
  it('asks finance to confirm a market rate beyond the group’s tolerance, and audits the gap', async () => {
    const official = await fxRateFor(t.db, k.orgId, 'USD', DAY)
    if (!official) throw new Error('no CBN rate')
    const at = (factor: string) => dec(official.rate).times(factor).toFixed(2)
    const enter = (rate: string, confirmedFar?: boolean) =>
      rpc(t, k.finance.cookie, 'fxRates/enterMarket', {
        currency: 'USD',
        rateDate: DAY,
        rate,
        reason: 'Bank quoted the parallel rate',
        confirmedFar,
      })
    const far = await enter(at('1.25'))
    expect(far.status).toBe(409)
    expect(far.data.data).toMatchObject({ code: 'FX_MARKET_FAR', tolerancePercent: 20 })
    expect(far.data.message).toContain('25%')
    expect((await enter(at('0.75'))).data.data?.code).toBe('FX_MARKET_FAR')
    const confirmed = await enter(at('1.25'), true)
    expect(confirmed.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'fx_rate.entered')
    expect(event?.after).toMatchObject({ tolerancePercent: 20, confirmedFar: true })
    // The group's tolerance is configuration: at 30%, 25% above passes unasked.
    await t.db
      .insert(groupSettings)
      .values({ id: newId(), organizationId: k.orgId, marketRateTolerancePercent: 30 })
      .onConflictDoUpdate({
        target: groupSettings.organizationId,
        set: { marketRateTolerancePercent: 30 },
      })
    expect((await enter(at('1.25'))).status).toBe(200)
    await t.db
      .update(groupSettings)
      .set({ marketRateTolerancePercent: 20 })
      .where(eq(groupSettings.organizationId, k.orgId))
  })

  it('lets finance enter a market rate, and a payment use it with a reason', async () => {
    const entered = await rpc(t, k.finance.cookie, 'fxRates/enterMarket', {
      currency: 'USD',
      rateDate: DAY,
      rate: '1655',
      reason: 'Bank quoted the parallel rate',
    })
    expect(entered.status).toBe(200)
    const g = await inHouse(t, k, DAY, 4, 2)
    await charge(t, k.frontDesk, g.stay.id, { unitGross: '50000' })
    const noReason = await take(t, k.frontDesk, g.stay.id, [
      { method: 'cash', currency: 'USD', amount: '10', fxSource: 'market' },
    ])
    expect(noReason.data.data?.code).toBe('MARKET_REASON_REQUIRED')
    const taken = await take(t, k.frontDesk, g.stay.id, [
      {
        method: 'cash',
        currency: 'USD',
        amount: '10',
        fxSource: 'market',
        marketReason: 'Guest asked',
      },
    ])
    expect(taken.data.payments[0]?.amountNgn).toBe('16550.00')
    const [event] = await auditFor(t, k.orgId, 'payment.taken')
    expect(event?.after).toMatchObject({ exception: 'market_fx_rate', fxSource: 'market' })
  })
})
