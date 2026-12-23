// Fix brief brick 1 (D1, D2, D3, D17/D57, D18, D23; steps-to-cut 4): the payment lines' rules.
import type { PaymentOptions } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  afterWords,
  amountFor,
  balanceText,
  dialogSubtitle,
  farAbove,
  type Line,
  leftFor,
  linesFigures,
  priceProblem,
  takeLabel,
} from './format'
import { firstProblem, lineProblems, linesProblems, nextLine, toInput } from './line-model'

const options = {
  hotel: { id: 'h', name: 'Kora Victoria Island', businessDate: '2026-12-23' },
  shift: { id: 's', number: 1, drawerName: 'Desk 1' },
  shiftElsewhere: null,
  cash: { on: true, foreign: ['USD', 'GBP'] },
  transfer: { on: true, accounts: [] },
  pos: { on: true, terminals: [{ id: 't', label: 'Moniepoint · Desk 1', atMyDrawer: true }] },
  fx: [
    { currency: 'USD', cbn: { rate: '1620', date: '2026-12-23', ageDays: 0 }, market: null },
    { currency: 'GBP', cbn: { rate: '2050', date: '2026-12-23', ageDays: 0 }, market: null },
  ],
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

const problemsOf = (lines: Line[], owed: string) => linesProblems(lines, options, owed, owed, true)

describe('switching currency (D1)', () => {
  it('converts what is owed at the day’s CBN rate, never relabels the naira figure', () => {
    expect(amountFor('cash_USD', '140000.00', options)).toBe('86.42')
    expect(amountFor('cash_GBP', '140000.00', options)).toBe('68.30')
    expect(amountFor('cash', '140000.00', options)).toBe('140000.00')
    expect(amountFor('cash_EUR', '140000.00', options)).toBe('')
    expect(amountFor('cash_USD', '0.00', options)).toBe('')
  })

  it('asks before giving far more change than is owed ($140,000 typed for ₦140,000)', () => {
    const typo = line({ tender: 'cash_USD', amount: '140000' })
    const [f] = linesFigures([typo], options, '140000.00')
    expect(f).toMatchObject({ worthNgn: '226800000.00', changeNgn: '226660000.00' })
    expect(f && farAbove(f)).toBe(true)
    expect(problemsOf([typo], '140000.00')[typo.id]?.amount).toBe(
      'Check the amount, or confirm the change to give.',
    )
    const confirmed = { ...typo, bigChange: '226660000.00' }
    expect(problemsOf([confirmed], '140000.00')[confirmed.id]).toEqual({})
  })
})

describe('cash tendered and over the balance (D2, D3)', () => {
  it('puts an error on Tendered when less was handed over than is taken', () => {
    const short = line({ amount: '140000', tendered: '100000' })
    expect(problemsOf([short], '140000.00')[short.id]).toEqual({
      tendered: "That's less than ₦140,000.00. Enter what the guest handed over.",
    })
  })

  it('treats cash above the balance as change when Tendered is filled', () => {
    const over = line({ amount: '200000', tendered: '200000' })
    const figures = linesFigures([over], options, '140000.00')
    expect(figures[0]).toMatchObject({ appliedNgn: '140000.00', changeNgn: '60000.00' })
    expect(problemsOf([over], '140000.00')[over.id]).toEqual({})
    expect(toInput([over], figures)[0]?.amount).toBe('140000.00')
    expect(takeLabel([over], figures)).toBe('Take ₦140,000.00 · give ₦60,000.00 change')
  })

  it('asks before keeping cash over the balance as credit, and keeps it once confirmed', () => {
    const over = line({ amount: '200000' })
    expect(problemsOf([over], '140000.00')[over.id]?.amount).toBe(
      'Give the extra back as change, or keep it as credit.',
    )
    const kept = { ...over, credit: '60000.00' }
    expect(problemsOf([kept], '140000.00')[kept.id]).toEqual({})
    // A changed amount asks again.
    const changed = { ...kept, amount: '210000' }
    expect(problemsOf([changed], '140000.00')[changed.id]?.amount).toBeDefined()
  })

  it('asks the same for POS over the balance, and never for an advance with nothing owed', () => {
    const pos = line({ tender: 'pos_terminal', amount: '150000', reference: '412038877195' })
    expect(problemsOf([pos], '140000.00')[pos.id]?.amount).toBe(
      'Lower the amount, or keep the extra as credit.',
    )
    const advance = line({ amount: '30000' })
    expect(problemsOf([advance], '0.00')[advance.id]).toEqual({})
  })
})

describe('every problem on its own field, all at once (D18)', () => {
  it('puts a short RRN on the RRN, beside an amount problem', () => {
    const pos = line({ tender: 'pos_terminal', amount: '', reference: '4120' })
    const found = problemsOf([pos], '140000.00')
    expect(found[pos.id]).toEqual({
      amount: 'Enter an amount above ₦0.00.',
      reference: 'Enter the 12-digit RRN from the slip.',
    })
    expect(firstProblem(found)).toBe('Enter an amount above ₦0.00.')
  })

  it('names the market rate reason on its field', () => {
    const fx = line({ tender: 'cash_USD', amount: '10', market: true })
    expect(lineProblems(fx, undefined).marketReason).toBe('Say why the market rate is used.')
  })
})

describe('a second method (steps-to-cut 4)', () => {
  it('starts with what the first leaves owed, in its own currency', () => {
    const first = line({ amount: '100000' })
    expect(leftFor([first], options, '140000.00')).toBe('40000.00')
    expect(nextLine([first], options, '140000.00', true).amount).toBe('40000.00')
    expect(leftFor([line({ amount: '150000', credit: '10000.00' })], options, '140000.00')).toBe(
      '0.00',
    )
  })
})

describe('the dialog’s words (D17, D57)', () => {
  it('says deposit due and the stay left, never "settled", for a deposit', () => {
    expect(dialogSubtitle('0.00', '280000.00', { due: '140000.00', stayLeft: '280000.00' })).toBe(
      'deposit due ₦140,000.00 · ₦280,000.00 left on the stay',
    )
    expect(afterWords('140000.00', true)).toBe('₦140,000.00 left on the stay')
    expect(afterWords('-60000.00', false)).toBe('Credit after ₦60,000.00')
    expect(dialogSubtitle('0.00', '0.00')).toBe('nothing owed')
  })

  it('reads an empty folio as Nothing posted, not Settled', () => {
    expect(balanceText('0.00', { charges: '0.00', payments: '0.00' }).text).toBe('Nothing posted')
    expect(balanceText('0.00', { charges: '5000.00', payments: '5000.00' }).text).toBe('Settled')
  })
})

describe('Post charge price (D23)', () => {
  it('says what is wrong with a zero, negative or malformed price', () => {
    expect(priceProblem('-500')).toBe("A charge can't be negative. Enter the price above ₦0.00.")
    expect(priceProblem('0')).toBe('Enter a price above ₦0.00.')
    expect(priceProblem('15000.505')).toBe('Enter the price with up to 2 decimal places.')
    expect(priceProblem('15,000')).toBeUndefined()
  })
})
