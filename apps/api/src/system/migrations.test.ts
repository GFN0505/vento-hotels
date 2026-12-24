import { describe, expect, it } from 'vitest'
import { pendingMigrations } from './migrations.ts'

const entries = [
  { tag: '0001_a', when: 100 },
  { tag: '0002_b', when: 200 },
  { tag: '0003_c', when: 300 },
]

describe('pending migrations', () => {
  it('lists what is newer than the last one applied', () => {
    expect(pendingMigrations(200, entries)).toEqual(['0003_c'])
  })
  it('is empty when up to date, or when the database is ahead (another branch, locally)', () => {
    expect(pendingMigrations(300, entries)).toEqual([])
    expect(pendingMigrations(400, entries)).toEqual([])
  })
  it('lists everything on a database never migrated', () => {
    expect(pendingMigrations(null, entries)).toHaveLength(3)
  })
})
