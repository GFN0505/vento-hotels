// Everything a walk-in still needs before Check in, in screen order (bug report P2-7). Worked out
// from the form each render, never stored, so each message goes the moment its field is fixed.
export type WalkInProblem = { field: string; message: string }

export function walkInProblems(input: {
  roomPicked: boolean
  phoneMissing: boolean
  // The registration's problems by field, in the form's order.
  registration: Partial<Record<string, string>>
  photoProblem: string | undefined
  reasonProblem: string | undefined
  discountProblem: string | undefined
}): WalkInProblem[] {
  const out: WalkInProblem[] = []
  if (!input.roomPicked) out.push({ field: 'room', message: 'Pick a room type first.' })
  if (input.reasonProblem) out.push({ field: 'reason', message: input.reasonProblem })
  if (input.discountProblem) out.push({ field: 'discount', message: input.discountProblem })
  if (input.phoneMissing) {
    out.push({ field: 'phone', message: 'Enter a phone number, so the hotel can reach the guest.' })
  }
  for (const [field, message] of Object.entries(input.registration)) {
    if (message) out.push({ field, message })
  }
  if (input.photoProblem) out.push({ field: 'photo', message: input.photoProblem })
  return out
}
