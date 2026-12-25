import { describe, expect, it } from 'vitest'
import { methodsSplit, methodsWords, takenWords } from './methods'

type P = Parameters<typeof methodsWords>[0][number]
const pay = (method: P['method'], amountNgn: string, patch: Partial<P> = {}): P => ({
  method,
  direction: 'in',
  amountNgn,
  changeNgn: '0.00',
  terminalLabel: method === 'pos_terminal' ? 'Moniepoint · Desk 1' : null,
  voided: false,
  ...patch,
})

// Bug report P1-4: a split read as its first method only.
describe('how a payment of one or more methods reads', () => {
  it('names one method as before', () => {
    expect(takenWords([pay('pos_terminal', '15000.00')])).toBe(
      '₦15,000.00 taken · POS · Moniepoint · Desk 1',
    )
    expect(takenWords([pay('cash', '15000.00')])).toBe('₦15,000.00 taken · cash')
    expect(methodsWords([pay('paystack', '230000.00')])).toBe('₦230,000.00 · Paystack')
  })

  it('gives each method its own amount for two and three methods', () => {
    expect(takenWords([pay('pos_terminal', '10000.00'), pay('cash', '5000.00')])).toBe(
      '₦15,000.00 taken · ₦10,000.00 POS + ₦5,000.00 cash',
    )
    expect(methodsWords([pay('paystack', '98128.14'), pay('pos_terminal', '131871.86')])).toBe(
      '₦230,000.00 · ₦98,128.14 Paystack + ₦131,871.86 POS',
    )
    // The Deposit card: "Received ₦230,000.00 · ₦98,128.14 Paystack + ₦131,871.86 POS".
    expect(methodsSplit([pay('paystack', '98128.14'), pay('pos_terminal', '131871.86')])).toBe(
      '₦98,128.14 Paystack + ₦131,871.86 POS',
    )
    expect(methodsSplit([pay('paystack', '230000.00')])).toBe('Paystack')
    expect(
      methodsWords([
        pay('cash', '5000.00'),
        pay('bank_transfer', '20000.00'),
        pay('pos_terminal', '10000.00'),
        pay('cash', '1000.00'),
      ]),
    ).toBe('₦36,000.00 · ₦6,000.00 cash + ₦20,000.00 transfer + ₦10,000.00 POS')
  })

  it('leaves out refunds and voided payments, and says the change', () => {
    expect(
      methodsWords([
        pay('cash', '5000.00'),
        pay('cash', '2000.00', { direction: 'out' }),
        pay('pos_terminal', '9000.00', { voided: true }),
      ]),
    ).toBe('₦5,000.00 · cash')
    expect(takenWords([pay('cash', '15000.00', { changeNgn: '5000.00' })])).toBe(
      '₦15,000.00 taken · cash · ₦5,000.00 change',
    )
  })
})
