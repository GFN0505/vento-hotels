// The cancel dialog's money (bug report P2-12): endQuote says what was received on the booking, how
// much of it is a transfer not yet confirmed in the bank, and whether the penalty is paid from it.
// Kora Victoria Island on 25 Nov 2026: arrivals from 26 Nov are past their free cancellation.
import { addDays, newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  folioOf,
  type KoraFolios,
  koraFolios,
  nextRrn,
  openShift,
  take,
} from '../../folios/testing.ts'
import { createTestApp } from '../../test/harness.ts'
import { DAY } from '../testing.ts'
import { bookStay, cancel, detailOf, endQuote } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('cancel dialog money', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: KoraFolios

  beforeAll(async () => {
    k = await koraFolios(t)
    await openShift(t, k, k.frontDesk)
  })

  const book = () =>
    bookStay(t, k.frontDesk.cookie, k.vi.id, {
      roomTypeId: k.types.exk.id,
      ratePlanId: k.bar.id,
      arrival: addDays(DAY, 1),
      departure: addDays(DAY, 3),
    })

  it('names what was received, the unconfirmed transfer in it, and that the penalty is paid from it', async () => {
    const b = await book()
    const paid = await take(t, k.frontDesk, b.stay.id, [
      {
        method: 'pos_terminal',
        amount: '1000',
        posTerminalId: k.terminal.id,
        reference: nextRrn(),
      },
      {
        method: 'bank_transfer',
        amount: '50000',
        reference: `100004${newId().slice(-8).replace(/-/g, '0')}`,
      },
    ])
    expect(paid.status).toBe(200)
    // The deposit is on the reservation's Activity with its amount and method (bug report P3-4).
    const titles = (await detailOf(t, k.frontDesk.cookie, b.id)).activity.map((a) => a.title)
    expect(titles).toEqual(
      expect.arrayContaining([
        'Deposit ₦1,000.00 · POS terminal',
        'Deposit ₦50,000.00 · Bank transfer',
      ]),
    )
    const quoted = await endQuote(t, k.frontDesk.cookie, b.id, 'cancel')
    expect(quoted.data.penalty).not.toBeNull()
    expect(quoted.data.money).toEqual({
      received: '51000.00',
      charges: '0.00',
      unconfirmed: '50000.00',
      penaltyFromCredit: true,
    })
    // What the dialog promised is what cancelling does: the penalty is paid from the money and the
    // rest stays on the folio as a credit.
    expect((await cancel(t, k.frontDesk.cookie, b.id)).status).toBe(200)
    const penalty = quoted.data.penalty?.amount ?? '0'
    const folio = await folioOf(t, k.gm, b.stay.id)
    expect(folio.data.folios[0]?.balance).toBe((Number(penalty) - 51000).toFixed(2))
  })

  it('says nothing was received on an unpaid booking', async () => {
    const b = await book()
    const quoted = await endQuote(t, k.frontDesk.cookie, b.id, 'no_show')
    expect(quoted.data.money).toMatchObject({ received: '0.00', unconfirmed: '0.00' })
  })
})
