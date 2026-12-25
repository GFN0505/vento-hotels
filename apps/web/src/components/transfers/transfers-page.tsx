// Front desk › Transfers to confirm (decision 0053): booking-site bookings held for a bank transfer
// at one hotel, guest-says-paid first (the server's order). Someone with Take payment checks the
// hotel's bank account and confirms each one; unconfirmed holds are released at their time. A hotel
// page: All hotels asks which. Server-paginated; re-read on focus and every 30 seconds.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { HeldTransfer } from '@vento/shared'
import { AlertTriangle, Landmark } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { ConfirmTransferDialog } from './confirm-dialog'
import { TRANSFERS_REFRESH_MS } from './format'
import { TransferRow } from './transfer-row'

export type TransfersSearch = { page?: number | undefined }
const PAGE_SIZE = 50
const TITLE = 'Transfers to confirm'

export function TransfersPage({
  search,
  onSearch,
}: {
  search: TransfersSearch
  onSearch: (patch: TransfersSearch) => void
}) {
  useScopedTitle(TITLE)
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <Skeleton />
  if (!me.can('payment.take') && !me.can('reservation.manage') && !me.can('leakage.view')) {
    return <NoAccess what="transfers to confirm" ask="Ask your GM." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={TITLE} scope="pick" />
        <PickHotel title="Transfers are confirmed per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelTransfers
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      page={search.page ?? 1}
      onPage={(page) => onSearch({ page: page > 1 ? page : undefined })}
    />
  )
}

function HotelTransfers({
  propertyId,
  page,
  onPage,
}: {
  propertyId: string
  page: number
  onPage: (page: number) => void
}) {
  const online = useOnline()
  const now = useNow()
  useOfflineNote('Confirming a transfer needs a connection.')
  const [confirming, setConfirming] = useState<HeldTransfer>()
  const list = useQuery({
    ...orpc.bookingTransfers.list.queryOptions({
      input: { propertyId, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: keepPreviousData,
    refetchInterval: TRANSFERS_REFRESH_MS,
    refetchOnWindowFocus: true,
  })
  const data = list.data
  if (list.isPending) return <Skeleton />
  if (!data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={TITLE} />
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => list.refetch()}
              loading={list.isFetching}
            >
              Try again
            </Button>
          }
        >
          {problemMessage(list.error)}
        </EmptyState>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={TITLE}
        description="Check the hotel's bank account, then confirm each transfer you see. Unconfirmed bookings are released at their time."
      />
      {data.items.length === 0 ? (
        <EmptyState icon={Landmark} tone="brand">
          No transfers waiting. Bookings that ask for a transfer show here.
        </EmptyState>
      ) : (
        <section
          aria-label={TITLE}
          aria-busy={list.isFetching && list.isPlaceholderData}
          className="overflow-hidden rounded-md border border-border bg-surface shadow-card"
        >
          <ul className="divide-y divide-border">
            {data.items.map((row) => (
              <TransferRow
                key={row.holdId}
                row={row}
                timeZone={data.timeZone}
                now={now}
                canConfirm={data.canConfirm}
                online={online}
                onConfirm={() => setConfirming(row)}
              />
            ))}
          </ul>
        </section>
      )}
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      {confirming ? (
        <ConfirmTransferDialog row={confirming} onClose={() => setConfirming(undefined)} />
      ) : null}
    </div>
  )
}

// The clock, every 30 seconds, so a hold turns amber as its time nears without a re-read.
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TRANSFERS_REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

function Skeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading transfers"
      className="flex flex-col gap-4"
    >
      <span className="h-10 w-64 animate-pulse rounded-sm bg-surface-2" />
      <span className="h-64 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
