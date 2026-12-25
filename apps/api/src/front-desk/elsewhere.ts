// Bug report P2-11: after a walk-in the desk lands on Departures, and searching the guest there
// found nothing, because search looked only in the open list. A search now also returns the matches
// in the other two lists, each with the list it's in. A stay in more than one list (checked in
// today: Arrivals and In house; leaving today: Departures and In house) is named once, by the list
// where the desk acts on it next: Departures, then In house, then Arrivals.
import type { FrontDeskElsewhere, FrontDeskRow, FrontDeskTab } from '@vento/shared'

const ELSEWHERE_LIMIT = 10
const NEXT_ACTION: readonly FrontDeskTab[] = ['departures', 'in_house', 'arrivals']

export function elsewhereOf(
  open: FrontDeskTab,
  lists: Record<FrontDeskTab, readonly FrontDeskRow[]>,
  matches: (row: FrontDeskRow) => boolean,
): FrontDeskElsewhere[] {
  const shown = new Set(lists[open].map((row) => row.stayId))
  const found = new Map<string, FrontDeskElsewhere>()
  for (const tab of NEXT_ACTION) {
    if (tab === open) continue
    for (const row of lists[tab]) {
      if (shown.has(row.stayId) || found.has(row.stayId) || !matches(row)) continue
      found.set(row.stayId, {
        stayId: row.stayId,
        reservationId: row.reservationId,
        number: row.number,
        guestName: row.guestName,
        roomNumber: row.room?.number ?? null,
        status: row.status,
        tab,
      })
    }
  }
  return [...found.values()]
    .sort((a, b) => a.guestName.localeCompare(b.guestName))
    .slice(0, ELSEWHERE_LIMIT)
}
