// Loading and load-error states for Corporate accounts: skeletons in the final layout's shape (list
// rows, the account header, rates and ageing), so nothing shifts when the data arrives.
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { errorCode, problemMessage } from '@/lib/errors'

const bar = 'animate-pulse rounded-sm bg-surface-2'

export function ListSkeleton({ bare = false }: { bare?: boolean }) {
  const rows = (
    <div role="status" aria-busy="true" aria-label="Loading corporate accounts">
      {['a', 'b', 'c', 'd', 'e', 'f'].map((key) => (
        <div
          key={key}
          className="flex items-center gap-4 border-b border-border px-5 py-4 last:border-0"
        >
          <span className="flex flex-[2] flex-col gap-2">
            <span className={`h-3 w-40 ${bar}`} />
            <span className={`h-2.5 w-20 ${bar}`} />
          </span>
          <span className="flex flex-1 flex-col gap-2">
            <span className={`h-2.5 w-10 ${bar}`} />
            <span className={`h-1.5 w-full ${bar}`} />
          </span>
          <span className={`h-3 flex-1 ${bar} max-md:hidden`} />
          <span className={`h-3 flex-1 ${bar} max-xl:hidden`} />
          <span className={`h-3 flex-1 ${bar} max-xl:hidden`} />
        </div>
      ))}
    </div>
  )
  if (bare) return rows
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className={`h-4 w-28 ${bar}`} />
        <span className={`h-7 w-56 ${bar}`} />
      </div>
      <div className="rounded-md border border-border bg-surface shadow-card">{rows}</div>
    </div>
  )
}

export function AccountSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the corporate account"
      className="flex flex-col gap-4"
    >
      <div className="rounded-md border border-border bg-surface shadow-card">
        <div className="flex flex-col gap-2 px-5 py-5">
          <span className={`h-4 w-28 ${bar}`} />
          <span className={`h-7 w-64 ${bar}`} />
          <span className={`h-3 w-80 max-w-full ${bar}`} />
        </div>
        <div className="grid grid-cols-2 gap-4 border-t border-border px-5 py-4 lg:grid-cols-4">
          {['a', 'b', 'c', 'd'].map((key) => (
            <span key={key} className="flex flex-col gap-2">
              <span className={`h-2.5 w-16 ${bar}`} />
              <span className={`h-5 w-28 ${bar}`} />
            </span>
          ))}
        </div>
      </div>
      <span className={`h-40 ${bar}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <span className={`h-32 ${bar}`} />
        <span className={`h-32 ${bar}`} />
      </div>
    </div>
  )
}

// A problem the API words for people (no access, the account gone, the module off), or the page's
// own "didn't load" line, with Try again.
export function LoadProblem({
  error,
  fallback,
  onRetry,
  retrying,
}: {
  error: unknown
  fallback: string
  onRetry: () => void
  retrying: boolean
}) {
  const known = Boolean(errorCode(error)) || (error as { status?: unknown } | null)?.status === 403
  return (
    <EmptyState
      icon={AlertTriangle}
      className="m-4 border-dashed shadow-none"
      action={
        <Button className="max-lg:h-11" onClick={onRetry} loading={retrying}>
          Try again
        </Button>
      }
    >
      <span role="alert">{known ? problemMessage(error) : fallback}</span>
    </EmptyState>
  )
}
