// Decision 0053: a plan paid at booking is booked only with its deposit taken in the same step.
import { newId } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { payments } from '../db/schema/folios.ts'
import { reservations } from '../db/schema/reservations.ts'
import { type KoraFolios, koraFolios, openShift } from '../folios/testing.ts'
import { nonRefundable } from '../rates/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { book, quote } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('paid at booking (decision 0053)', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios
  let nrf: { id: string }
  let stay: { roomTypeId: string; ratePlanId: string; arrival: string; departure: string }
  let due: string

  beforeAll(async () => {
    k = await koraFolios(t)
    nrf = await nonRefundable(t, k as never, k.bar.id, {
      reason: 'New non-refundable plan for the test',
    })
    await openShift(t, k, k.frontDesk)
    stay = {
      roomTypeId: k.types.dlk.id,
      ratePlanId: nrf.id,
      arrival: '2026-12-15',
      departure: '2026-12-17',
    }
    const quoted = await quote(t, k.frontDesk.cookie, k.vi.id, stay)
    due = quoted.data.deposit?.amount ?? ''
    expect(due).toBe(quoted.data.totals.total)
  })

  // Only this group's rows: other test files book in the same database at the same time.
  const count = async () =>
    (
      await t.db
        .select({ id: reservations.id })
        .from(reservations)
        .where(eq(reservations.organizationId, k.orgId))
    ).length
  const paid = async () =>
    (
      await t.db
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.organizationId, k.orgId))
    ).length
  const cash = (amount: string) => ({ id: newId(), method: 'cash' as const, amount })

  it('books nothing without the payment, or with too little, or with a typed transfer', async () => {
    const [before, taken] = [await count(), await paid()]
    const none = await book(t, k.frontDesk.cookie, k.vi.id, [stay])
    expect(none.status).toBe(400)
    expect(none.data.data).toMatchObject({ code: 'PAYMENT_DUE_AT_BOOKING', due })
    const short = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
      payment: { lines: [cash('1000.00')] },
    })
    expect(short.data.data?.code).toBe('PAYMENT_DUE_AT_BOOKING')
    const transfer = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
      payment: {
        lines: [{ id: newId(), method: 'bank_transfer', amount: due, reference: 'TESTREF0002' }],
      },
    })
    expect(transfer.data.data?.code).toBe('PAYMENT_DUE_AT_BOOKING')
    expect(await count()).toBe(before)
    expect(await paid()).toBe(taken)
  })

  it('books it with the deposit paid by cash, once however often it is sent', async () => {
    const key = newId()
    const line = cash(due)
    const first = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
      idempotencyKey: key,
      payment: { lines: [line] },
    })
    expect(first.status).toBe(200)
    const again = await book(t, k.frontDesk.cookie, k.vi.id, [stay], {
      idempotencyKey: key,
      payment: { lines: [line] },
    })
    expect(again.data.id).toBe(first.data.id)
    const rows = await t.db.select().from(payments).where(eq(payments.id, line.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.amountNgn).toBe(due)
  })

  it('leaves a plan with a deposit due later as it was', async () => {
    const later = await book(t, k.frontDesk.cookie, k.vi.id, [{ ...stay, ratePlanId: k.bar.id }])
    expect(later.status).toBe(200)
  })
})
