import type { PaymentOptions, PaymentRequestView } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  copiedDetails,
  countdown,
  feeLines,
  paidSummary,
  spacedAccount,
  stateWords,
  waitingCardLine,
} from './format'

const paystack: NonNullable<PaymentOptions['paystack']> = {
  mode: 'live',
  demo: false,
  businessName: 'Kora Hospitality Ltd',
  feePayer: 'guest',
  rate: { percent: '1.5', flat: '100.00', flatWaivedBelow: '2500.00', cap: '2000.00' },
  minimum: '100.00',
  blocked: null,
}

const request = (patch: Partial<PaymentRequestView> = {}): PaymentRequestView => ({
  id: '01a22897-0000-7000-8000-000000000001',
  propertyId: 'p',
  folioId: 'f',
  stayId: 's',
  letter: 'A',
  kind: 'transfer',
  status: 'waiting',
  applied: '299900.00',
  guestFee: '2000.00',
  gross: '301900.00',
  feePayer: 'guest',
  expiresAt: '2026-11-25T13:32:00.000Z',
  account: { number: '9912345678', bank: 'Paystack-Titan', name: 'Kora Hospitality Ltd' },
  checkoutUrl: null,
  qrSvg: null,
  askedByName: 'Chiamaka Eze',
  askedAt: '2026-11-25T13:02:00.000Z',
  stoppedByName: null,
  stoppedAt: null,
  payment: null,
  checkFrom: '2026-11-25T13:04:00.000Z',
  demo: false,
  hotelName: 'Kora Victoria Island',
  roomNumber: '302',
  timeZone: 'Africa/Lagos',
  balance: '299900.00',
  stayLeft: '299900.00',
  ...patch,
})

describe('Paystack at the desk', () => {
  it('shows the fee and what the guest pays before anything is made', () => {
    expect(feeLines(paystack, '299900.00', 'transfer')).toMatchObject({
      fee: 'Paystack fee ₦2,000.00 · paid by the guest',
      pays: 'Guest transfers ₦301,900.00',
    })
    expect(feeLines(paystack, '14500.00', 'card')?.pays).toBe('Guest pays ₦14,822.34')
    expect(feeLines({ ...paystack, feePayer: 'hotel' }, '299900.00', 'transfer')?.fee).toBe(
      'Paystack fee about ₦2,000.00 · paid by the hotel',
    )
    expect(feeLines(paystack, 'abc', 'card')).toBeNull()
  })

  it('counts down and spaces the account number', () => {
    const at = new Date('2026-11-25T13:02:02.000Z').getTime()
    expect(countdown('2026-11-25T13:32:00.000Z', at)).toBe('29:58')
    expect(countdown('2026-11-25T13:00:00.000Z', at)).toBe('0:00')
    expect(spacedAccount('9912345678')).toBe('9912 345 678')
  })

  it("words every state as the spec's copy", () => {
    expect(copiedDetails(request())).toBe(
      'Kora Victoria Island · transfer exactly ₦301,900.00 to 9912345678, Paystack-Titan, Kora Hospitality Ltd. For this payment only, until 14:32.',
    )
    expect(waitingCardLine(request())).toBe(
      'Waiting for ₦301,900.00 · Paystack transfer · asked by Chiamaka Eze at 14:02 · expires 14:32',
    )
    expect(stateWords(request())).toBe('Waiting for the transfer…')
    expect(stateWords(request({ status: 'expired' }))).toBe(
      'No transfer received by 14:32. If the guest paid late, Vento records it when Paystack confirms.',
    )
    expect(
      stateWords(
        request({
          status: 'paid',
          stayLeft: '0.00',
          payment: {
            id: 'x',
            applied: '299900.00',
            received: '301900.00',
            differed: false,
            late: false,
          },
        }),
      ),
    ).toBe('₦299,900.00 received · Confirmed by Paystack. Stay paid in full')
  })

  // Bug report P1-1: ₦100,000 asked on a ₦230,000 stay, the guest sent ₦99,724.00 of ₦101,624.37.
  // The folio balance is ₦0.00 (no nights posted yet); the stay still owes ₦131,871.86.
  const paid = (received: string, applied: string, stayLeft: string, differed = true) =>
    request({
      status: 'paid',
      applied: '100000.00',
      guestFee: '1624.37',
      gross: '101624.37',
      balance: '0.00',
      stayLeft,
      payment: { id: 'x', applied, received, differed, late: false },
    })

  it('warns when the guest paid less, with the shortfall and what the stay still owes', () => {
    const under = paid('99724.00', '98128.14', '131871.86')
    expect(paidSummary(under)).toEqual({
      tone: 'short',
      headline: 'Paystack received ₦99,724.00, not ₦101,624.37',
      lines: [
        '₦98,128.14 credited after the Paystack fee',
        '₦1,871.86 short of the ₦100,000.00 asked',
        '₦131,871.86 left to pay on the stay',
      ],
    })
    expect(stateWords(under)).not.toContain('Balance')
    expect(stateWords(under)).toContain('₦131,871.86 left to pay on the stay')
  })

  it('says when the guest paid more, and the credit once the stay is covered', () => {
    expect(paidSummary(paid('103000.00', '101356.00', '128644.00'))).toEqual({
      tone: 'over',
      headline: 'Paystack received ₦103,000.00, more than ₦101,624.37',
      lines: [
        '₦101,356.00 credited after the Paystack fee',
        '₦1,356.00 more than the ₦100,000.00 asked',
        '₦128,644.00 left to pay on the stay',
      ],
    })
    expect(paidSummary(paid('103000.00', '101356.00', '-1356.00')).lines.at(-1)).toBe(
      'Stay paid in full · ₦1,356.00 in credit',
    )
  })

  it('confirms an exact payment with what the stay still owes', () => {
    expect(paidSummary(paid('101624.37', '100000.00', '130000.00', false))).toEqual({
      tone: 'ok',
      headline: '₦100,000.00 received · Confirmed by Paystack',
      lines: ['₦130,000.00 left to pay on the stay'],
    })
    expect(paidSummary(paid('101624.37', '100000.00', '0.00', false)).lines).toEqual([
      'Stay paid in full',
    ])
  })
})
