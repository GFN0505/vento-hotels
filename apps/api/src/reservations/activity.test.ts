// The reservation's Activity in plain words (bug report P3-4): check-in and registration events
// never show their codes, and payments and deposits read with their amount and method.
import { describe, expect, it } from 'vitest'
import { activityLine } from './detail.ts'

const line = (action: string, after: Record<string, unknown> = {}, reason: string | null = null) =>
  activityLine({ action, reason, after })

describe('reservation activity lines', () => {
  it('names check-in, registration and a skipped ID photo in words', () => {
    expect(line('stay.checked_in', { room: { number: '703' }, walkIn: true })).toEqual({
      title: 'Checked in to Room 703',
      detail: 'Walk-in',
    })
    expect(line('guest.registration_captured', { lead: true }).title).toBe('Registration recorded')
    expect(line('guest.id_document_skipped', {}, 'Guest has no ID with them')).toEqual({
      title: 'ID photo skipped',
      detail: '“Guest has no ID with them”',
    })
  })

  it('reads a deposit with its amount, method and masked reference', () => {
    expect(
      line('payment.taken', {
        deposit: true,
        method: 'bank_transfer',
        amount: '50000.00',
        amountNgn: '50000.00',
        currency: 'NGN',
        reference: 'TESTRE…0001',
      }),
    ).toEqual({ title: 'Deposit ₦50,000.00 · Bank transfer', detail: 'Ref TESTRE…0001' })
  })

  it('reads a Paystack payment as what reached the folio, without the guest fee', () => {
    expect(
      line('payment.taken', {
        deposit: false,
        method: 'paystack',
        channel: 'bank_transfer',
        gross: '57084.00',
        applied: '56127.74',
        reference: 'vh_01a…fd43',
      }).title,
    ).toBe('Payment ₦56,127.74 · Paystack (bank transfer)')
  })

  it('reads a refund and a transfer confirmed in the bank', () => {
    expect(
      line('payment.refunded', { amount: '140000.00', method: 'cash' }, 'Trip cancelled'),
    ).toEqual({
      title: 'Refund ₦140,000.00 · Cash',
      detail: '“Trip cancelled”',
    })
    expect(
      line('payment.transfer_confirmed', { amount: '50000.00', confirmedBy: 'Ngozi' }).title,
    ).toBe('Transfer ₦50,000.00 confirmed in the bank')
  })

  it('never shows a raw code for an event it has no words for', () => {
    expect(line('stay.something_new').title).toBe('Something new')
  })
})
