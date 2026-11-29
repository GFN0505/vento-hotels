// Loading and error states shared by the segments.
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

export function RowsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-2">
      {[0, 1, 2, 3].map((n) => (
        <span key={n} className="h-16 animate-pulse rounded-md bg-surface-2" />
      ))}
    </div>
  )
}

export function ListError({ retry, retrying }: { retry: () => void; retrying: boolean }) {
  return (
    <EmptyState
      icon={AlertTriangle}
      action={
        <Button className="max-lg:h-11" onClick={retry} loading={retrying}>
          Try again
        </Button>
      }
    >
      Matching didn't load. Nothing changed. Try again.
    </EmptyState>
  )
}
