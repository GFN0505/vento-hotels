// The phone and email search limit (privacy gaps, owner 24 Dec 2026): the mask shows 7 of a
// Nigerian number's 10 digits, so 1,000 searches of the last 7 could find a known guest's number.
// Searches by a phone (whole or last 7+ digits) or a whole email address are counted per member,
// 30 an hour and 10 per 10 minutes, and per group, 150 an hour. Name searches aren't counted.
// Called from the router for every endpoint that searches phones: guest search, the guest list,
// the reservations list, the inbox and employees.
import { ORPCError } from '@orpc/server'
import { emailSearchKey, phoneSearchKey } from '@vento/shared'
import {
  bump,
  type Counted,
  type CounterDb,
  groupCount,
  HOUR,
  recordLimited,
  TEN_MINUTES,
} from './counter.ts'

export const SEARCHES_PER_HOUR = 30
export const SEARCHES_PER_10_MINUTES = 10
export const GROUP_SEARCHES_PER_HOUR = 150

export const TOO_MANY_SEARCHES =
  "You've searched a lot of phone numbers and emails. Search by name, or try again later."

// True when the text is a phone or email search (the ones that are counted).
export const countedSearch = (text: string | undefined): boolean =>
  Boolean(text && (phoneSearchKey(text) || emailSearchKey(text)))

export async function takeContactSearch(
  db: CounterDb,
  access: Counted,
  text: string | undefined,
  now: Date = new Date(),
): Promise<void> {
  if (!countedSearch(text)) return
  const hour = await bump(db, access, 'phone_search_hour', HOUR, now)
  const recent = await bump(db, access, 'phone_search_10m', TEN_MINUTES, now)
  const window =
    hour > SEARCHES_PER_HOUR
      ? 'hour'
      : recent > SEARCHES_PER_10_MINUTES
        ? '10m'
        : (await groupCount(db, access, 'phone_search_hour', HOUR, SEARCHES_PER_HOUR, now)) >
            GROUP_SEARCHES_PER_HOUR
          ? 'group'
          : null
  if (!window) return
  await recordLimited(db, access, { action: 'guest.phone_search_limited', after: { window } }, now)
  throw new ORPCError('TOO_MANY_REQUESTS', { message: TOO_MANY_SEARCHES })
}
