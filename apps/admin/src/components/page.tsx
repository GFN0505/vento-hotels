// Page pieces shared by the admin's pages: a header, a loading block and an error with Try again.

import { problemText } from '@admin/lib/api'
import { useTitle } from '@admin/lib/title'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

export function PageTitle({
  title,
  description,
  actions,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  useTitle(title)
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em]">{title}</h1>
        {description ? <p className="text-text-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      <span className="h-6 w-48 animate-pulse rounded-sm bg-surface-2" />
      <span className="h-40 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-md bg-ro-bg p-4 text-ro">
      <p>{problemText(error)}</p>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  )
}

// A plain bordered table that scrolls sideways on phones rather than squashing its columns.
export function Table({ label, children }: { label: string; children: ReactNode }) {
  return (
    // Focusable so keyboard users can scroll a wide table sideways on a phone.
    <section
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take focus (WCAG 2.1.1)
      tabIndex={0}
      aria-label={label}
      className="overflow-x-auto rounded-md border border-border bg-surface focus-visible:outline-2 focus-visible:outline-ring"
    >
      <table aria-label={label} className="w-full min-w-[640px] border-collapse text-left">
        {children}
      </table>
    </section>
  )
}

export const th = 'border-b border-border px-3 py-2 text-[12px] font-medium text-text-2'
export const td = 'border-b border-border px-3 py-2.5 align-top [tr:last-child>&]:border-b-0'

// "Nothing here" with a title line, on the hotel app's empty state.
export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <EmptyState icon={icon} action={action}>
      <p className="font-semibold text-text">{title}</p>
      {children ? <p>{children}</p> : null}
    </EmptyState>
  )
}
