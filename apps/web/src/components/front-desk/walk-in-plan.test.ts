import { describe, expect, it } from 'vitest'
import { walkInPlan } from './walk-in-plan'

const minStay = [{ kind: 'min_stay' }]
const bar = { ratePlanId: 'bar', breaks: minStay }
const bb = { ratePlanId: 'bb', breaks: minStay }
const corporate = { ratePlanId: 'walk', breaks: [] }

describe('the walk-in plan (fix brief D24)', () => {
  it('starts on a plan the stay can book when the base plan breaks a restriction', () => {
    expect(walkInPlan([bar, bb, corporate], undefined, 'bar')).toBe(corporate)
  })
  it('keeps the base plan when it can be booked, and what the person picked', () => {
    const open = { ...bar, breaks: [] }
    expect(walkInPlan([open, corporate], undefined, 'bar')).toBe(open)
    expect(walkInPlan([bar, corporate], 'bar', 'bar')).toBe(bar)
  })
  it('falls back to the base plan when none can be booked', () => {
    expect(walkInPlan([bb, bar], undefined, 'bar')).toBe(bar)
  })
})
