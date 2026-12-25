import { describe, expect, it } from 'vitest'
import { walkInProblems } from './walk-in-checks'

const empty = {
  roomPicked: false,
  phoneMissing: true,
  registration: { lastName: 'Enter the last name.', idNumber: 'Enter the ID number.' },
  photoProblem: 'Take a photo of the ID, or upload a scan.',
  reasonProblem: undefined,
  discountProblem: undefined,
}

// P2-7: an empty walk-in said only "Enter a phone number…" beside the button, the phone field
// wasn't marked, and the message stayed after the number was typed.
describe('what an empty walk-in needs', () => {
  it('lists every problem in screen order, the room type first', () => {
    expect(walkInProblems(empty).map((p) => p.field)).toEqual([
      'room',
      'phone',
      'lastName',
      'idNumber',
      'photo',
    ])
    expect(walkInProblems(empty)[1]).toEqual({
      field: 'phone',
      message: 'Enter a phone number, so the hotel can reach the guest.',
    })
  })

  it('drops each problem as soon as its field is fixed', () => {
    const fixed = { ...empty, roomPicked: true, phoneMissing: false }
    expect(walkInProblems(fixed)[0]?.field).toBe('lastName')
    expect(walkInProblems({ ...fixed, registration: {}, photoProblem: undefined })).toEqual([])
  })

  it('includes the restriction reason and the discount', () => {
    const rest = {
      ...empty,
      roomPicked: true,
      phoneMissing: false,
      registration: {},
      photoProblem: undefined,
    }
    expect(
      walkInProblems({
        ...rest,
        reasonProblem: 'Give a reason for booking through the min stay.',
        discountProblem: 'Discount must be between 0 and 100%',
      }).map((p) => p.field),
    ).toEqual(['reason', 'discount'])
  })
})
