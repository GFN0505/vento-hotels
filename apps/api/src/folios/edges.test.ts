// The edges the review asked for (spec: stage-1-folios-and-payments.md, "Tests"): a member limited to
// another hotel, refunds split to slip under the limit, a reversed check-out onto a room someone else
// is in, check-out racing a charge, a payment moved to Folio B then voided, a duplicate device id,
// a reference used at a hotel the member can't see, and the folio watch as a background read.
import { addDays, newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PINS } from '../approvals/testing.ts'
import { BACKGROUND_PROCEDURES } from '../devices/session-guard.ts'
import { setHotel } from '../finance/testing.ts'
import { visibleUse } from '../payments/take.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  charge,
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  take,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('folio edges', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaDesk: Person
  let day = DAY
  const fresh = async () => {
    day = addDays(day, 5)
    await setHotel(t, k.vi.id, { businessDate: day })
    return day
  }
  const guest = async (room = 0, nights = 2) => inHouse(t, k, await fresh(), room, nights)

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
    await openShift(t, k, k.cashier, k.desk2.id)
    ikejaDesk = await person(t, k.orgId, 'Ifeoma Nnadi', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
  })

  it('keeps another hotel’s folio, payments and postings away from a member limited to Ikeja', async () => {
    const g = await guest(0)
    const posted = await charge(t, k.frontDesk, g.stay.id)
    expect((await folioOf(t, ikejaDesk, g.stay.id)).status).toBe(404)
    const paid = await take(t, ikejaDesk, g.stay.id, [{ method: 'cash', amount: '1000' }])
    expect(paid.status).toBe(404)
    const posting = await charge(t, ikejaDesk, g.stay.id)
    expect(posting.status).toBe(404)
    const voided = await rpc(t, ikejaDesk.cookie, 'postings/void', {
      idempotencyKey: newId(),
      postingId: posted.data.id,
      reason: 'Duplicate',
    })
    expect(voided.status).toBe(404)
  })

  it('counts the day’s refunds against the limit, so splitting one asks for approval', async () => {
    const g = await guest(1)
    await take(t, k.cashier, g.stay.id, [{ method: 'cash', amount: '60000' }])
    const folioId = (await folioOf(t, k.cashier, g.stay.id)).data.folios[0]?.id ?? ''
    const refund = (amount: string, approvalId?: string, key = newId()) =>
      rpc(t, k.cashier.cookie, 'payments/refund', {
        idempotencyKey: key,
        id: newId(),
        folioId,
        originalPaymentId: null,
        amount,
        method: 'cash',
        reason: 'Unused deposit',
        ...(approvalId ? { approvalId } : {}),
      })
    expect((await refund('15000')).status).toBe(200)
    const key = newId()
    const second = await refund('10000', undefined, key)
    expect(second.data.data?.code).toBe('REFUND_OVER_LIMIT')
    expect(second.data.message).toContain('you refunded today')
    const approved = await rpc<{ id: string; value: string }>(
      t,
      `${k.cashier.cookie}; ${k.deviceCookie}`,
      'approvals/approveHere',
      {
        kind: 'refund',
        refund: {
          idempotencyKey: key,
          folioId,
          originalPaymentId: null,
          amount: '10000',
          method: 'cash',
          reason: 'Unused deposit',
        },
        idempotencyKey: newId(),
        approverMemberId: k.gm.memberId,
        pin: PINS.tunde,
      },
    )
    expect(approved.data.value).toBe('25000.0000')
    expect((await refund('10000', approved.data.id, key)).status).toBe(200)
  })

  it('refuses to reverse a check-out onto a room another guest is now in', async () => {
    const date = await fresh()
    const g = await inHouse(t, k, date, 2, 1)
    // Settle and check out on the departure date.
    await setHotel(t, k.vi.id, { businessDate: addDays(date, 1) })
    day = addDays(date, 1)
    const prep = await rpc<{ folios: { balance: string }[] }>(
      t,
      k.frontDesk.cookie,
      'checkOut/prepare',
      { stayId: g.stay.id },
    )
    await take(
      t,
      k.frontDesk,
      g.stay.id,
      [{ method: 'cash', amount: prep.data.folios[0]?.balance ?? '0' }],
      { businessDate: day },
    )
    const version = (await folioOf(t, k.frontDesk, g.stay.id)).data.stay.version
    const out = await rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
      idempotencyKey: newId(),
      stayId: g.stay.id,
      version,
    })
    expect(out.status).toBe(200)
    // A new arrival checks in to the same room.
    const next = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.dlk.id,
      ratePlanId: k.bar.id,
      arrival: day,
      departure: addDays(day, 1),
    })
    const checked = await checkIn(t, k.gm.cookie, next.stay, g.room.id, { businessDate: day })
    expect(checked.status).toBe(200)
    const reversed = await rpc(t, k.gm.cookie, 'checkOut/reverse', {
      idempotencyKey: newId(),
      stayId: g.stay.id,
      reason: 'Wrong guest',
    })
    expect(reversed.data.data?.code).toBe('ROOM_OCCUPIED')
  })

  it('lets either a charge or the check-out win, never both', async () => {
    const date = await fresh()
    const g = await inHouse(t, k, date, 3, 1)
    await setHotel(t, k.vi.id, { businessDate: addDays(date, 1) })
    day = addDays(date, 1)
    const prep = await rpc<{ folios: { balance: string }[] }>(
      t,
      k.frontDesk.cookie,
      'checkOut/prepare',
      { stayId: g.stay.id },
    )
    await take(
      t,
      k.frontDesk,
      g.stay.id,
      [{ method: 'cash', amount: prep.data.folios[0]?.balance ?? '0' }],
      { businessDate: day },
    )
    const version = (await folioOf(t, k.frontDesk, g.stay.id)).data.stay.version
    const [out, posted] = await Promise.all([
      rpc(t, k.frontDesk.cookie, 'checkOut/checkOut', {
        idempotencyKey: newId(),
        stayId: g.stay.id,
        version,
      }),
      charge(t, k.frontDesk, g.stay.id, { chargeCode: 'minibar', unitGross: '6500' }),
    ])
    expect([out.status, posted.status].filter((s) => s === 200)).toHaveLength(1)
    const codes = [out.data.data?.code, posted.data.data?.code].filter(Boolean)
    expect(codes[0]).toMatch(/BALANCE_NOT_ZERO|FOLIO_SETTLED|NOT_DUE_OUT/)
  })

  it('keeps a transfer moved to Folio B on Folio B: its confirmation gate, view and void agree', async () => {
    const g = await guest(4)
    await rpc(t, k.frontDesk.cookie, 'folios/addB', {
      stayId: g.stay.id,
      payerName: 'Lumière SARL',
    })
    const paid = await take(t, k.frontDesk, g.stay.id, [
      {
        method: 'bank_transfer',
        amount: '30000',
        reference: `MOV${newId().slice(-10).replace(/-/g, '')}`,
      },
    ])
    const paymentId = paid.data.payments[0]?.id ?? ''
    const a = await folioOf(t, k.frontDesk, g.stay.id, 'A')
    const posting = a.data.postings.items.find((p) => p.payment?.id === paymentId)
    await rpc(t, k.frontDesk.cookie, 'postings/move', {
      idempotencyKey: newId(),
      postingIds: [posting?.id],
      toLetter: 'B',
      reason: 'Company pays',
    })
    const b = await folioOf(t, k.frontDesk, g.stay.id, 'B')
    expect(b.data.folios.find((f) => f.letter === 'A')?.unconfirmed).toEqual([])
    expect(
      b.data.folios.find((f) => f.letter === 'B')?.unconfirmed.map((u) => u.paymentId),
    ).toEqual([paymentId])
    const copy = b.data.postings.items.find((p) => p.payment?.id === paymentId)
    expect(copy?.actions.void).toBe('void')
    const voided = await rpc(t, k.frontDesk.cookie, 'payments/void', {
      idempotencyKey: newId(),
      paymentId,
      reason: 'Duplicate',
    })
    expect(voided.status).toBe(200)
    const after = await folioOf(t, k.frontDesk, g.stay.id, 'B')
    expect(after.data.folios.map((f) => f.balance)).toEqual(['0.00', '0.00'])
    expect(after.data.folios.flatMap((f) => f.unconfirmed)).toEqual([])
  })

  it('answers a payment id sent twice under another key as already saved', async () => {
    const g = await guest(5)
    const id = newId()
    const line = { id, method: 'cash', currency: 'NGN', amount: '1000' }
    const body = {
      stayId: g.stay.id,
      letter: 'A',
      lines: [line],
      occurredAt: new Date().toISOString(),
      businessDate: day,
    }
    expect(
      (await rpc(t, k.frontDesk.cookie, 'payments/take', { ...body, idempotencyKey: newId() }))
        .status,
    ).toBe(200)
    const again = await rpc(t, k.frontDesk.cookie, 'payments/take', {
      ...body,
      idempotencyKey: newId(),
    })
    expect(again.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
  })

  it('never names another hotel’s booking when a reference was used there', async () => {
    const g = await guest(0, 1)
    const rrn = nextRrn()
    await take(t, k.frontDesk, g.stay.id, [
      { method: 'pos_terminal', amount: '1000', posTerminalId: k.terminal.id, reference: rrn },
    ])
    const vi = await take(t, k.cashier, g.stay.id, [
      { method: 'pos_terminal', amount: '1000', posTerminalId: k.terminal.id, reference: rrn },
    ])
    expect(vi.data.message).toContain(g.number)
    const used = { propertyId: k.vi.id, number: g.number }
    expect(visibleUse({ allProperties: false, propertyIds: [k.ikeja.id] }, used)).toBeNull()
    expect(visibleUse({ allProperties: false, propertyIds: [k.vi.id] }, used)).toBe(used)
  })

  it('watches a folio with a background read that changes when the folio does', async () => {
    expect(BACKGROUND_PROCEDURES.has('folios.watch')).toBe(true)
    expect(BACKGROUND_PROCEDURES.has('folios.get')).toBe(false)
    expect(BACKGROUND_PROCEDURES.has('checkOut.prepare')).toBe(false)
    const g = await guest(1, 1)
    const before = await rpc<{ stamp: string }>(t, k.frontDesk.cookie, 'folios/watch', {
      stayId: g.stay.id,
    })
    await charge(t, k.frontDesk, g.stay.id)
    const after = await rpc<{ stamp: string }>(t, k.frontDesk.cookie, 'folios/watch', {
      stayId: g.stay.id,
    })
    expect(after.data.stamp).not.toBe(before.data.stamp)
    expect((await rpc(t, ikejaDesk.cookie, 'folios/watch', { stayId: g.stay.id })).status).toBe(404)
  })
})
