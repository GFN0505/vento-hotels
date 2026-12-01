// Group reservations and the rooming list (spec: stage-1-group-reservations.md). A group is one
// reservation with many rooms; rooms can be booked before their guest is known ("Name to come") and
// named later, one by one or by pasting the organiser's list. Parsing and matching the list is pure,
// so the sheet's preview and the tests use the same rules.
import { GUEST_TITLES, normalizePhone } from './guests.ts'

export const GROUP_NAME_MIN = 2
export const GROUP_NAME_MAX = 60
export const GROUP_MIN_ROOMS = 2
export const GROUP_MAX_ROOMS = 50
export const ROOMING_LIST_MAX_LINES = 50

export const NAME_TO_COME = 'Name to come'

export type RoomingType = { id: string; name: string; code: string }

export type RoomingLine = {
  // 1-based, as the person sees the pasted text.
  line: number
  text: string
  title: string | null
  firstName: string
  lastName: string
  phone: string | null
  email: string | null
  // The room type asked for, when one was written and recognised.
  roomTypeId: string | null
  // What was written for the room type, and the type it was read as ("Executive → Executive King").
  typeText: string | null
  typeName: string | null
  // What stops this line, in words; null when it can be added.
  problem: string | null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TITLES = new Map(GUEST_TITLES.map((title) => [title.toLowerCase(), title]))

function splitName(raw: string) {
  const words = raw.trim().split(/\s+/).filter(Boolean)
  const first = words[0]?.replace(/\.$/, '').toLowerCase() ?? ''
  const title =
    words.length > 2 || (words.length === 2 && TITLES.has(first)) ? TITLES.get(first) : undefined
  const rest = title ? words.slice(1) : words
  if (rest.length < 2) return { title: title ?? null, firstName: rest[0] ?? '', lastName: '' }
  return {
    title: title ?? null,
    firstName: rest.slice(0, -1).join(' '),
    lastName: rest[rest.length - 1] ?? '',
  }
}

// The room type a person wrote: its code, its name, or the start of one name only
// ("Executive" → Executive King when no other type starts so).
export function matchRoomType(text: string, types: readonly RoomingType[]): RoomingType | null {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return null
  const exact = types.find(
    (type) => type.code.toLowerCase() === wanted || type.name.toLowerCase() === wanted,
  )
  if (exact) return exact
  const starts = types.filter((type) => type.name.toLowerCase().startsWith(wanted))
  return starts.length === 1 ? (starts[0] ?? null) : null
}

// One person per line: name, phone or email, and optionally the room type, separated by commas, tabs
// or semicolons. Blank lines are skipped; a header line ("Name, Phone, Room type") too.
export function parseRoomingList(text: string, types: readonly RoomingType[]): RoomingLine[] {
  const out: RoomingLine[] = []
  const lines = text.split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const parts = trimmed
      .split(/\t|;|,/)
      .map((part) => part.trim())
      .filter(Boolean)
    if (out.length === 0 && /^name$/i.test(parts[0] ?? '')) continue
    const name = splitName(parts[0] ?? '')
    let phone: string | null = null
    let email: string | null = null
    let typeText: string | null = null
    let problem: string | null = null
    for (const part of parts.slice(1)) {
      if (EMAIL.test(part)) email = part.toLowerCase()
      else if (/^[+\d][\d\s()-]{5,}$/.test(part)) {
        phone = normalizePhone(part)
        if (!phone) problem = `"${part}" isn't a phone number we can use. Add the country code.`
      } else typeText = part
    }
    const type = typeText ? matchRoomType(typeText, types) : null
    if (!name.firstName || !name.lastName) problem = 'Add a first and last name'
    else if (problem) {
      // The phone problem above.
    } else if (!phone && !email) problem = 'Add a phone number or email'
    else if (typeText && !type) problem = `No room type called "${typeText}"`
    out.push({
      line: index + 1,
      text: trimmed,
      ...name,
      phone,
      email,
      roomTypeId: type?.id ?? null,
      typeText,
      typeName: type?.name ?? null,
      problem,
    })
  }
  return out.slice(0, ROOMING_LIST_MAX_LINES)
}

export type UnnamedRoom = { stayId: string; roomTypeId: string; roomTypeName: string }

export type MatchedLine = RoomingLine & { stayId: string | null; roomTypeName: string | null }

// Fills unnamed rooms in order: lines naming a type take a room of that type first, then the rest
// take any room left. A line with a problem takes nothing.
export function assignRoomingList(
  lines: readonly RoomingLine[],
  rooms: readonly UnnamedRoom[],
): MatchedLine[] {
  const free = [...rooms]
  const take = (predicate: (room: UnnamedRoom) => boolean) => {
    const at = free.findIndex(predicate)
    if (at < 0) return null
    const [room] = free.splice(at, 1)
    return room ?? null
  }
  const result = new Map<number, MatchedLine>()
  for (const line of lines.filter((l) => !l.problem && l.roomTypeId)) {
    const room = take((r) => r.roomTypeId === line.roomTypeId)
    const typeName = line.typeName ?? line.typeText ?? ''
    result.set(line.line, {
      ...line,
      stayId: room?.stayId ?? null,
      roomTypeName: room?.roomTypeName ?? null,
      problem: room ? null : `No unnamed ${typeName} room left`,
    })
  }
  for (const line of lines.filter((l) => !l.problem && !l.roomTypeId)) {
    const room = take(() => true)
    result.set(line.line, {
      ...line,
      stayId: room?.stayId ?? null,
      roomTypeName: room?.roomTypeName ?? null,
      problem: room ? null : 'No unnamed room left',
    })
  }
  return lines.map((line) => result.get(line.line) ?? { ...line, stayId: null, roomTypeName: null })
}

// The reservation's status from its rooms (brick 14: rooms are cancelled, marked no-show and
// checked out one by one).
export type GroupRoomStatus = 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show'

export function reservationStatusFrom(
  statuses: readonly GroupRoomStatus[],
): 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show' {
  const live = statuses.filter((s) => s !== 'cancelled' && s !== 'no_show')
  if (live.length === 0) return statuses.includes('no_show') ? 'no_show' : 'cancelled'
  if (live.every((s) => s === 'checked_out')) return 'checked_out'
  if (live.every((s) => s !== 'confirmed')) return 'checked_in'
  return 'confirmed'
}
