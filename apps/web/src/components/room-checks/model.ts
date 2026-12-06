// Room checks on the phone (spec: docs/specs/stage-2-room-checks.md), kept apart from the screens so
// it's tested without a browser: each floor's state for the current check time, with the checks
// still in the phone's outbox laid over the server's list, and the words around them.
import type { DueChecks, RoomMark } from '@vento/shared'
import type { Queued } from '@/offline/outbox-rules'

export type ShownFloor = DueChecks['floors'][number] & {
  // due and late: to do; sent: the server has one for this time; saved: waiting on this phone.
  state: 'due' | 'late' | 'sent' | 'saved'
}

export function floorsOf(data: DueChecks, queued: readonly Queued[]): ShownFloor[] {
  const slot = data.slot
  if (!slot) return []
  return data.floors.map((floor) => {
    if (floor.sent) return { ...floor, state: 'sent' as const }
    const saved = queued.some(
      (item) =>
        item.kind === 'roomChecks.submit' &&
        item.state === 'waiting' &&
        item.input.propertyId === data.hotel.id &&
        item.input.floor === floor.floor &&
        item.input.date === slot.date &&
        item.input.time === slot.time,
    )
    if (saved) return { ...floor, state: 'saved' as const }
    return { ...floor, state: slot.late ? ('late' as const) : ('due' as const) }
  })
}

// How many floors still to check now (the Room checks count, and My rooms' line).
export const toDo = (floors: readonly ShownFloor[]) =>
  floors.filter((floor) => floor.state === 'due' || floor.state === 'late')

export type Marks = Readonly<Record<string, RoomMark>>

export const leftOf = (rooms: readonly { id: string }[], marks: Marks) =>
  rooms.filter((room) => !marks[room.id]).length

// "10:00, 16:00 and 22:00"
export function timesWords(times: readonly string[]): string {
  if (times.length <= 1) return times[0] ?? ''
  return `${times.slice(0, -1).join(', ')} and ${times.at(-1)}`
}
