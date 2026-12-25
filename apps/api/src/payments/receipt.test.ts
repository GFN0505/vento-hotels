// Bug report P3-9 and P3-10: a receipt for each payment (original, then REPRINT · copy n, each print
// an audit event, never another group's or hotel's payment), and naira cash keeping what the guest
// handed over as the change given, refused when below what it pays.
import type { PaymentReceipt } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import {
  folioOf,
  inHouse,
  type KoraFolios,
  koraFolios,
  openShift,
  take,
} from '../folios/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('payment receipts and cash tendered', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk, k.desk1.id)
  })

  it('keeps naira cash tendered as the change given, and shows it on the posting', async () => {
    const g = await inHouse(t, k, DAY, 0, 1)
    const paid = await take(t, k.frontDesk, g.stay.id, [
      { method: 'cash', amount: '15000', tenderedNgn: '20000' },
    ])
    expect(paid.status).toBe(200)
    expect(paid.data.payments[0]).toMatchObject({ amountNgn: '15000.00', changeNgn: '5000.00' })
    const folio = await folioOf(t, k.frontDesk, g.stay.id)
    const row = folio.data.postings.items.find((p) => p.kind === 'payment')
    expect(row?.gross).toBe('-15000.00')
    expect(row?.payment).toMatchObject({ amountNgn: '15000.00', changeNgn: '5000.00' })
    const [event] = await auditFor(
      t,
      k.orgId,
      'payment.taken',
      folio.data.folios[0]?.id ?? undefined,
    )
    expect(event?.after).toMatchObject({ tenderedNgn: '20000.00', changeNgn: '5000.00' })
  })

  it('refuses naira cash tendered below what it pays, and posts nothing', async () => {
    const g = await inHouse(t, k, DAY, 1, 1)
    const paid = await take(t, k.frontDesk, g.stay.id, [
      { method: 'cash', amount: '15000', tenderedNgn: '14999.99' },
    ])
    expect(paid.status).toBe(400)
    expect(paid.data).toMatchObject({
      message: "That's less than ₦15,000.00. Enter what the guest handed over.",
      data: { code: 'TENDERED_BELOW_AMOUNT' },
    })
    const folio = await folioOf(t, k.frontDesk, g.stay.id)
    expect(folio.data.postings.items.some((p) => p.kind === 'payment')).toBe(false)
  })

  it('prints the original, then a reprint as copy 2, each an audit event', async () => {
    const g = await inHouse(t, k, DAY, 2, 1)
    const paid = await take(t, k.frontDesk, g.stay.id, [
      { method: 'cash', amount: '10000' },
      { method: 'cash', amount: '2500.50' },
    ])
    const ids = paid.data.payments.map((p) => p.id)
    const first = await rpc<PaymentReceipt>(t, k.frontDesk.cookie, 'payments/receipt', {
      paymentIds: ids,
    })
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({
      copy: 1,
      total: '12500.50',
      reservationNumber: expect.stringMatching(/^VI-/),
      folioLetter: 'A',
      businessDate: DAY,
    })
    expect(first.data.payments.map((p) => p.amountNgn)).toEqual(['10000.00', '2500.50'])
    const again = await rpc<PaymentReceipt>(t, k.frontDesk.cookie, 'payments/receipt', {
      paymentIds: [ids[1]],
    })
    expect(again.data.copy).toBe(2)
    const folioId = (await folioOf(t, k.frontDesk, g.stay.id)).data.folios[0]?.id ?? undefined
    const printed = await auditFor(t, k.orgId, 'payment.receipt_printed', folioId)
    expect(printed.map((e) => (e.after as { print: string }).print)).toEqual([
      'reprint',
      'original',
    ])
    expect(printed[1]?.after).toMatchObject({ copy: 1, amountNgn: '12500.50' })
  })

  it("never prints another group's or another hotel's payment", async () => {
    const g = await inHouse(t, k, DAY, 3, 1)
    const paid = await take(t, k.frontDesk, g.stay.id, [{ method: 'cash', amount: '5000' }])
    const paymentIds = paid.data.payments.map((p) => p.id)
    const outsider = await t.signUp('Other Owner')
    await t.createOrganization(outsider.cookie, 'Another Group')
    const outside = await rpc(t, outsider.cookie, 'payments/receipt', { paymentIds })
    expect(outside.status).not.toBe(200)
    const ikejaDesk = await person(t, k.orgId, 'Bisi Ikeja', 'front_desk')
    await limitTo(t, k.owner, ikejaDesk, [k.ikeja.id])
    const elsewhere = await rpc(t, ikejaDesk.cookie, 'payments/receipt', { paymentIds })
    expect(elsewhere.status).toBe(404)
    expect(await auditFor(t, k.orgId, 'payment.receipt_printed')).toHaveLength(2)
  })
})
