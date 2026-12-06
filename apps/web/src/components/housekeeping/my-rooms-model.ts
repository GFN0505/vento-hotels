// My rooms (spec: docs/specs/stage-2-attendant-rooms.md), kept apart from the screens so it's tested
// without a browser. The list is the server's, with the Start, Done and DND still in the phone's
// outbox laid over it by the same rules the server uses (shift.ts in @vento/shared), so a change
// shows at once, online or not, and a refetch before the outbox has sent can't undo it on screen.
import {
  applyStep,
  isShiftRush,
  type MyRooms,
  orderShiftRooms,
  type ShiftRoom,
  shiftGroup,
} from '@vento/shared'
import type { Queued } from '@/offline/outbox-rules'

export type ShownShiftRoom = ShiftRoom & {
  // A change to it is still on this phone, waiting to sync.
  saved: boolean
}

export function withQueued(data: MyRooms, queued: readonly Queued[]): ShownShiftRoom[] {
  const rooms = new Map<string, ShownShiftRoom>(
    data.rooms.map((room) => [room.assignmentId, { ...room, saved: false }]),
  )
  for (const item of queued) {
    if (item.kind !== 'housekeeping.progress' || item.state !== 'waiting') continue
    const room = rooms.get(item.input.assignmentId)
    if (!room) continue
    const next = applyStep(room, item.input.step, item.input.occurredAt)
    if (!next) continue
    rooms.set(room.assignmentId, { ...next, group: shiftGroup(next), saved: true })
  }
  return orderShiftRooms([...rooms.values()])
}

export type ShiftSummary = {
  total: number
  done: number
  inspected: number
  waiting: number
  rush: number
  cleaning: ShownShiftRoom | undefined
  saved: number
}

export function summaryOf(rooms: readonly ShownShiftRoom[]): ShiftSummary {
  const done = rooms.filter((room) => room.group === 'done')
  return {
    total: rooms.length,
    done: done.length,
    inspected: done.filter((room) => room.status === 'inspected').length,
    waiting: done.filter((room) => room.status === 'done').length,
    rush: rooms.filter(isShiftRush).length,
    cleaning: rooms.find((room) => room.group === 'cleaning'),
    saved: rooms.filter((room) => room.saved).length,
  }
}

// The next room to work after this one: the first not done and not this one (DND rooms come last).
export const nextRoom = (rooms: readonly ShownShiftRoom[], afterId: string) =>
  rooms.find((room) => room.assignmentId !== afterId && room.group !== 'done')

const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  )

// What kind of clean it is, in a few words: "Vacant · arrival today · Deluxe King".
export function roomLine(room: ShiftRoom, timeZone: string): string {
  const parts: string[] = []
  if (room.group === 'done') {
    parts.push(room.status === 'inspected' ? 'Inspected' : 'Clean · waiting for inspection')
  } else if (room.group === 'reclean') {
    // Sent back by an inspection (brick 4): what was wrong comes first.
    parts.push(room.sentBack ? `Sent back · ${sentBackWords(room.sentBack)}` : 'Sent back')
  } else if (room.dndAt && room.group === 'dnd') {
    parts.push(`Do not disturb · ${clock(room.dndAt, timeZone)}`)
  } else if (room.occupancy === 'due_out') {
    parts.push('Due out · guest still in')
  } else if (room.occupancy === 'stayover') {
    parts.push(room.vip ? 'Stayover · VIP' : 'Stayover')
  } else {
    parts.push(room.housekeepingStatus === 'dirty' ? 'Vacant' : 'Vacant · clean already')
  }
  if (room.arrivalToday && room.group !== 'done') parts.push('arrival today')
  if (room.outOfOrder) parts.push('out of order')
  parts.push(room.roomTypeName)
  return parts.join(' · ')
}

// What the inspection found, in one line: "Bathroom: clean and restock · Hair in shower drain."
export const sentBackWords = (sent: NonNullable<ShiftRoom['sentBack']>) =>
  [...sent.items, sent.note].filter(Boolean).join(' · ')

// The room page's subtitle: "Departure clean · arrival today".
export function cleanKind(room: ShiftRoom): string {
  const kind = room.checklist.kind === 'stayover' ? 'Stayover clean' : 'Departure clean'
  return [kind, room.arrivalToday ? 'arrival today' : null, room.vip ? 'VIP' : null]
    .filter(Boolean)
    .join(' · ')
}

// "18 min" since Start, by the phone's clock.
export function minutesSince(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
