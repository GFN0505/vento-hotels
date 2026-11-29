// Matched (spec: "The queue"): today's matches by default, how each was made, by whom and when, and
// Unmatch with a reason (the line and payment go back to the queue).
import { useQuery } from '@tanstack/react-query'
import type { MatchView } from '@vento/shared'
import { Link2, SearchX } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'
import { money, when } from './format'
import { ListError, RowsSkeleton } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import { ReasonAction } from './reason-action'
import type { ListProps } from './segment-list'

export function MatchedList({ propertyId, search, onSearch }: ListProps) {
  const online = useOnline()
  const [unmatching, setUnmatching] = useState<MatchView>()
  const list = useQuery(
    orpc.matching.matched.list.queryOptions({
      input: {
        propertyId,
        page: search.page ?? 1,
        pageSize: 50,
        ...(search.q ? { search: search.q } : {}),
      },
    }),
  )
  if (list.isPending) return <RowsSkeleton label="Loading matched" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  if (data.items.length === 0) {
    return search.q ? (
      <EmptyState
        icon={SearchX}
        action={
          <Button
            className="max-lg:h-11"
            onClick={() => onSearch({ q: undefined, page: undefined })}
          >
            Clear filters
          </Button>
        }
      >
        No matches match these filters.
      </EmptyState>
    ) : (
      <EmptyState icon={Link2}>Nothing matched today yet.</EmptyState>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul className="divide-y divide-border" aria-label="Matched">
          {data.items.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.paymentWords}</span>
                  <span className="num text-sm text-text-3">{m.reservationNumber}</span>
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
                {m.canUnmatch ? (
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
