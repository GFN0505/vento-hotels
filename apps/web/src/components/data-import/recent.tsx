// Recent imports at the hotel (design ImportPick): kind and file, when, by whom, rows, and whether
// it can still be undone. Opening one shows its result.
import { useQuery } from '@tanstack/react-query'
import { DATA_IMPORT_KIND_INFO, type DataImportJob } from '@vento/shared'
import { FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { clock, count, KIND_ICONS } from './format'

export function RecentImports({
  propertyId,
  onOpen,
}: {
  propertyId: string
  onOpen: (job: DataImportJob) => void
}) {
  const [page, setPage] = useState(1)
  // Read afresh each time the page shows it: an import may have just been applied or undone.
  const list = useQuery({
    ...orpc.dataImport.list.queryOptions({ input: { propertyId, page, pageSize: 10 } }),
    refetchOnMount: 'always',
  })
  const open = async (id: string) => {
    try {
      onOpen(await api.dataImport.get({ jobId: id }))
    } catch (error) {
      toast.error(problemMessage(error))
    }
  }
  return (
    <section className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
      <h2 className="border-b border-border px-4 py-3 text-md font-semibold">Recent imports</h2>
      {list.isPending ? (
        <RowsSkeleton rows={3} label="Loading recent imports" />
      ) : !list.data ? (
        <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
      ) : list.data.items.length === 0 ? (
        <div className="p-4">
          <EmptyState icon={FileSpreadsheet}>
            Nothing imported yet. Start with rooms, then guests and companies, then future
            reservations and opening balances. Each import can be undone for 24 hours.
          </EmptyState>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border" aria-label="Recent imports">
            {list.data.items.map((job) => {
              const info = DATA_IMPORT_KIND_INFO[job.kind]
              const Icon = KIND_ICONS[job.kind]
              return (
                <li key={job.id}>
                  <button
                    type="button"
                    onClick={() => void open(job.id)}
                    className="flex w-full min-h-11 flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-surface-2"
                  >
                    <Icon className="size-4 flex-none text-text-3" aria-hidden="true" />
                    <span className="flex min-w-0 grow basis-56 flex-col">
                      <span className="font-medium break-words">
                        {info.label} · {job.fileName}
                      </span>
                      <span className="num text-sm text-text-3">
                        {clock(job.at)} · {job.byName} · {count(job.counts.applied, 'row', 'rows')}
                      </span>
                    </span>
                    {job.status === 'undone' ? (
                      <StatusBadge tone="slate">Undone</StatusBadge>
                    ) : job.canUndo && job.undoUntil ? (
                      <StatusBadge tone="emerald">
                        Applied · undo until {clock(job.undoUntil)}
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="slate">Undo window closed</StatusBadge>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
          {list.data.total > list.data.pageSize ? (
            <div className="border-t border-border px-4 py-2">
              <Pagination
                page={list.data.page}
                pageSize={list.data.pageSize}
                total={list.data.total}
                onPage={setPage}
              />
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
