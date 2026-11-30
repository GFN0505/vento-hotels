import type { CreditCheck } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { checkedOutToast, creditLine, overLine, settleButton } from './settle-model'

const within: CreditCheck = {
  accountId: '019a0000-0000-7000-8000-000000000001',
  accountName: 'Acme Energy Ltd',
  accountNumber: 'CL-0001',
  limit: '15000000.00',
  owes: '4420000.00',
  inHouse: '0.00',
  thisBill: '390000.00',
  exposure: '4810000.00',
  left: '10190000.00',
  overBy: null,
  status: 'within',
  over: null,
}
const over: CreditCheck = {
  ...within,
  limit: '4500000.00',
  left: '-310000.00',
  overBy: '310000.00',
  status: 'over',
  over: 'ask',
}
const state = { settling: true, reason: '', asked: undefined, roomNumber: '412' }

describe('the Settle step for a company folio', () => {
  it('shows the credit line within the limit', () => {
    expect(creditLine(within)).toBe(
      'Owes ₦4,420,000.00 · in house ₦0.00 · this stay ₦390,000.00 · ₦10,190,000.00 left of ₦15,000,000.00',
    )
    expect(overLine(within)).toBeNull()
    expect(settleButton({ ...state, check: within })).toEqual({
      label: 'Check out Room 412',
      action: 'check_out',
      blocked: null,
    })
  })

  it('blocks over the limit until there is a reason, then asks for approval', () => {
    expect(overLine(over)).toBe(
      "Over Acme Energy Ltd's ₦4,500,000.00 limit by ₦310,000.00 · owes ₦4,420,000.00 · this stay ₦390,000.00",
    )
    expect(settleButton({ ...state, check: over })).toMatchObject({
      label: 'Ask for approval',
      action: 'ask',
      blocked: 'Add a reason for going over the limit.',
    })
    expect(
      settleButton({ ...state, check: over, reason: 'Company confirmed payment' }).blocked,
    ).toBeNull()
  })

  it('waits for the approver, then checks out once approved', () => {
    const asked = { id: 'a', approverName: 'Tunde Bello', status: 'pending' as const }
    expect(settleButton({ ...state, check: over, reason: 'Other', asked })).toMatchObject({
      label: 'Waiting for Tunde Bello',
      action: 'wait',
    })
    expect(
      settleButton({ ...state, check: over, asked: { ...asked, status: 'approved' } }),
    ).toEqual({ label: 'Check out Room 412', action: 'check_out', blocked: null })
  })

  it('lets someone who may exceed the limit settle over it with a reason', () => {
    const exceed = { ...over, over: 'exceed' as const }
    expect(settleButton({ ...state, check: exceed, reason: 'Long-standing account' })).toEqual({
      label: 'Settle over the limit',
      action: 'check_out',
      blocked: null,
    })
  })

  it('checks out as usual when the company folio is paid instead', () => {
    expect(settleButton({ ...state, settling: false, check: over }).label).toBe(
      'Check out Room 412',
    )
  })

  it('names the invoice in the toast', () => {
    expect(
      checkedOutToast({
        guestName: 'Kayode Ajibola',
        roomNumber: '412',
        invoice: { number: 'KHL-000119', accountName: 'Acme Energy Ltd' },
      }),
    ).toBe('Kayode Ajibola checked out of 412 · Invoice KHL-000119 to Acme Energy Ltd')
  })
})
