// Inspections (spec: docs/specs/stage-2-inspections.md), kept apart from the screens so it's tested
// without a browser. The list is the server's, with the passes and fails still in the phone's outbox
// laid over it by the same rules the server uses (applyInspection in @vento/shared).
import {
  applyInspection,
  type InspectionRoom,
  type InspectionSection,
  type Inspections,
  inspectionOf,
  inspectionSection,
  orderInspections,
} from '@vento/shared'
import type { Queued } from '@/offline/outbox-rules'
import { shortName } from './board-model'

export type ShownInspection = InspectionRoom & {
  section: InspectionSection
  // A result for it is still on this phone, waiting to sync.
  saved: boolean
}

export function withQueuedResults(data: Inspections, queued: readonly Queued[]): ShownInspection[] {
  const rooms = new Map<string, ShownInspection>(
    data.rooms.map((room) => [
      room.assignmentId,
      { ...room, section: inspectionSection(room), saved: false },
    ]),
  )
  for (const item of queued) {
    if (item.kind !== 'housekeeping.inspect' || item.state !== 'waiting') continue
    const room = rooms.get(item.input.assignmentId)
    if (!room) continue
    const next = applyInspection(room, inspectionOf(item.input, item.byName))
    if (!next || next === room) continue
    rooms.set(room.assignmentId, { ...next, section: inspectionSection(next), saved: true })
  }
  return orderInspections([...rooms.values()])
}

// The rooms waiting, and the next one to open after this one (another inspector's own rooms can't
// be passed by them, so they're skipped).
export const toInspect = (rooms: readonly ShownInspection[]) =>
  rooms.filter((room) => room.section === 'to_inspect' && !room.own)

export const nextToInspect = (rooms: readonly ShownInspection[], afterId: string) =>
  toInspect(rooms).find((room) => room.assignmentId !== afterId)

const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  )

// The row's line: "Cleaned by Blessing U. · 07:38 · arrival today", "Sent back 2 times · 11:02",
// "Inspected by Grace A. · 11:10".
export function inspectionLine(room: ShownInspection, timeZone: string): string {
  const parts: string[] = []
  if (room.section === 'to_inspect') {
    parts.push(`Cleaned by ${shortName(room.attendant.name)}`)
    if (room.doneAt) parts.push(clock(room.doneAt, timeZone))
    if (room.arrivalToday) parts.push('arrival today')
    if (room.fails)
      parts.push(room.fails === 1 ? 'sent back once' : `sent back ${room.fails} times`)
  } else if (room.section === 'sent_back') {
    parts.push(
      room.status === 'in_progress'
        ? `Being cleaned again by ${shortName(room.attendant.name)}`
        : `Back to ${shortName(room.attendant.name)}`,
    )
    if (room.last) parts.push(clock(room.last.at, timeZone))
    if (room.fails > 1) parts.push(`${room.fails} times`)
  } else {
    parts.push(room.last ? `Inspected by ${shortName(room.last.by)}` : 'Inspected')
    if (room.last) parts.push(clock(room.last.at, timeZone))
  }
  parts.push(room.roomTypeName)
  return parts.join(' · ')
}

// What was wrong, in one line: "Bathroom: clean and restock · Hair in shower drain."
export const failWords = (last: { items: readonly string[]; note: string | null }) =>
  [...last.items, last.note].filter(Boolean).join(' · ')
