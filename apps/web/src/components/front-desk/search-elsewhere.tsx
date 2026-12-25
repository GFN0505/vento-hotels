// Bug report P2-11: a search on one list also shows the stays it found in the other two, each with
// the list it's in and a button that opens that list with the same search (a new walk-in is in In
// house, not Departures). The server finds them (`elsewhere` on frontDesk.list).
import { Link } from '@tanstack/react-router'
import type { FrontDeskElsewhere, FrontDeskTab } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'

export const LIST_NAME: Record<FrontDeskTab, string> = {
  arrivals: 'Arrivals',
  departures: 'Departures',
  in_house: 'In house',
}

// What the stay is doing in that list, so two results for one name can be told apart.
const STATE: Record<FrontDeskElsewhere['status'], string> = {
  confirmed: 'Arriving today',
  checked_in: 'Checked in',
  checked_out: 'Checked out today',
}

export function SearchElsewhere({
  found,
  onOpen,
}: {
  found: readonly FrontDeskElsewhere[]
  onOpen: (tab: FrontDeskTab) => void
}) {
  if (!found.length) return null
  return (
    <section
      aria-labelledby="desk-elsewhere-heading"
      className="min-w-0 overflow-hidden rounded-md border border-border bg-surface shadow-card"
    >
      <h2 id="desk-elsewhere-heading" className="border-b border-border px-4 py-3 font-semibold">
        In other lists · <span className="num">{found.length}</span>
      </h2>
      <ul className="divide-y divide-border">
        {found.map((item) => (
          <li
            key={item.stayId}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 max-sm:py-3"
          >
            <span className="flex min-w-0 grow flex-col">
              <Link
                to="/reservations/$reservationId"
                params={{ reservationId: item.reservationId }}
                preload="intent"
                className="truncate font-medium hover:underline"
              >
                {item.guestName}
              </Link>
              <span className="num text-sm text-text-2">
                {[
                  item.roomNumber ? `Room ${item.roomNumber}` : null,
                  item.number,
                  STATE[item.status],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <StatusBadge tone="slate">{LIST_NAME[item.tab]}</StatusBadge>
            <Button size="sm" className="max-lg:h-11" onClick={() => onOpen(item.tab)}>
              Show in {LIST_NAME[item.tab]}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
