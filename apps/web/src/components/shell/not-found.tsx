// An address that isn't a page, for someone signed in (round 2, N5): said inside the app, with its
// menu, so it never looks like the sign-in page.
import { Link } from '@tanstack/react-router'
import { MapPinOff } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { usePageTitle } from '@/lib/title'

export function InAppNotFound() {
  usePageTitle('Page not found')
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Page not found" />
      <EmptyState
        icon={MapPinOff}
        action={
          <Link
            to="/"
            className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-4 font-medium text-text hover:bg-surface-2 lg:h-9"
          >
            Go to home
          </Link>
        }
      >
        The link may be old, or the page has moved.
      </EmptyState>
    </div>
  )
}
