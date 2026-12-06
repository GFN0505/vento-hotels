// Notifications (design #29: Inbox view notifications, InboxNotifications, InboxNotificationsM;
// spec stage-2-notifications.md): a group page reached from the bell's See all. One hotel selected
// shows its alerts; All hotels shows every hotel the member sees. All or Needs action, newest
// first, 25 a page; the aside says what each role is alerted about (fixed in code, read only).
// Offline, what loaded stays on screen and Mark all read waits for the connection.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ROLE_INFO } from '@vento/shared'
import { BellOff, Check, WifiOff } from 'lucide-react'
import { useRef } from 'react'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { AlertRow } from './alert-row'
import { useMarkAllRead } from './bell'
import { alertTable } from './format'

export const NOTIFICATIONS_PAGE_SIZE = 25

export type NotificationsSearch = {
  filter?: 'action' | undefined
  page?: number | undefined
}
export type OnNotificationsSearch = (patch: Partial<NotificationsSearch>) => void

export function NotificationsPage({
  search,
  onSearch,
  userName,
}: {
  search: NotificationsSearch
  onSearch: OnNotificationsSearch
  userName: string
}) {
  const { scope } = useProperty()
  const me = useMe()
  const online = useOnline()
  useScopedTitle('Notifications')
  const propertyId = scopePropertyId(scope)
  const page = search.page ?? 1
  const needsAction = search.filter === 'action'
  const list = useQuery({
    ...orpc.notifications.list.queryOptions({
      input: {
        propertyId,
        page,
        pageSize: NOTIFICATIONS_PAGE_SIZE,
        ...(needsAction ? { needsAction: true } : {}),
      },
    }),
    enabled: scope !== undefined,
    placeholderData: keepWithinHotel(propertyId),
    refetchOnWindowFocus: true,
  })
  const approvals = useQuery({
    ...orpc.approvals.count.queryOptions({ input: { propertyId } }),
    enabled: scope !== undefined && me.has('front_desk'),
    placeholderData: keepWithinHotel(propertyId),
  })
  const markAll = useMarkAllRead()
  const table = useRef<HTMLElement>(null)
  const where = scope ? scopeName(scope) : ''
  const role = me.role ? ROLE_INFO[me.role].label : undefined
  const items = list.data?.items ?? []
  const unread = list.data?.unread ?? 0
  const waiting = approvals.data?.waiting ?? 0

  return (
    <div className="flex flex-col gap-5">
      {!online ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am"
        >
          <WifiOff className="mt-0.5 size-4 flex-none" aria-hidden="true" />
          <p>You're offline. New alerts show when you're back.</p>
        </div>
      ) : null}
      <PageHeader
        title="Notifications"
        description={[userName, role, where].filter(Boolean).join(' · ')}
        actions={
          <Button
            variant="default"
            disabled={unread === 0 || !online || markAll.isPending}
            onClick={() => markAll.mutate({ propertyId })}
            className="max-lg:h-11"
          >
            <Check className="size-4" aria-hidden="true" />
            Mark all read
          </Button>
        }
      />
      {waiting > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pri-line bg-pri-soft px-4 py-2.5">
          <span className="font-medium">
            {waiting} {waiting === 1 ? 'approval' : 'approvals'} waiting for you
          </span>
          <Link
            to="/approvals"
            className="inline-flex min-h-11 items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            Open approvals
          </Link>
        </div>
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
        <section
          aria-label="Alerts"
          className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="font-semibold">Alerts</h2>
            <div role="tablist" aria-label="Show" className="flex gap-1.5">
              <Pill
                selected={!needsAction}
                onClick={() => onSearch({ filter: undefined, page: undefined })}
              >
                All
              </Pill>
              <Pill
                selected={needsAction}
                onClick={() => onSearch({ filter: 'action', page: undefined })}
              >
                Needs action
                {list.data && list.data.needsAction > 0 ? (
                  <span className="num ml-1.5">{list.data.needsAction}</span>
                ) : null}
              </Pill>
            </div>
          </div>
          {list.isPending || !scope ? (
            <RowsSkeleton rows={5} label="Loading notifications" />
          ) : list.isError && !list.data ? (
            online ? (
              <div className="flex flex-col gap-2 p-4">
                <p className="font-medium">Couldn't load your notifications.</p>
                <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
              </div>
            ) : (
              <p className="p-4 text-text-2">Your notifications show again when you're back.</p>
            )
          ) : items.length === 0 ? (
            <EmptyState icon={BellOff} tone="brand" className="m-4 border-dashed">
              <span className="flex flex-col items-center gap-1">
                <span className="font-medium text-text">
                  {needsAction ? 'Nothing needs you right now' : 'Nothing waiting for you'}
                </span>
                <span>Approvals and alerts for your role show up here. You're all caught up.</span>
                <button
                  type="button"
                  onClick={() => table.current?.scrollIntoView({ behavior: 'smooth' })}
                  className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline lg:min-h-0"
                >
                  See what you're alerted about
                </button>
              </span>
            </EmptyState>
          ) : (
            <>
              <ul>
                {items.map((view) => (
                  <AlertRow key={view.id} view={view} showHotel={scope.kind === 'all'} />
                ))}
              </ul>
              {(list.data?.total ?? 0) > NOTIFICATIONS_PAGE_SIZE ? (
                <Pagination
                  page={page}
                  pageSize={NOTIFICATIONS_PAGE_SIZE}
                  total={list.data?.total ?? 0}
                  onPage={(next: number) => onSearch({ page: next })}
                />
              ) : null}
            </>
          )}
        </section>
        <section
          ref={table}
          aria-labelledby="alerted-about"
          className="min-w-0 rounded-lg border border-border bg-surface shadow-card"
        >
          <h2 id="alerted-about" className="border-b border-border px-4 py-3 font-semibold">
            What each role is alerted about
          </h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] tracking-[0.05em] text-text-3 uppercase">
                <th scope="col" className="px-4 py-2 font-semibold">
                  Alert
                </th>
                <th scope="col" className="px-4 py-2 font-semibold">
                  Who
                </th>
                <th scope="col" className="px-4 py-2 text-center font-semibold whitespace-nowrap">
                  In app
                </th>
              </tr>
            </thead>
            <tbody>
              {alertTable().map((row) => (
                <tr key={row.label} className="border-b border-border last:border-0">
                  <th scope="row" className="px-4 py-2.5 text-left font-medium">
                    {row.label}
                  </th>
                  <td className="px-4 py-2.5 text-text-2">{row.who}</td>
                  <td className="px-4 py-2.5 text-center">
                    <Check className="mx-auto size-4 text-em" aria-label="Yes" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-3 text-sm text-text-3">
            In the app only for now. WhatsApp for the GM comes when a provider is chosen.
          </p>
        </section>
      </div>
    </div>
  )
}

function Pill({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 items-center rounded-full border border-border px-3 text-sm font-medium text-text-2 lg:min-h-8',
        selected && 'border-pri-line bg-pri-soft text-pri-ink',
      )}
    >
      {children}
    </button>
  )
}
