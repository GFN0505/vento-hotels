// Which hotels and dates a tool covers: a name the model gives is looked up only among the hotels
// the person can see, never guessed when it is empty or matches more than one; dates must be days.
import { describe, expect, it } from 'vitest'
import type { Hotel } from '../finance/context.ts'
import { periodOf, ScopeProblem, scopeOf } from './scope.ts'

const hotel = (id: string, name: string): Hotel => ({
  id,
  name,
  stateCode: 'LA',
  businessDate: '2026-12-10',
  live: true,
  archived: false,
  timeZone: 'Africa/Lagos',
  entityId: 'e1',
  entityName: 'Kora Hospitality Ltd',
  pendingEntityId: null,
  pendingEntityFrom: null,
})
const vi = hotel('h1', 'Kora Victoria Island')
const ikeja = hotel('h2', 'Kora Ikeja GRA')
const visible = [ikeja, vi]

const problem = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof ScopeProblem) return error.message
    throw error
  }
  throw new Error('no problem raised')
}

describe('scopeOf', () => {
  it('finds a hotel by its name or a clear part of it', () => {
    expect(scopeOf(visible, null, 'Victoria Island').propertyId).toBe(vi.id)
    expect(scopeOf(visible, null, 'kora ikeja gra').propertyId).toBe(ikeja.id)
    expect(scopeOf(visible, null, null).propertyId).toBeNull()
    expect(scopeOf(visible, vi, null).propertyId).toBe(vi.id)
  })

  it('refuses a name that is only punctuation instead of matching every hotel', () => {
    expect(problem(() => scopeOf(visible, null, '!!!'))).toBe(
      'Name the hotel, or ask about all your hotels.',
    )
  })

  it('lists the matches when more than one hotel fits, so the model asks which', () => {
    expect(problem(() => scopeOf(visible, null, 'Kora'))).toBe(
      'More than one hotel matches: Kora Ikeja GRA, Kora Victoria Island. Ask which one they mean.',
    )
  })

  it("never finds a hotel the person can't see", () => {
    expect(problem(() => scopeOf([vi], null, 'Ikeja'))).toBe("You don't have access to that hotel.")
  })
})

describe('periodOf with dates', () => {
  it('takes real dates', () => {
    expect(
      periodOf([vi], 'dates', { from: '2026-12-01', to: '2026-12-05' }, '2026-12-10'),
    ).toMatchObject({ from: '2026-12-01', to: '2026-12-05' })
  })

  it('refuses a date that is not a day, without throwing past the tool', () => {
    expect(
      problem(() =>
        periodOf([vi], 'dates', { from: '2026-02-30', to: '2026-03-02' }, '2026-12-10'),
      ),
    ).toBe('Give real dates, like 2026-12-01.')
    expect(
      problem(() =>
        periodOf([vi], 'dates', { from: '2026-13-01', to: '2026-13-02' }, '2026-12-10'),
      ),
    ).toBe('Give real dates, like 2026-12-01.')
  })
})
