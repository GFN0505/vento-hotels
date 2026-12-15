import { describe, expect, it } from 'vitest'
import { plain, requisitionBadge, transferBadge } from './format'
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
