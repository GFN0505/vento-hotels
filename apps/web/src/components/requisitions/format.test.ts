import { describe, expect, it } from 'vitest'
import { plain, raisedByYouLine, requisitionBadge, stockWords, transferBadge } from './format'
import { readRequisitionsSearch, readTransfersSearch } from './search'

describe('requisition and transfer words', () => {
  it('reads statuses as the storekeeper says them', () => {
    expect(requisitionBadge('submitted').label).toBe('To approve')
    expect(requisitionBadge('approved').label).toBe('To issue')
    expect(transferBadge('sent', '0.000')).toEqual({ label: 'On the way', tone: 'blue' })
    expect(transferBadge('received', '2.000')).toEqual({
      label: 'Received · 2 short',
      tone: 'amber',
    })
    expect(transferBadge('received', '0.000').label).toBe('Received')
    expect(plain('46.000')).toBe('46')
  })

  it('keeps only known filters and pages from the address', () => {
    expect(readRequisitionsSearch({ status: 'approved', page: '2' })).toEqual({
      status: 'approved',
      page: 2,
    })
    expect(readRequisitionsSearch({ status: 'nope', page: '0' })).toEqual({})
    expect(readTransfersSearch({ filter: 'to_receive' })).toEqual({ filter: 'to_receive' })
  })
})

// D35/D37 (stage-6 test fixes).
describe('stock and raiser lines', () => {
  it('shows on hand to those who see it, and only "more than the store has" to the blind', () => {
    expect(stockWords({ onHand: '12.000', short: false }, 'kg', 'Kitchen store')).toEqual({
      text: '12 kg on hand',
      short: false,
    })
    expect(stockWords({ onHand: '3.500', short: true }, 'kg', 'Kitchen store')).toEqual({
      text: 'More than the Kitchen store has: 3.5 kg on hand.',
      short: true,
    })
    expect(stockWords({ onHand: null, short: true }, 'kg', 'Kitchen store')).toEqual({
      text: 'More than the Kitchen store has.',
      short: true,
    })
    expect(stockWords({ onHand: null, short: false }, 'kg', 'Kitchen store')).toBeUndefined()
  })

  it('says units in the plural, as purchase orders do (round 2, N4)', () => {
    expect(stockWords({ onHand: '20.000', short: true }, 'crate', 'Kitchen store')?.text).toBe(
      'More than the Kitchen store has: 20 crates on hand.',
    )
    expect(stockWords({ onHand: '1.000', short: false }, 'bag', 'Kitchen store')?.text).toBe(
      '1 bag on hand',
    )
  })

  it('tells the raiser someone else approves and issues it', () => {
    const can = { approve: false, issue: false }
    expect(raisedByYouLine({ raisedByMe: true, status: 'submitted', can })).toMatch(
      /^Raised by you, so someone else approves it/,
    )
    expect(raisedByYouLine({ raisedByMe: true, status: 'approved', can })).toBe(
      'Raised by you, so someone else issues it.',
    )
    expect(raisedByYouLine({ raisedByMe: false, status: 'submitted', can })).toBeNull()
    expect(
      raisedByYouLine({ raisedByMe: true, status: 'submitted', can: { ...can, approve: true } }),
    ).toBeNull()
  })
})
