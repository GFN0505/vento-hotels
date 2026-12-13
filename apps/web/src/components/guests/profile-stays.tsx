// The profile's stays (spec: "Stays"): newest first at the hotels the member may read, each with the
// reservation, dates, room types, status and total. Paged on the server.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BedDouble } from 'lucide-react'
import { useState } from 'react'
import { naira, statusLabel, statusTone, stayRange } from '@/components/reservations/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'

const PAGE_SIZE = 10

export function StaysCard({ guestId }: { guestId: string }) {
  const [page, setPage] = useState(1)
  const stays = useQuery({
    ...orpc.guests.stays.queryOptions({ input: { id: guestId, page, pageSize: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  const data = stays.data
  return (
    <Card className="min-w-0 self-start overflow-hidden">
      <h2 className="border-b border-border px-5 py-3.5 text-[15px] font-semibold">Stays</h2>
      {stays.isPending ? (
        <RowsSkeleton rows={3} label="Loading stays" />
      ) : !data ? (
        <div className="flex flex-col gap-2 p-5">
          <p className="font-medium">Couldn't load the stays.</p>
          <LoadError onRetry={() => stays.refetch()} retrying={stays.isFetching} />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={BedDouble} className="m-4 border-dashed shadow-none">
          No stays at the hotels you can see.
        </EmptyState>
      ) : (
        <ul
          className={cn(
            'divide-y divide-border transition-opacity',
            stays.isPlaceholderData && 'opacity-60',
          )}
        >
          {data.items.map((stay) => (
            <li
              key={stay.reservationId}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3"
            >
              <div className="flex min-w-0 grow basis-60 flex-col">
                <Link
                  to="/reservations/$reservationId"
                  params={{ reservationId: stay.reservationId }}
                  search={{ hotel: stay.propertyId }}
                  className="num inline-flex min-h-11 items-center font-medium hover:text-pri-ink hover:underline lg:min-h-0"
                >
                  {stay.number}
                </Link>
                <span className="num text-sm text-text-2">
                  {stay.hotelName} · {stayRange(stay.arrival, stay.departure)}
                </span>
                <span className="truncate text-sm text-text-3">{stay.roomTypes}</span>
              </div>
              <StatusBadge tone={statusTone(stay.status)}>{statusLabel(stay.status)}</StatusBadge>
              <span className="num ml-auto font-medium whitespace-nowrap">{naira(stay.total)}</span>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > PAGE_SIZE ? (
        <div className="border-t border-border px-4 py-2">
          <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
        </div>
      ) : null}
    </Card>
  )
}
