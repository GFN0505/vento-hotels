// Imports (spec: "The queue"): each statement and report imported, what it covered and what matched
// automatically; Undo import (within 24 hours, with a reason) and Download errors for skipped rows.
import { useQuery } from '@tanstack/react-query'
import type { ImportJobView } from '@vento/shared'
import { FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { when } from './format'
import { ListError, RowsSkeleton } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import { ReasonAction } from './reason-action'
import type { ListProps } from './segment-list'

export async function downloadErrors(jobId: string) {
  try {
    const file = await api.imports.errors({ jobId })
    const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv' }))
    const link = document.createElement('a')
    link.href = url
    link.download = file.fileName
    link.click()
    URL.revokeObjectURL(url)
  } catch (error) {
    toast.error(problemMessage(error))
  }
}

const clock = (at: string) =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })

export function ImportsList({ propertyId, summary, search, onSearch, onOpen }: ListProps) {
  const online = useOnline()
  const [undoing, setUndoing] = useState<ImportJobView>()
  const list = useQuery(
    orpc.matching.imports.list.queryOptions({
      input: { propertyId, page: search.page ?? 1, pageSize: 50 },
    }),
  )
  if (list.isPending) return <RowsSkeleton label="Loading imports" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  if (data.items.length === 0) {
    return (
      <EmptyState
        icon={FileSpreadsheet}
        action={
          summary.can.import ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => onOpen({ kind: 'import' })}
            >
              Import statement
            </Button>
          ) : undefined
        }
      >
        No statements imported yet.
      </EmptyState>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul className="divide-y divide-border" aria-label="Imports">
          {data.items.map((job) => (
            <li key={job.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{job.source}</span>
                  {job.status === 'undone' ? <StatusBadge tone="slate">Undone</StatusBadge> : null}
                </span>
                <span className="num text-sm text-text-2">
                  {job.from && job.to
                    ? job.from === job.to
                      ? when(job.from)
                      : `${when(job.from)}–${when(job.to)}`
                    : ''}{' '}
                  · {job.result?.imported ?? 0} lines · {job.result?.matched ?? 0} matched
                  automatically
                </span>
                <span className="text-sm text-text-3">
                  Imported by {job.byName} · {clock(job.at)}
                  {job.undoneReason ? ` · undone: ${job.undoneReason}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {job.counts.problems ? (
                  <Button
                    size="sm"
                    className="max-lg:h-11"
                    onClick={() => void downloadErrors(job.id)}
                  >
                    Download errors
                  </Button>
                ) : null}
                {job.canUndo ? (
                  <Button
                    size="sm"
                    variant="danger"
                    className="max-lg:h-11"
                    disabled={!online}
                    title={online ? undefined : NEEDS_CONNECTION}
                    onClick={() => setUndoing(job)}
                  >
                    Undo import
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
      {undoing ? (
        <ReasonAction
          title="Undo this import?"
          description={`Its ${undoing.result?.imported ?? 0} lines and ${undoing.result?.matched ?? 0} automatic ${undoing.result?.matched === 1 ? 'match are' : 'matches are'} removed. The file was imported by ${undoing.byName} at ${clock(undoing.at)}.`}
          label="Reason for undoing"
          confirmLabel="Undo import"
          done="Import undone"
          run={(input) => api.imports.undo({ ...input, jobId: undoing.id })}
          onClose={() => setUndoing(undefined)}
        />
      ) : null}
    </div>
  )
}
