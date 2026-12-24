import { describe, expect, it } from 'vitest'
import { knownIds } from './known-id'

// Round 2 (N5): a record address without an id is "Page not found".
describe('knownIds', () => {
  it('accepts ids, in either case', () => {
    expect(() => knownIds('019a0000-0000-7000-8000-000000000001')).not.toThrow()
    expect(() => knownIds('019A0000-0000-7000-8000-00000000ABCD')).not.toThrow()
  })
  it('throws not found for anything else', () => {
    for (const value of ['12345', 'inspect']) {
      expect(() => knownIds(value)).toThrow()
    }
    expect(() => knownIds('019a0000-0000-7000-8000-000000000001', 'inspect')).toThrow()
  })
})
