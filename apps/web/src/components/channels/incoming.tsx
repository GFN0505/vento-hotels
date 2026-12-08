// Channels › Incoming (spec: docs/specs/stage-4-ota-bookings.md, flow 5): each booking revision a
// channel sent, newest first: when, channel and reference, kind, the guest and dates, the result
// with its reason, the reservation it made, and Try again on one that needs a look. Filter: result.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  CHANNEL_EVENT_KIND_LABELS,
  CHANNEL_EVENT_RESULT_LABELS,
  CHANNEL_EVENT_RESULTS,
  type ChannelEventRow,
  channelEventTone,
  formatRateDate,
} from '@vento/shared'
import { Inbox, SearchX } from 'lucide-react'
import { toast } from 'sonner'
import { instantLabel } from '@/components/reservations/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { OFFLINE_STATUS } from './format'
import type { ChannelsSearch, OnChannelsSearch } from './search'

const PAGE_SIZE = 50

type Props = { propertyId: string; search: ChannelsSearch; onSearch: OnChannelsSearch }

export function Incoming({ propertyId, search, onSearch }: Props) {
  const online = useOnline()
  const page = search.page ?? 1
  const incoming = useQuery({
    ...orpc.channels.incoming.queryOptions({
      input: {
        propertyId,
        page,
        pageSize: PAGE_SIZE,
        ...(search.result ? { result: search.result } : {}),
      },
    }),
    enabled: online,
    placeholderData: (previous) => previous,
    refetchInterval: 30_000,
  })
  const data = incoming.data
  return (
    <div className="flex flex-col gap-5">
      <Card className="overflow-hidden">
        <div className="grid grid-cols-1 gap-3 border-b border-border px-4 py-3 sm:grid-cols-3">
          <SelectField
            label="Result"
            value={search.result ?? ''}
            placeholder="Any result"
            disabled={!online}
            options={CHANNEL_EVENT_RESULTS.map((value) => ({
              value,
              label: CHANNEL_EVENT_RESULT_LABELS[value],
            }))}
            onChange={(event) =>
              onSearch({
                result: (event.currentTarget.value || undefined) as ChannelsSearch['result'],
                page: undefined,
              })
            }
          />
        </div>
        {!online && !data ? (
          <EmptyState icon={Inbox} className="m-4 border-dashed shadow-none">
            {OFFLINE_STATUS}
          </EmptyState>
        ) : incoming.isPending ? (
          <RowsSkeleton rows={6} label="Loading incoming bookings" />
        ) : !data ? (
          <div className="p-4">
            <LoadError onRetry={() => void incoming.refetch()} retrying={incoming.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          search.result ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button
                  className="max-lg:h-11"
                  onClick={() => onSearch({ result: undefined, page: undefined })}
                >
                  Clear filter
                </Button>
              }
            >
              Nothing with this result.
            </EmptyState>
          ) : (
            <EmptyState icon={Inbox} tone="brand" className="m-4 border-dashed shadow-none">
              Nothing has come in from your channels yet.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Incoming bookings" className="md:overflow-x-auto">
            <EventTable
              rows={data.items}
              propertyId={propertyId}
              timeZone={data.timeZone}
              dimmed={incoming.isPlaceholderData}
            />
          </ScrollRegion>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ page: next }, { push: true })}
        />
      ) : null}
    </div>
  )
}

function stay(row: ChannelEventRow): string | null {
  if (!row.arrival || !row.departure) return null
  return `${formatRateDate(row.arrival, false)} – ${formatRateDate(row.departure)}`
}

function TryAgain({ row, propertyId }: { row: ChannelEventRow; propertyId: string }) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const retry = useMutation(
    orpc.channels.retry.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: orpc.channels.incoming.key() })
        toast.success('Tried again. The result is on the row.')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  return (
    <Button
      size="sm"
      className="max-lg:h-11"
      disabled={!online}
      loading={retry.isPending}
      aria-label={`Try again: ${row.channelName ?? 'channel'} ${row.reference ?? ''}`.trim()}
      onClick={() => retry.mutate({ propertyId, eventId: row.id })}
    >
      Try again
    </Button>
  )
}

function EventTable({
  rows,
  propertyId,
  timeZone,
  dimmed,
}: {
  rows: readonly ChannelEventRow[]
  propertyId: string
  timeZone: string
  dimmed: boolean
}) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-5')}>
            When
          </th>
          <th scope="col" className={TH}>
            Channel
          </th>
          <th scope="col" className={TH}>
            Booking
          </th>
          <th scope="col" className={TH}>
            Result
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => (
          <tr
            key={row.id}
            className="max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3.5"
          >
            <td
              className={cn(
                TD,
                'num border-b border-border pl-5 whitespace-nowrap text-text-2 max-md:order-2 max-md:border-0 max-md:text-right max-md:text-sm',
              )}
            >
              {instantLabel(row.receivedAt, timeZone)}
            </td>
            <td className={cn(TD, 'border-b border-border max-md:order-1 max-md:border-0')}>
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">
                  {row.channelName ?? 'Unknown channel'}
                  {row.kind ? (
                    <span className="font-normal text-text-2">
                      {' '}
                      · {CHANNEL_EVENT_KIND_LABELS[row.kind]}
                    </span>
                  ) : null}
                </span>
                {row.reference ? (
                  <span className="num text-sm text-text-2">{row.reference}</span>
                ) : null}
              </span>
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border max-md:order-3 max-md:col-span-2 max-md:border-0',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span>{row.guestName ?? '—'}</span>
                {stay(row) ? <span className="num text-sm text-text-2">{stay(row)}</span> : null}
                {row.reservation ? (
                  <Link
                    to="/reservations/$reservationId"
                    params={{ reservationId: row.reservation.id }}
                    search={{ hotel: propertyId }}
                    className="num inline-flex min-h-11 items-center text-sm text-pri-ink hover:underline md:min-h-0"
                  >
                    Open reservation {row.reservation.number}
                  </Link>
                ) : null}
              </span>
            </td>
            <td className={cn(TD, 'border-b border-border max-md:order-4 max-md:border-0')}>
              <span className="flex min-w-0 flex-col items-start gap-1">
                <StatusBadge tone={channelEventTone(row.result)}>
                  {CHANNEL_EVENT_RESULT_LABELS[row.result]}
                </StatusBadge>
                {row.message ? <span className="text-sm text-text-2">{row.message}</span> : null}
                {row.retriedByName ? (
                  <span className="text-sm text-text-2">Tried again by {row.retriedByName}</span>
                ) : null}
              </span>
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border pr-5 text-right max-md:order-5 max-md:border-0',
              )}
            >
              {row.canRetry ? <TryAgain row={row} propertyId={propertyId} /> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
