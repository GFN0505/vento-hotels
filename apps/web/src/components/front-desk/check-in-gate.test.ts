import { describe, expect, it } from 'vitest'
import { payLaterGate, roomStepAction } from './check-in-gate'

const ready = {
  photoProblem: undefined,
  problemCount: 0,
  roomId: 'room-1002',
  roomProblem: null,
  goAhead: false,
  canTake: true,
}

describe('the Room step button', () => {
  // Bug report P1-2: with no room picked, "Take ₦131,871.86 and check in" took the payment and only
  // then said "Pick a room first."
  it('never opens payment while a room is missing', () => {
    expect(roomStepAction({ ...ready, roomId: undefined })).toEqual({
      kind: 'fix',
      step: 'room',
      message: 'Pick a room first.',
    })
  })

  it('checks the ID, the registration and the room before payment or Pay later', () => {
    expect(roomStepAction({ ...ready, photoProblem: 'Take a photo of the ID.' })).toEqual({
      kind: 'fix',
      step: 'id',
    })
    expect(roomStepAction({ ...ready, problemCount: 2 })).toEqual({
      kind: 'fix',
      step: 'registration',
    })
    expect(roomStepAction({ ...ready, roomProblem: '1002 is out of order.' })).toEqual({
      kind: 'fix',
      step: 'room',
      message: '1002 is out of order.',
    })
    expect(roomStepAction({ ...ready, roomId: undefined, canTake: false })).toMatchObject({
      kind: 'fix',
    })
  })

  it('takes payment, asks for Pay later or checks in once everything else is right', () => {
    expect(roomStepAction(ready)).toEqual({ kind: 'take' })
    expect(roomStepAction({ ...ready, canTake: false })).toEqual({ kind: 'pay_later' })
    expect(roomStepAction({ ...ready, goAhead: true })).toEqual({ kind: 'check_in' })
  })

  // Retest R-1: the side panel's Pay later approved ₦280,000.00 with no room, then said
  // "Pick a room first."
  it('checks the room before the side panel opens Pay later', () => {
    expect(payLaterGate(roomStepAction({ ...ready, roomId: undefined }))).toEqual({
      kind: 'fix',
      step: 'room',
      message: 'Pick a room first.',
    })
    expect(payLaterGate(roomStepAction(ready))).toEqual({ kind: 'pay_later' })
    expect(payLaterGate(roomStepAction({ ...ready, problemCount: 1 }))).toMatchObject({
      kind: 'fix',
      step: 'registration',
    })
  })
})
