// Matched (spec: "The queue"): today's matches by default, how each was made, by whom and when, and
// Unmatch with a reason (the line and payment go back to the queue). A line received to a corporate
// account (brick 12) offers Reverse receipt instead.
import { useQuery } from '@tanstack/react-query'
import { addDays, formatRateDate, type MatchView } from '@vento/shared'
import { Link2, SearchX } from 'lucide-react'
import { useState } from 'react'
import { ReverseReceipt } from '@/components/corporate/reverse-receipt'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { Segmented } from '@/components/ui/segmented'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { money, when } from './format'
import { ListError, RowsSkeleton } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import { ReasonAction } from './reason-action'
import type { ListProps } from './segment-list'

export function MatchedList({ propertyId, summary, search, onSearch }: ListProps) {
  const online = useOnline()
  const [unmatching, setUnmatching] = useState<MatchView>()
  const [reversing, setReversing] = useState<MatchView>()
  const today = summary.hotel.businessDate
  const from = search.from ?? today
  const to = search.to ?? from
  const list = useQuery(
    orpc.matching.matched.list.queryOptions({
      input: {
        propertyId,
        page: search.page ?? 1,
        pageSize: 50,
        from,
        to,
        ...(search.q ? { search: search.q } : {}),
      },
    }),
  )
  const range = (
    <RangePicker
      today={today}
      from={from}
      to={to}
      onChange={(next) => onSearch({ ...next, page: undefined })}
    />
  )
  if (list.isPending) return <RowsSkeleton label="Loading matched" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  if (data.items.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {range}
        {search.q ? (
          <EmptyState
            icon={SearchX}
            action={
              <Button
                className="max-lg:h-11"
                onClick={() => onSearch({ q: undefined, page: undefined })}
              >
                Clear search
              </Button>
            }
          >
            No matches for this search on {rangeWords(from, to)}.
          </EmptyState>
        ) : (
          <EmptyState icon={Link2}>Nothing matched on {rangeWords(from, to)}.</EmptyState>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {range}
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul className="divide-y divide-border" aria-label="Matched">
          {data.items.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  {m.receipt ? (
                    // Brick 12: "City ledger · Acme Energy Ltd · CL-0001 · received by Kunle Ade"
                    <span className="font-medium">
                      City ledger · {m.receipt.accountName} · {m.receipt.accountNumber} · received
                      by {m.byName}
                    </span>
                  ) : (
                    <>
                      <span className="font-medium">{m.paymentWords}</span>
                      <span className="num text-sm text-text-3">{m.reservationNumber}</span>
                    </>
                  )}
                  <StatusBadge tone="emerald">{m.howWords}</StatusBadge>
                </span>
                <span className="num text-sm text-text-2">
                  {m.lines
                    .map(
                      (line) =>
                        `${when(line.date)} · ${line.from} · ${money(line.amount, m.currency)}`,
                    )
                    .join(' + ')}
                </span>
                <span className="text-sm text-text-3">
                  {m.byName} ·{' '}
                  {new Date(m.at).toLocaleString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Africa/Lagos',
                  })}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="num font-semibold">{money(m.amount, m.currency)}</span>
                {m.receipt?.canReverse ? (
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-lg:h-11"
                    disabled={!online}
                    title={online ? undefined : NEEDS_CONNECTION}
                    onClick={() => setReversing(m)}
                  >
                    Reverse receipt
                  </Button>
                ) : null}
                {m.canUnmatch && !m.receipt ? (
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-lg:h-11"
                    disabled={!online}
                    title={online ? undefined : NEEDS_CONNECTION}
                    onClick={() => setUnmatching(m)}
                  >
                    Unmatch
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(page) => onSearch({ page })}
      />
      {reversing?.receipt ? (
        <ReverseReceipt
          receiptId={reversing.receipt.receiptId}
          amount={reversing.amount}
          accountName={reversing.receipt.accountName}
          onClose={() => setReversing(undefined)}
        />
      ) : null}
      {unmatching ? (
        <ReasonAction
          title={`Unmatch ${money(unmatching.amount, unmatching.currency)} from ${unmatching.paymentWords}?`}
          description="The bank line and the payment go back to the queue. If nobody confirmed the transfer by hand, it's Not confirmed again."
          label="Reason for unmatching"
          confirmLabel="Unmatch"
          done="Unmatched · both back in the queue"
          run={(input) => api.matching.unmatch({ ...input, matchId: unmatching.id })}
          onClose={() => setUnmatching(undefined)}
        />
      ) : null}
    </div>
  )
}

const rangeWords = (from: string, to: string) =>
  from === to ? formatRateDate(from) : `${formatRateDate(from, false)}–${formatRateDate(to)}`

// Today (the hotel's business date), the last 7 days, or one day picked; kept in the address.
function RangePicker({
  today,
  from,
  to,
  onChange,
}: {
  today: string
  from: string
  to: string
  onChange: (range: { from: string | undefined; to: string | undefined }) => void
}) {
  const week = addDays(today, -6)
  const kind =
    from === today && to === today ? 'today' : from === week && to === today ? 'week' : 'day'
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Segmented
        label="Business dates"
        hideLabel
        value={kind}
        options={[
          { value: 'today', label: 'Today' },
          { value: 'week', label: 'Last 7 days' },
          { value: 'day', label: 'Pick a day' },
        ]}
        onChange={(next) =>
          onChange(
            next === 'today'
              ? { from: undefined, to: undefined }
              : next === 'week'
                ? { from: week, to: today }
                : { from: addDays(today, -1), to: addDays(today, -1) },
          )
        }
      />
      {kind === 'day' ? (
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-2">
          Business date
          <input
            type="date"
            value={from}
            max={today}
            onChange={(event) =>
              event.target.value
                ? onChange({ from: event.target.value, to: event.target.value })
                : undefined
            }
            className="h-11 rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none lg:h-8 lg:text-base"
          />
        </label>
      ) : null}
    </div>
  )
}
