import type { Feature, Permission } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { canOpenPage, PAGES, splitNote } from './page-link-model'

const who = (permissions: Permission[], features: Feature[]) => ({
  can: (p: Permission) => permissions.includes(p),
  has: (f: Feature) => features.includes(f),
})

describe('links in notes', () => {
  it("links the page's name inside the note and keeps the words around it", () => {
    expect(splitNote('Refund it from Cash › Deposits held.', PAGES.deposits.label)).toEqual([
      'Refund it from ',
      '.',
    ])
    expect(splitNote('Nothing is left to refund.', PAGES.deposits.label)).toBeUndefined()
  })

  it('links only for someone who can make the change, with the module switched on', () => {
    expect(canOpenPage('payments', who(['finance.setup'], ['front_desk']))).toBe(true)
    expect(canOpenPage('payments', who(['payment.take'], ['front_desk']))).toBe(false)
    expect(canOpenPage('outlets', who(['pos.setup'], ['front_desk']))).toBe(false)
    expect(canOpenPage('members', who(['setup.manage'], []))).toBe(true)
  })
})
