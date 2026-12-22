// The bell in the top bar (design #29 InboxBell; spec stage-2-notifications.md): one bell for
// everyone. The badge counts approvals waiting for you plus unread alerts at the selected hotel
// (every hotel you see with All hotels), polled every 30 seconds and on focus as background reads.
// The menu: Mark all read and See all, approvals waiting for you, the 5 newest alerts, then your own
// requests of today.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Bell as BellIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  BELL_POLL_MS,
  BellApprovals,
  useApprovalsWaiting,
} from '@/components/approvals/bell-approvals'
import { useProperty } from '@/components/shell/property-context'
import { orpc } from '@/lib/api'
import { keepWithinHotel, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { AlertRow } from './alert-row'

export function useUnreadAlerts() {
  const { scope } = useProperty()
  const online = useOnline()
  const propertyId = scopePropertyId(scope)
  const count = useQuery({
    ...orpc.notifications.count.queryOptions({ input: { propertyId } }),
    enabled: scope !== undefined && online,
    refetchInterval: BELL_POLL_MS,
    refetchOnWindowFocus: true,
    placeholderData: keepWithinHotel(propertyId),
    retry: false,
  })
  return count.data?.unread ?? 0
}

export function useMarkAllRead() {
  const client = useQueryClient()
  return useMutation({
    ...orpc.notifications.markAllRead.mutationOptions(),
    onSettled: () => void client.invalidateQueries({ queryKey: orpc.notifications.key() }),
  })
}

function bellLabel(waiting: number, unread: number) {
  const parts = [
    waiting > 0 ? `${waiting} ${waiting === 1 ? 'approval' : 'approvals'} waiting for you` : '',
    unread > 0 ? `${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : '',
  ].filter(Boolean)
  // The badge's own figure leads, so the name holds what's on screen ("3", "9+").
  const total = waiting + unread
  return parts.length
    ? `Notifications, ${total > 9 ? '9+' : total} new: ${parts.join(', ')}`
    : 'Notifications, nothing new'
}

export function Bell() {
  const { scope } = useProperty()
  const approvals = useApprovalsWaiting()
  const unread = useUnreadAlerts()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    function onOutside(event: Event) {
      if (root.current?.contains(event.target as Node)) return
      const hadFocus = root.current?.contains(document.activeElement) ?? false
      setOpen(false)
      // A click on nothing focusable would drop focus to the page: give it back to the bell.
      if (hadFocus && event.type === 'pointerdown') {
        setTimeout(() => {
          if (document.activeElement === document.body) trigger.current?.focus()
        })
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('focusin', onOutside)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('focusin', onOutside)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (scope === undefined) return null
  const total = approvals.waiting + unread
  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-label={bellLabel(approvals.waiting, unread)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="relative grid size-11 place-items-center rounded-md text-text-2 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:size-9"
      >
        <BellIcon className="size-[18px]" aria-hidden="true" />
        {total > 0 ? (
          <span
            aria-hidden="true"
            className="num absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-ro px-1 text-[10px] leading-none font-bold text-surface lg:top-0 lg:right-0"
          >
            {total > 9 ? '9+' : total}
          </span>
        ) : null}
      </button>
      {open ? (
        <BellPanel
          id={panelId}
          approvals={approvals.enabled}
          unread={unread}
          onDone={() => setOpen(false)}
        />
      ) : null}
    </div>
  )
}

function BellPanel({
  id,
  approvals,
  unread,
  onDone,
}: {
  id: string
  approvals: boolean
  unread: number
  onDone: () => void
}) {
  const { scope } = useProperty()
  const propertyId = scopePropertyId(scope)
  const online = useOnline()
  const markAll = useMarkAllRead()
  const seeAll = useRef<HTMLAnchorElement>(null)
  // Opening moves focus into the panel, on its one control that is always there.
  useEffect(() => seeAll.current?.focus(), [])
  const alerts = (
    <BellAlerts propertyId={propertyId} allHotels={scope?.kind === 'all'} onDone={onDone} />
  )
  return (
    <section
      id={id}
      aria-label="Notifications"
      className="absolute top-[calc(100%+6px)] right-0 z-30 flex max-h-[min(560px,calc(100dvh-80px))] w-[min(400px,calc(100vw-24px))] flex-col overflow-hidden rounded-md border border-border bg-surface shadow-[var(--shadow-lg)] max-sm:fixed max-sm:top-14 max-sm:right-3"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-semibold">Notifications</h2>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={unread === 0 || !online || markAll.isPending}
            onClick={() => markAll.mutate({ propertyId })}
            className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-pri-ink hover:underline disabled:cursor-default disabled:no-underline disabled:text-text-3 lg:min-h-0"
          >
            Mark all read
          </button>
          <Link
            ref={seeAll}
            to="/notifications"
            onClick={onDone}
            className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            See all
          </Link>
        </div>
      </header>
      <div className="overflow-y-auto">
        {approvals ? (
          <BellApprovals propertyId={propertyId} onDone={onDone}>
            {alerts}
          </BellApprovals>
        ) : (
          alerts
        )}
      </div>
    </section>
  )
}

function BellAlerts({
  propertyId,
  allHotels,
  onDone,
}: {
  propertyId: string | undefined
  allHotels: boolean
  onDone: () => void
}) {
  const online = useOnline()
  const list = useQuery(
    orpc.notifications.list.queryOptions({ input: { propertyId, pageSize: 5 } }),
  )
  return (
    <>
      <h3 className="px-4 pt-3 pb-1 text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
        Alerts
      </h3>
      {list.data === undefined && (!online || list.isError) ? (
        !online ? (
          <p className="px-4 pb-3 text-sm text-am">
            You're offline. New alerts show when you're back.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
            <span className="text-ro">Couldn't load your alerts.</span>
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline lg:min-h-0"
            >
              Try again
            </button>
          </div>
        )
      ) : list.isPending ? (
        <span className="mx-4 my-2 block h-12 animate-pulse rounded-sm bg-surface-2" />
      ) : (list.data?.items.length ?? 0) === 0 ? (
        <p className="px-4 pb-3 text-sm text-text-3">No alerts for you.</p>
      ) : (
        <ul>
          {list.data?.items.map((view) => (
            <AlertRow key={view.id} view={view} showHotel={allHotels} onOpen={onDone} />
          ))}
        </ul>
      )}
    </>
  )
}
