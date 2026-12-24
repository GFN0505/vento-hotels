import type { PaymentOptions } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { waitingPayments } from '../../offline/outbox-rules'
import {
  balanceText,
  cardFallback,
  type Line,
  linesFigures,
  takeLabel,
  tendersOf,
  withoutCard,
} from './format'

const options = {
  hotel: { id: 'h', name: 'Kora Victoria Island', businessDate: '2026-11-25' },
  shift: { id: 's', number: 1, drawerName: 'Desk 1' },
  shiftElsewhere: null,
  cash: { on: true, foreign: ['USD'] },
  transfer: { on: true, accounts: [] },
  pos: { on: true, terminals: [{ id: 't', label: 'Moniepoint · Desk 1', atMyDrawer: true }] },
  fx: [{ currency: 'USD', cbn: { rate: '1620', date: '2026-11-25', ageDays: 0 }, market: null }],
  paystack: null,
} as PaymentOptions

const line = (patch: Partial<Line>): Line => ({
  id: crypto.randomUUID(),
  tender: 'cash',
  amount: '',
  reference: '',
  terminalId: 't',
  tendered: '',
  sender: '',
  market: false,
  marketReason: '',
  manual: false,
  ...patch,
})

describe('the payment dialog', () => {
  it('gives change in naira for foreign cash over the balance once chosen, and names what it takes', () => {
    // Round 2 N1: asked first, as naira is; the extra is flagged until Give change or Keep as credit.
    const asked = linesFigures([line({ tender: 'cash_USD', amount: '10' })], options, '14500')
    expect(asked[0]).toMatchObject({
      appliedNgn: '16200.00',
      changeNgn: '0.00',
      excessNgn: '1700.00',
    })
    const lines = [line({ tender: 'cash_USD', amount: '10', change: '1700.00' })]
    const figures = linesFigures(lines, options, '14500')
    expect(figures[0]).toMatchObject({
      appliedNgn: '14500.00',
      changeNgn: '1700.00',
      worthNgn: '16200.00',
      excessNgn: '0.00',
    })
    expect(takeLabel(lines, figures)).toBe('Take $10.00 · give ₦1,700.00 change')
  })

  it('applies split lines against what is still owed', () => {
    const lines = [
      line({ tender: 'cash_USD', amount: '40' }),
      line({ tender: 'pos_terminal', amount: '27687.50' }),
    ]
    const figures = linesFigures(lines, options, '92487.50')
    expect(figures.map((f) => f.appliedNgn)).toEqual(['64800.00', '27687.50'])
    expect(takeLabel(lines, figures)).toBe('Take $40.00 + ₦27,687.50')
  })

  it('shows change from what was tendered for naira cash', () => {
    const figures = linesFigures([line({ amount: '14500', tendered: '20000' })], options, '14500')
    expect(figures[0]?.changeNgn).toBe('5500.00')
  })

  it('words a balance', () => {
    expect(balanceText('-38000')).toEqual({ tone: 'credit', text: 'Credit ₦38,000.00' })
    expect(balanceText('0.00').text).toBe('Settled')
  })

  it("counts this device's payments still waiting for a shift", () => {
    const waiting = { kind: 'payments.take', state: 'waiting', shiftId: 's' } as never
    const other = { kind: 'payments.take', state: 'waiting', shiftId: 'x' } as never
    expect(waitingPayments([waiting, other, waiting], 's')).toBe(2)
  })
})

describe('Card through Paystack, offline', () => {
  const paystack = {
    ...options,
    paystack: {
      mode: 'live',
      demo: false,
      businessName: 'Kora Hospitality Ltd',
      feePayer: 'guest',
      rate: { percent: '1.5', flat: '100.00', flatWaivedBelow: '2500.00', cap: '2000.00' },
      minimum: '100.00',
      blocked: null,
    },
  } as PaymentOptions

  it('offers Card only online', () => {
    expect(tendersOf(paystack, true)).toContain('card')
    expect(tendersOf(paystack, false)).not.toContain('card')
  })

  it('moves a Card line to the POS terminal, else a transfer with its reference, else cash', () => {
    const [moved] = withoutCard([line({ tender: 'card', amount: '14500' })], paystack)
    expect(moved).toMatchObject({ tender: 'pos_terminal', manual: true, amount: '14500' })
    const noPos = { ...paystack, pos: { on: false, terminals: [] } } as PaymentOptions
    expect(cardFallback(noPos)).toEqual({ tender: 'bank_transfer', manual: true })
    const noTransfer = { ...noPos, transfer: { on: false, accounts: [] } } as PaymentOptions
    expect(cardFallback(noTransfer)).toEqual({ tender: 'cash', manual: true })
  })
})
