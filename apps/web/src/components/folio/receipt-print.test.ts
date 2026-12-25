import type { PaymentReceipt, PaymentView } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { receiptHtml } from './receipt-print'

const payment = (patch: Partial<PaymentView>): PaymentView => ({
  id: '0193a000-0000-7000-8000-000000000001',
  method: 'cash',
  direction: 'in',
  currency: 'NGN',
  amount: '15000.00',
  fx: null,
  amountNgn: '15000.00',
  changeNgn: '5000.00',
  terminalLabel: null,
  accountLabel: null,
  reference: null,
  senderName: null,
  guestAccount: null,
  shiftNumber: 1,
  byMemberId: null,
  byName: 'Chiamaka Eze',
  at: '2026-11-25T09:30:00.000Z',
  businessDate: '2026-11-25',
  transfer: null,
  voided: false,
  deposit: false,
  match: null,
  invoice: null,
  paystack: null,
  ...patch,
})

const receipt = (patch: Partial<PaymentReceipt> = {}): PaymentReceipt => ({
  hotel: {
    name: 'Kora Victoria Island',
    address: 'Adeola Odeku St, Victoria Island, Lagos',
    entityName: 'Kora Hospitality Ltd',
    tin: '12345678-0001',
  },
  guestName: 'Daniel Mensah',
  roomNumber: '404',
  reservationNumber: 'VI-2611-0003',
  folioLetter: 'A',
  payments: [
    payment({}),
    payment({
      id: '0193a000-0000-7000-8000-000000000002',
      method: 'pos_terminal',
      amount: '10000.00',
      amountNgn: '10000.00',
      changeNgn: '0.00',
      terminalLabel: 'Moniepoint · Desk 1',
      reference: '412038877195',
    }),
  ],
  total: '25000.00',
  copy: 1,
  businessDate: '2026-11-25',
  printedAt: '2026-11-25T09:31:00.000Z',
  printedBy: 'Chiamaka Eze',
  deviceName: 'FD-VI-01',
  timeZone: 'Africa/Lagos',
  ...patch,
})

const text = (html: string) =>
  html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '\n')

// Bug report P3-9: a receipt for each payment taken at the desk.
describe('the 80mm payment receipt', () => {
  it('lists each method, tendered and change, and the total received', () => {
    const out = text(receiptHtml(receipt()))
    expect(out).toContain('Payment receipt')
    expect(out).toContain('Kora Hospitality Ltd · TIN 12345678-0001')
    expect(out).toContain('Cash · Chiamaka Eze')
    expect(out).toContain('Tendered ₦20,000.00 · ₦5,000.00 change')
    expect(out).toContain('POS terminal · Moniepoint · Desk 1 · RRN 412038877195 · Chiamaka Eze')
    expect(out).toContain('₦25,000.00')
    expect(out).not.toContain('shift 1')
    expect(out).not.toContain('REPRINT')
    expect(out).toContain('not a tax invoice')
  })

  it('marks every later print as a reprint with its copy number', () => {
    expect(text(receiptHtml(receipt({ copy: 2 })))).toContain('REPRINT · copy 2')
  })
})
