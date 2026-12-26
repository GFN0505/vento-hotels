// Channels › Sync log (spec flow 4): each push, newest first, with when, kind, what it covered
// (room types, dates, availability · rates · restrictions), the result with the provider's words,
// and attempts. Filters: result and date, in the address.
import { useQuery } from '@tanstack/react-query'
import {
  CHANNEL_PUSH_KIND_LABELS,
  CHANNEL_PUSH_STATUS_LABELS,
  CHANNEL_PUSH_STATUSES,
  type ChannelPushRow,
  channelPushTone,
  formatRateDate,
} from '@vento/shared'
import { History, SearchX } from 'lucide-react'
import { instantLabel } from '@/components/reservations/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useOnline } from '@/offline/connection'
import { clockIn, OFFLINE_STATUS } from './format'
import type { ChannelsSearch, OnChannelsSearch } from './search'

const PAGE_SIZE = 50

type Props = { propertyId: string; search: ChannelsSearch; onSearch: OnChannelsSearch }

export function SyncLog({ propertyId, search, onSearch }: Props) {
  const online = useOnline()
  const page = search.page ?? 1
  const log = useQuery({
    ...orpc.channels.log.queryOptions({
      input: {
        propertyId,
        page,
        pageSize: PAGE_SIZE,
        ...(search.status ? { status: search.status } : {}),
        ...(search.from ? { from: search.from } : {}),
        ...(search.to ? { to: search.to } : {}),
      },
    }),
    enabled: online,
    placeholderData: (previous) => previous,
    refetchInterval: 30_000,
  })
  const filtered = Boolean(search.status || search.from || search.to)
  const data = log.data
  return (
    <div className="flex flex-col gap-5">
      <Card className="overflow-hidden">
        <div className="grid grid-cols-1 gap-3 border-b border-border px-4 py-3 sm:grid-cols-3">
          <SelectField
            label="Result"
            value={search.status ?? ''}
            placeholder="Any result"
            disabled={!online}
            options={CHANNEL_PUSH_STATUSES.map((value) => ({
              value,
              label: CHANNEL_PUSH_STATUS_LABELS[value],
            }))}
            onChange={(event) =>
              onSearch({
                status: (event.currentTarget.value || undefined) as ChannelsSearch['status'],
                page: undefined,
              })
            }
          />
          <Field
            label="From"
            type="date"
            value={search.from ?? ''}
            max={search.to}
            disabled={!online}
            onChange={(event) =>
              onSearch({ from: event.currentTarget.value || undefined, page: undefined })
            }
          />
          <Field
            label="To"
            type="date"
            value={search.to ?? ''}
            min={search.from}
            disabled={!online}
            onChange={(event) =>
              onSearch({ to: event.currentTarget.value || undefined, page: undefined })
            }
          />
        </div>
        {!online && !data ? (
          <EmptyState icon={History} className="m-4 border-dashed shadow-none">
            {OFFLINE_STATUS}
          </EmptyState>
        ) : log.isPending ? (
          <RowsSkeleton rows={6} label="Loading the sync log" />
        ) : !data ? (
          <div className="p-4">
            <LoadError onRetry={() => void log.refetch()} retrying={log.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              className="m-4 border-dashed shadow-none"
              action={
                <Button
                  className="max-lg:h-11"
                  onClick={() =>
                    onSearch({ status: undefined, from: undefined, to: undefined, page: undefined })
                  }
                >
                  Clear filters
                </Button>
              }
            >
              No pushes match these filters.
            </EmptyState>
          ) : (
            <EmptyState icon={History} tone="brand" className="m-4 border-dashed shadow-none">
              Nothing sent yet. Each push to your channels shows here, with how it went.
            </EmptyState>
          )
        ) : (
          <ScrollRegion label="Pushes" className="md:overflow-x-auto">
            <PushTable rows={data.items} timeZone={data.timeZone} dimmed={log.isPlaceholderData} />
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

function covered(row: ChannelPushRow): string {
  const dates =
    row.from && row.to
      ? row.from === row.to
        ? formatRateDate(row.from)
        : `${formatRateDate(row.from, false)} – ${formatRateDate(row.to)}`
      : 'no future dates'
  return `${row.roomTypes} · ${dates}`
}

function Result({ row, timeZone }: { row: ChannelPushRow; timeZone: string }) {
  const note =
    row.status === 'retrying' && row.nextAttemptAt
      ? `${row.message ?? ''} Retrying at ${clockIn(row.nextAttemptAt, timeZone)}.`
      : row.status === 'sent' && row.attempts > 1
        ? `Sent on attempt ${row.attempts}. First: ${row.message ?? 'failed'}`
        : row.status === 'failed' || row.status === 'covered'
          ? row.message
          : null
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <StatusBadge tone={channelPushTone(row.status)}>
        {CHANNEL_PUSH_STATUS_LABELS[row.status]}
      </StatusBadge>
      {note ? <span className="text-sm text-text-2">{note.trim()}</span> : null}
      {row.providerTaskIds.length > 0 ? (
        <details className="text-sm text-text-2">
          <summary className="cursor-pointer max-lg:py-2.5">Channex reference</summary>
          {row.providerTaskIds.map((task) => (
            <span key={task} className="num block break-all select-all">
              {task}
            </span>
          ))}
        </details>
      ) : null}
    </span>
  )
}

function PushTable({
  rows,
  timeZone,
  dimmed,
}: {
  rows: readonly ChannelPushRow[]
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
            Kind
          </th>
          <th scope="col" className={TH}>
            What
          </th>
          <th scope="col" className={TH}>
            Result
          </th>
          <th scope="col" className={cn(TH, 'pr-5 text-right')}>
            Attempts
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
              {instantLabel(row.at, timeZone)}
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border font-medium max-md:order-1 max-md:border-0',
              )}
            >
              {CHANNEL_PUSH_KIND_LABELS[row.kind]}
              {row.requestedByName ? (
                <span className="block text-sm font-normal text-text-2">
                  by {row.requestedByName}
                </span>
              ) : null}
            </td>
            <td
              className={cn(
                TD,
                'border-b border-border max-md:order-3 max-md:col-span-2 max-md:border-0',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="num">{covered(row)}</span>
                <span className="text-sm text-text-2">{row.what.join(' · ')}</span>
              </span>
            </td>
            <td className={cn(TD, 'border-b border-border max-md:order-4 max-md:border-0')}>
              <Result row={row} timeZone={timeZone} />
            </td>
            <td
              className={cn(
                TD,
                'num border-b border-border pr-5 text-right text-text-2 max-md:order-5 max-md:border-0 max-md:text-sm',
              )}
            >
              <span className="md:sr-only">Attempts: </span>
              {row.attempts}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
