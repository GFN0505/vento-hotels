// Set aside (spec: "The queue"): lines that aren't desk payments, with the category, the reason, who
// (or automatically, for terminal settlements) and where; Bring back with a reason.
import { useQuery } from '@tanstack/react-query'
import type { SetAsideView } from '@vento/shared'
import { Archive } from 'lucide-react'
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
import { useStepBack } from './use-step-back'

export function SetAsideList({ propertyId, search, onSearch }: ListProps) {
  const online = useOnline()
  const [bringing, setBringing] = useState<SetAsideView>()
  const list = useQuery(
    orpc.matching.setAside.list.queryOptions({
      input: { propertyId, page: search.page ?? 1, pageSize: 50 },
    }),
  )
  useStepBack(list.data, onSearch)
  if (list.isPending) return <RowsSkeleton label="Loading lines set aside" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  if (data.items.length === 0) {
    return (
      <EmptyState icon={Archive}>
        No lines set aside. Lines that aren't guest payments show here.
      </EmptyState>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul className="divide-y divide-border" aria-label="Set aside">
          {data.items.map((row) => (
            <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{row.line.from}</span>
                  <StatusBadge tone="slate">{row.categoryWords}</StatusBadge>
                </span>
                <span className="num text-sm text-text-2">
                  {when(row.line.date, row.line.time)} · {row.line.account}
                  {row.settlement
                    ? ` · ${row.settlement.terminal} · ${when(row.settlement.date)} settled ${money(row.settlement.total)}`
                    : ''}
                </span>
                <span className="text-sm text-text-3">
                  {row.auto ? 'Automatically' : row.byName} · {row.hotelName}
                  {row.reason ? ` · ${row.reason}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="num font-semibold">
                  {money(row.line.amount, row.line.currency)}
                </span>
                {row.canBringBack ? (
                  <Button
                    size="sm"
                    className="max-lg:h-11"
                    disabled={!online}
                    title={online ? undefined : NEEDS_CONNECTION}
                    onClick={() => setBringing(row)}
                  >
                    Bring back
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
      {bringing ? (
        <ReasonAction
          title={`Bring back ${money(bringing.line.amount, bringing.line.currency)}?`}
          description="The line goes back to Money in to be matched."
          label="Reason for bringing it back"
          confirmLabel="Bring back"
          done="Line brought back"
          run={(input) => api.matching.bringBack({ ...input, setAsideId: bringing.id })}
          onClose={() => setBringing(undefined)}
        />
      ) : null}
    </div>
  )
}
