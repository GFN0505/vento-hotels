// The approvals part of the bell (design: InboxBell; spec stage-1-approvals.md, "Bell and inbox"):
// how many requests wait for you at the selected hotel (every hotel you see with All hotels), and
// the menu's Waiting for you and Your requests. The bell itself is components/notifications/bell.tsx
// (Stage 2 brick 6), which adds the alerts.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type ApprovalView,
  isCashSubject,
  isFolioSubject,
  isWaiverSubject,
  PENALTY_KIND_LABELS,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { useProperty } from '@/components/shell/property-context'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { keepWithinHotel, scopeName, scopePropertyId } from '@/lib/scope'
import { useOnline } from '@/offline/connection'
import { age, FOLIO_WORDS, naira, yourRequestLine } from './format'

// Polled every 30 seconds and on focus, as a background read (session-guard.ts).
export const BELL_POLL_MS = 30_000

// Approvals waiting for you at the selected hotel, for the bell's badge. Off without front desk
// (the approval kinds so far ship with it).
export function useApprovalsWaiting() {
  const me = useMe()
  const { scope } = useProperty()
  const online = useOnline()
  const propertyId = scopePropertyId(scope)
  const enabled = me.has('front_desk') && scope !== undefined
  const count = useQuery({
    ...orpc.approvals.count.queryOptions({ input: { propertyId } }),
    enabled: enabled && online,
    refetchInterval: BELL_POLL_MS,
    refetchOnWindowFocus: true,
    placeholderData: keepWithinHotel(propertyId),
    retry: false,
  })
  return { enabled, waiting: enabled ? (count.data?.waiting ?? 0) : 0 }
}

// The bell's approvals (spec stage-1-approvals.md, "Bell and inbox"): up to 5 waiting for you, then
// your own requests of today with Continue booking. `children` (the alerts) sit between the two.
export function BellApprovals({
  propertyId,
  onDone,
  children,
}: {
  propertyId: string | undefined
  onDone: () => void
  children?: ReactNode
}) {
  const waiting = useQuery(
    orpc.approvals.list.queryOptions({ input: { view: 'waiting', propertyId, pageSize: 5 } }),
  )
  const mine = useQuery(
    orpc.approvals.list.queryOptions({
      input: { view: 'asked', propertyId, today: true, pageSize: 5 },
    }),
  )
  const online = useOnline()
  const { scope } = useProperty()
  const where = scope ? scopeName(scope) : ''
  const hotel = (view: ApprovalView) => ({ hotel: view.propertyId })
  // Never "all caught up" when the list couldn't be read: offline or failed says so.
  const unread = (query: { data?: unknown; isError: boolean }) =>
    query.data === undefined && (!online || query.isError)
  const trouble = !online ? (
    <p className="px-4 pb-3 text-sm text-am">
      You're offline. Approvals show again when you're back.
    </p>
  ) : (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
      <span className="text-ro">Couldn't load approvals at {where}.</span>
      <button
        type="button"
        onClick={() => {
          void waiting.refetch()
          void mine.refetch()
        }}
        className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline lg:min-h-0"
      >
        Try again
      </button>
    </div>
  )
  return (
    <>
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
        <h3 className="text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
          Waiting for you
        </h3>
        <Link
          to="/approvals"
          onClick={onDone}
          className="inline-flex min-h-11 items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
        >
          All approvals
        </Link>
      </div>
      {unread(waiting) ? (
        trouble
      ) : waiting.isPending ? (
        <span className="mx-4 my-2 block h-12 animate-pulse rounded-sm bg-surface-2" />
      ) : (waiting.data?.items.length ?? 0) === 0 ? (
        <div className="px-4 pb-3">
          <p className="font-medium">Nothing waiting for you</p>
          <p className="text-sm text-text-3">You're all caught up.</p>
        </div>
      ) : (
        <ul>
          {waiting.data?.items.map((view) => (
            <li
              key={view.id}
              className="flex items-start gap-2.5 border-b border-border bg-pri-soft px-4 py-3"
            >
              <span aria-hidden="true" className="mt-1.5 size-2 flex-none rounded-full bg-pri" />
              <div className="flex min-w-0 grow flex-col gap-0.5">
                <span className="font-medium">
                  {isCashSubject(view.subject)
                    ? `${naira(view.subject.difference)} cash difference waiting for you`
                    : isFolioSubject(view.subject)
                      ? `${FOLIO_WORDS[view.subject.folioAction]} ${naira(view.subject.amount)} waiting for you`
                      : isWaiverSubject(view.subject)
                        ? 'Penalty waiver waiting for you'
                        : `${view.subject.percent}% discount waiting for you`}
                </span>
                <span className="num truncate text-sm text-text-2">
                  {view.requester.name} ·{' '}
                  {isCashSubject(view.subject)
                    ? view.subject.shiftNumber === null
                      ? view.subject.drawerName
                      : `Shift ${view.subject.shiftNumber}`
                    : isFolioSubject(view.subject)
                      ? `${view.subject.guestName} · ${view.subject.reservationNumber}`
                      : isWaiverSubject(view.subject)
                        ? `${PENALTY_KIND_LABELS[view.subject.penalty.kind]} · ${view.subject.reservationNumber}`
                        : view.subject.guestName}{' '}
                  · {age(view.requestedAt)}
                </span>
                <Link
                  to="/approvals"
                  search={{ id: view.id, ...hotel(view) }}
                  onClick={onDone}
                  className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
                >
                  Review
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {children}
      {unread(mine) && !unread(waiting) ? (
        <>
          <h3 className="px-4 pt-3 pb-1 text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
            Your requests
          </h3>
          {trouble}
        </>
      ) : null}
      {(mine.data?.items.length ?? 0) > 0 ? (
        <>
          <h3 className="px-4 pt-3 pb-1 text-[11px] font-semibold tracking-[0.05em] text-text-3 uppercase">
            Your requests
          </h3>
          <ul>
            {mine.data?.items.map((view) => {
              const resumable =
                view.status === 'pending' || (view.status === 'approved' && !view.usedAt)
              return (
                <li
                  key={view.id}
                  className="flex items-start gap-2.5 border-b border-border px-4 py-3 last:border-0"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 size-2 flex-none rounded-full',
                      view.status === 'approved'
                        ? 'bg-em-dot'
                        : view.status === 'pending'
                          ? 'bg-am-dot'
                          : 'bg-sl-dot',
                    )}
                  />
                  <div className="flex min-w-0 grow flex-col gap-0.5">
                    <span className="break-words">{yourRequestLine(view)}</span>
                    <span className="num text-sm text-text-3">{age(view.requestedAt)}</span>
                    {resumable && !view.hotelArchived ? (
                      <Link
                        to="/reservations"
                        search={{ sheet: 'new', approval: view.id, ...hotel(view) }}
                        onClick={onDone}
                        className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
                      >
                        Continue booking
                      </Link>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      ) : null}
    </>
  )
}
