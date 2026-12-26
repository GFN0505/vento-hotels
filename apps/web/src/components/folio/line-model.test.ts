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
import {
  addsUpTo,
  excessUndecided,
  firstAmount,
  firstProblem,
  lineProblems,
  linesProblems,
  nextLine,
  toInput,
} from './line-model'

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
    expect(amountFor('cash_USD', '140000.00', options)).toBe('87.00')
    expect(amountFor('cash_GBP', '140000.00', options)).toBe('69.00')
    expect(amountFor('cash', '140000.00', options)).toBe('140000.00')
    expect(amountFor('cash_EUR', '140000.00', options)).toBe('')
    expect(amountFor('cash_USD', '0.00', options)).toBe('')
  })

  it('asks before giving far more change than is owed ($140,000 typed for ₦140,000)', () => {
    const typo = line({ tender: 'cash_USD', amount: '140000' })
    const [f] = linesFigures([typo], options, '140000.00')
    expect(f).toMatchObject({ worthNgn: '226800000.00', excessNgn: '226660000.00' })
    expect(problemsOf([typo], '140000.00')[typo.id]?.amount).toBe(
      'Give the extra back as change, or keep it as credit.',
    )
    // Give change (the button names ₦226,660,000.00) confirms the change it gives.
    const given = { ...typo, change: '226660000.00' }
    const [g] = linesFigures([given], options, '140000.00')
    expect(g).toMatchObject({ appliedNgn: '140000.00', changeNgn: '226660000.00' })
    expect(g && farAbove(g)).toBe(true)
    expect(problemsOf([given], '140000.00')[given.id]?.amount).toBe(
      'Check the amount, or confirm the change to give.',
    )
    const confirmed = { ...given, bigChange: '226660000.00' }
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

// Round 2 N1: one amount due (with a night still to post: ₦560,000 on a ₦420,000 balance) for the
// header, the first line, the overpayment note and the footer, and the same choice in every currency.
describe('one amount due, the same overpayment choice in every currency (N1)', () => {
  const balance = '420000.00'
  const due = '560000.00'
  const over = (l: Line) => linesProblems([l], options, balance, due, true)[l.id]?.amount

  it('says the amount due and the night still to post in the header and footer', () => {
    expect(dialogSubtitle(balance, due, undefined, 1)).toBe(
      '₦560,000.00 due at check-out, incl. 1 night still to post',
    )
    expect(dialogSubtitle(balance, '700000.00', undefined, 2)).toBe(
      '₦700,000.00 due at check-out, incl. 2 nights still to post',
    )
    expect(dialogSubtitle(balance, balance)).toBe('balance ₦420,000.00')
    const [f] = linesFigures([line({ amount: '560000' })], options, balance, due)
    expect(f).toMatchObject({ appliedNgn: '560000.00', excessNgn: '0.00' })
    expect(afterWords('0.00', false, true)).toBe('Left to pay ₦0.00')
    expect(afterWords('-40000.00', false, true)).toBe('Credit after ₦40,000.00')
  })

  it('measures naira, US$ and £ cash over the amount due alike, and asks before change or credit', () => {
    const naira = line({ amount: '600000' })
    const usd = line({ tender: 'cash_USD', amount: '400' }) // ₦648,000 at ₦1,620
    const gbp = line({ tender: 'cash_GBP', amount: '300' }) // ₦615,000 at ₦2,050
    const excess = [naira, usd, gbp].map(
      (l) => linesFigures([l], options, balance, due)[0]?.excessNgn,
    )
    expect(excess).toEqual(['40000.00', '88000.00', '55000.00'])
    for (const l of [naira, usd, gbp]) {
      expect(over(l)).toBe('Give the extra back as change, or keep it as credit.')
    }
  })

  it('leaves the extra undecided in the footer until change or credit is chosen', () => {
    const open = (l: Line) =>
      excessUndecided([l], linesFigures([l], options, balance, due), options, true)
    expect(open(line({ amount: '600000' }))).toBe(true)
    expect(afterWords('-40000.00', false, true, true)).toBe('₦40,000.00 extra, not decided yet')
    expect(open(line({ amount: '600000', credit: '40000.00' }))).toBe(false)
    expect(open(line({ tender: 'cash_USD', amount: '400', change: '88000.00' }))).toBe(false)
    expect(open(line({ amount: '560000' }))).toBe(false)
  })

  it('gives foreign change against the amount due, never the posted balance, once chosen', () => {
    const usd = line({ tender: 'cash_USD', amount: '400', change: '88000.00' })
    const figures = linesFigures([usd], options, balance, due)
    expect(figures[0]).toMatchObject({ appliedNgn: '560000.00', changeNgn: '88000.00' })
    expect(over(usd)).toBeUndefined()
    expect(toInput([usd], figures)[0]).toMatchObject({ currency: 'USD', coverNgn: '560000.00' })
  })

  it('keeps foreign cash over the amount due as credit only when chosen', () => {
    const kept = line({ tender: 'cash_GBP', amount: '300', credit: '55000.00' })
    const figures = linesFigures([kept], options, balance, due)
    expect(figures[0]).toMatchObject({ appliedNgn: '615000.00', changeNgn: '0.00' })
    expect(over(kept)).toBeUndefined()
    const input = toInput([kept], figures)[0]
    expect(input).toMatchObject({ keepAsCredit: true })
    expect(input?.coverNgn).toBeUndefined()
    // Give change sends no credit flag: the server can't make credit from it.
    const usd = line({ tender: 'cash_USD', amount: '400', change: '88000.00' })
    expect(
      toInput([usd], linesFigures([usd], options, balance, due))[0]?.keepAsCredit,
    ).toBeUndefined()
  })

  it('rounds the converted default up to a whole note, the extra given back as naira change', () => {
    // Bug report P3-1: ₦560,000 ÷ 1,620 = $345.679…, shown as $346: ₦520.00 over, given back
    // without asking, and said on the line ("Change to give ₦520.00").
    const usd = line({ tender: 'cash_USD', amount: amountFor('cash_USD', due, options) })
    expect(usd.amount).toBe('346.00')
    const figures = linesFigures([usd], options, balance, due)
    expect(figures[0]).toMatchObject({
      appliedNgn: '560000.00',
      changeNgn: '520.00',
      excessNgn: '0.00',
    })
    expect(over(usd)).toBeUndefined()
    expect(takeLabel([usd], figures)).toBe('Take $346.00 · give ₦520.00 change')
  })

  it('still asks when the foreign cash is a whole note or more over what is due', () => {
    const usd = line({ tender: 'cash_USD', amount: '347' }) // ₦562,140: ₦2,140 over, above $1
    expect(over(usd)).toBe('Give the extra back as change, or keep it as credit.')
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

// Retest R-2: ₦1,000.00 by POS on a deposit with ₦1,872.26 due and ₦217,872.26 left on the stay;
// Add method filled in ₦216,872.26, the whole stay, not the ₦872.26 left of the deposit.
describe('a second method on a deposit', () => {
  it('fills in what is left of the deposit due, not the stay', () => {
    const target = addsUpTo({ due: '1872.26', stayLeft: '217872.26' }, '217872.26')
    expect(target).toBe('1872.26')
    const first = line({ tender: 'pos_terminal', amount: '1000' })
    expect(nextLine([first], options, target, true).amount).toBe('872.26')
  })

  it('fills in the stay once the deposit is met, and the balance on a plain payment', () => {
    expect(addsUpTo({ due: '0.00', stayLeft: '217872.26' }, '217872.26')).toBe('217872.26')
    expect(addsUpTo(undefined, '140000.00')).toBe('140000.00')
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

// Owner, 26 Dec 2026: Take deposit on a booking with no deposit due crashed the page.
describe('the first line’s amount', () => {
  it('is empty when nothing is suggested, never an error', () => {
    expect(firstAmount('')).toBe('')
    expect(firstAmount('0.00')).toBe('')
    expect(firstAmount('140000')).toBe('140000.00')
  })
})

describe('Take deposit’s subtitle', () => {
  it('says no deposit is due when the plan asks none, not that it is paid', () => {
    expect(
      dialogSubtitle('0.00', '280000.00', { due: '0.00', stayLeft: '280000.00', none: true }),
    ).toBe('no deposit due · ₦280,000.00 left on the stay')
    expect(dialogSubtitle('0.00', '140000.00', { due: '0.00', stayLeft: '140000.00' })).toBe(
      'deposit paid · ₦140,000.00 left on the stay',
    )
  })
})
