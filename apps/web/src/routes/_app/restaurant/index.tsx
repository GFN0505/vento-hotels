// Restaurant & bar opens on the Menu for whoever sets it up, and at the table map for waiters,
// cashiers and anyone on a shared tablet (Stage 3 brick 2).
import { createFileRoute, Link, Navigate } from '@tanstack/react-router'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { useMe } from '@/lib/me'
import { findModule, roleSees } from '@/lib/navigation'

export const Route = createFileRoute('/_app/restaurant/')({
  component: RestaurantIndex,
})

function RestaurantIndex() {
  const me = useMe()
  const entry = findModule('/restaurant')
  useScopedTitle('Restaurant & bar')
  if (me.isPending || !entry) return null
  // A tablet, or anyone who takes orders without setting up the menu, opens at the table map.
  if (me.can('pos.order') && (me.data?.device || !me.can('pos.setup'))) {
    return <Navigate to="/pos" replace />
  }
  if (me.can('pos.setup')) return <Navigate to="/restaurant/menu" replace />
  if (me.role && !roleSees(me.role, entry, me.can)) return <NoAccess what={entry.label} />
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={entry.label} badge={<StatusBadge>Coming soon</StatusBadge>} />
      <EmptyState
        icon={entry.icon}
        action={
          <Link
            to="/"
            className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-4 font-medium text-text hover:bg-surface-2 lg:h-9"
          >
            Back to home
          </Link>
        }
      >
        {entry.about}
      </EmptyState>
    </div>
  )
}
