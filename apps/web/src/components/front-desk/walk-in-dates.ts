// The walk-in's dates (bug report P2-1, P2-2): a departure typed digit by digit, and what happens
// to the picked room when the dates change. Pure, so it's tested without a browser.

export type TypedDeparture =
  | { kind: 'typing' }
  | { kind: 'date'; date: string }
  | { kind: 'problem'; message: string }

// A date input reports part-dates while it's typed ("" or "0002-12-26"): those wait, and only a
// complete date (or leaving the field) is checked, so the field never resets under the typing.
export function typedDeparture(
  value: string,
  arrival: string,
  max: string,
  left: boolean,
): TypedDeparture {
  const complete = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '2000-01-01'
  if (!complete)
    return left ? { kind: 'problem', message: 'Enter the departure date.' } : { kind: 'typing' }
  if (value <= arrival) return { kind: 'problem', message: 'Departure must be after arrival.' }
  if (value > max) return { kind: 'problem', message: 'A walk-in is for up to 30 nights.' }
  return { kind: 'date', date: value }
}

type Free = { id: string; number: string }

export type KeptRoom =
  | { kind: 'kept'; roomId: string }
  | { kind: 'moved'; roomId: string; from: string; message: string }
  | { kind: 'none'; message: string }

// The room picked before the dates changed: kept while still free, else the type's next free room
// with a note, else a reason Check in can't go ahead.
export function keptRoom(previous: Free, free: readonly Free[]): KeptRoom {
  const same = free.find((r) => r.id === previous.id)
  if (same) return { kind: 'kept', roomId: same.id }
  const [next] = free
  if (!next) {
    return {
      kind: 'none',
      message:
        'No room of this type is free for these dates. Pick another type or change the dates.',
    }
  }
  return {
    kind: 'moved',
    roomId: next.id,
    from: previous.number,
    message: `Room ${previous.number} isn’t free for these dates. ${next.number} is assigned instead.`,
  }
}
