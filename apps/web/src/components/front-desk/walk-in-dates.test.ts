import { describe, expect, it } from 'vitest'
import { keptRoom, typedDeparture } from './walk-in-dates'

const arrival = '2026-12-24'
const max = '2027-01-23'

// P2-1: typing 26122026 over 24/12/2026 left the date unchanged: the field passes part-dates
// ("", "0002-12-26") as it is typed, and each was refused and reset.
describe('a typed departure', () => {
  it('waits while the date is still being typed', () => {
    expect(typedDeparture('', arrival, max, false)).toEqual({ kind: 'typing' })
    expect(typedDeparture('0002-12-26', arrival, max, false)).toEqual({ kind: 'typing' })
    expect(typedDeparture('0202-12-26', arrival, max, false)).toEqual({ kind: 'typing' })
  })

  it('takes a complete date after arrival and within 30 nights', () => {
    expect(typedDeparture('2026-12-26', arrival, max, false)).toEqual({
      kind: 'date',
      date: '2026-12-26',
    })
  })

  it('says what is wrong once the date is complete or the field is left', () => {
    expect(typedDeparture('2026-12-24', arrival, max, false)).toEqual({
      kind: 'problem',
      message: 'Departure must be after arrival.',
    })
    expect(typedDeparture('2027-02-26', arrival, max, false)).toEqual({
      kind: 'problem',
      message: 'A walk-in is for up to 30 nights.',
    })
    expect(typedDeparture('0002-12-26', arrival, max, true)).toEqual({
      kind: 'problem',
      message: 'Enter the departure date.',
    })
  })
})

// P2-2: after changing the dates, room 401 vanished with the type still picked and Check in off.
describe('the room after the dates change', () => {
  const free = [
    { id: '1002', number: '1002' },
    { id: '401', number: '401' },
  ]
  it('keeps the room when it is still free', () => {
    expect(keptRoom({ id: '401', number: '401' }, free)).toEqual({ kind: 'kept', roomId: '401' })
  })
  it('moves to the next free room of the type and says so', () => {
    expect(keptRoom({ id: '305', number: '305' }, free)).toEqual({
      kind: 'moved',
      roomId: '1002',
      message: 'Room 305 isn’t free for these dates. 1002 is assigned instead.',
      from: '305',
    })
  })
  it('says why there is no room when the type has none free', () => {
    expect(keptRoom({ id: '305', number: '305' }, [])).toEqual({
      kind: 'none',
      message:
        'No room of this type is free for these dates. Pick another type or change the dates.',
    })
  })
})
