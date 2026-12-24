// What the check-in sheet's Room-step button does. Every check-in requirement (the ID photo, the
// registration, a room that can be given) is checked before any payment or Pay later opens, so no
// money is taken for a check-in that can't happen yet (bug report P1-2). Pure, so it's tested here.
export type RoomStepInput = {
  photoProblem: string | undefined
  problemCount: number
  roomId: string | undefined
  roomProblem: string | null | undefined
  // The stay is covered, or Pay later covers it.
  goAhead: boolean
  canTake: boolean
}

export type RoomStepAction =
  | { kind: 'fix'; step: 'id' | 'registration' | 'room'; message?: string }
  | { kind: 'take' }
  | { kind: 'pay_later' }
  | { kind: 'check_in' }

export function roomStepAction(input: RoomStepInput): RoomStepAction {
  if (input.photoProblem) return { kind: 'fix', step: 'id' }
  if (input.problemCount > 0) return { kind: 'fix', step: 'registration' }
  if (!input.roomId) return { kind: 'fix', step: 'room', message: 'Pick a room first.' }
  if (input.roomProblem) return { kind: 'fix', step: 'room', message: input.roomProblem }
  if (input.goAhead) return { kind: 'check_in' }
  return input.canTake ? { kind: 'take' } : { kind: 'pay_later' }
}

// The side panel's Ask for Pay later: what's missing for the check-in stops it too (retest R-1:
// the ₦280,000.00 Pay later was approved, then "Pick a room first.").
export function payLaterGate(action: RoomStepAction): RoomStepAction {
  return action.kind === 'fix' ? action : { kind: 'pay_later' }
}
