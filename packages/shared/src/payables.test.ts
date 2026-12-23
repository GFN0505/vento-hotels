// D43 (stage-6 test fixes): one supplier's invoice numbers are the same whatever the capitals and
// spaces, so "INV 2041" and "inv2041" are one bill; other characters still count.
import { describe, expect, it } from 'vitest'
import { invoiceNumberKey } from './payables.ts'

describe('invoiceNumberKey', () => {
  it('ignores capitals and spaces, not hyphens', () => {
    expect(invoiceNumberKey(' INV 2041 ')).toBe(invoiceNumberKey('inv2041'))
    expect(invoiceNumberKey('INV-2041')).toBe(invoiceNumberKey('inv - 2041'))
    expect(invoiceNumberKey('INV-2041')).not.toBe(invoiceNumberKey('INV2041'))
  })
})
