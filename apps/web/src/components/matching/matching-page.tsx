// Payment matching (design #34 Cash › matching; spec "The queue"): a hotel page. The tiles, then
// the segments: Money in (bank and terminal lines not tied to a desk payment yet, oldest first,
// each with its best suggestion), Desk payments, Matched, Set aside and Imports. Readable with
// `payment.match` or `leakage.view`; importing and matching need a connection.
import { useQuery } from '@tanstack/react-query'
import type { DeskPaymentView, StatementLineView } from '@vento/shared'
import { AlertTriangle, Upload } from 'lucide-react'
import { lazy, Suspense, useCallback, useState } from 'react'
import { PickHotel } from '@/components/shell/pick-hotel'
import { type LeaveGuard, useLeaveGuard, useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { ImportSheet } from './import-sheet'
import { MatchSheet } from './match-sheet'
import { MatchingOffline } from './matching-offline'
import { MatchingSkeleton, MatchingTiles } from './matching-tiles'
import type { MatchingSearch, Segment } from './search'
import { SegmentList } from './segment-list'
import { SegmentTabs } from './segment-tabs'
import { SetAsideDialog } from './set-aside-dialog'

// Receive to city ledger (brick 12) loads when it's first opened.
const ReceiveSheet = lazy(() =>
  import('@/components/corporate/receive-sheet').then((m) => ({ default: m.ReceiveSheet })),
)

export type Opened =
  | { kind: 'import' }
  | { kind: 'find-payment'; line: StatementLineView }
  | { kind: 'find-line'; payment: DeskPaymentView }
  | { kind: 'set-aside'; line: StatementLineView }
  | { kind: 'receive'; line: StatementLineView }

export function MatchingPage({
  search,
  onSearch,
}: {
  search: MatchingSearch
  onSearch: (patch: MatchingSearch) => void
}) {
  useScopedTitle('Matching')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <MatchingSkeleton />
  if (!me.can('payment.match') && !me.can('leakage.view')) {
    return (
      <NoAccess
        what="payment matching"
        ask="Only a GM, finance or the owner can see payment matching."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Payment matching" scope="pick" />
        <PickHotel title="Payment matching is per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelMatching
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      search={search}
      onSearch={onSearch}
    />
  )
}

function HotelMatching({
  propertyId,
  search,
  onSearch,
}: {
  propertyId: string
  search: MatchingSearch
  onSearch: (patch: MatchingSearch) => void
}) {
  const online = useOnline()
  const [opened, setOpened] = useState<Opened>()
  const [leaving, setLeaving] = useState<() => void>()
  const summary = useQuery(orpc.matching.summary.queryOptions({ input: { propertyId } }))
  const segment: Segment = search.segment ?? 'lines'
  // The hotel switch closes an open sheet first (the import asks: nothing was imported yet).
  const guard: LeaveGuard = useCallback((proceed) => setLeaving(() => proceed), [])
  useLeaveGuard(opened ? guard : undefined)
  if (summary.isPending) return <MatchingSkeleton />
  if (!summary.data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Payment matching" />
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => summary.refetch()}
              loading={summary.isFetching}
            >
              Try again
            </Button>
          }
        >
          {knownProblem(summary.error)
            ? problemMessage(summary.error)
            : "Matching didn't load. Nothing changed. Try again."}
        </EmptyState>
      </div>
    )
  }
  const data = summary.data
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Payment matching"
        description={`${data.hotel.name} · bank and terminal lines and desk payments not tied together yet`}
        actions={
          data.can.import ? (
            <Button
              variant="primary"
              className="max-lg:h-11"
              disabled={!online}
              title={online ? undefined : 'Matching needs a connection.'}
              onClick={() => setOpened({ kind: 'import' })}
            >
              <Upload className="size-4" aria-hidden="true" />
              Import statement
            </Button>
          ) : null
        }
      />
      <MatchingOffline />
      <MatchingTiles summary={data} />
      <SegmentTabs
        segment={segment}
        onChange={(next) =>
          onSearch({
            segment: next === 'lines' ? undefined : next,
            page: undefined,
            q: undefined,
            from: undefined,
            to: undefined,
            done: undefined,
          })
        }
      />
      <SegmentList
        propertyId={propertyId}
        summary={data}
        segment={segment}
        search={search}
        onSearch={onSearch}
        onOpen={setOpened}
      />
      {opened?.kind === 'import' ? (
        <ImportSheet
          propertyId={propertyId}
          leaving={leaving}
          onLeaveCancelled={() => setLeaving(undefined)}
          onClose={() => {
            setOpened(undefined)
            leaving?.()
            setLeaving(undefined)
          }}
          onReview={() => {
            setOpened(undefined)
            onSearch({ segment: undefined, page: undefined, q: undefined })
          }}
        />
      ) : null}
      {opened?.kind === 'find-payment' || opened?.kind === 'find-line' ? (
        <MatchSheet
          propertyId={propertyId}
          from={
            opened.kind === 'find-payment' ? { line: opened.line } : { payment: opened.payment }
          }
          onClose={() => {
            setOpened(undefined)
            leaving?.()
            setLeaving(undefined)
          }}
        />
      ) : null}
      {opened?.kind === 'receive' ? (
        <Suspense fallback={null}>
          <ReceiveSheet
            from={{ line: opened.line }}
            propertyId={propertyId}
            onClose={() => {
              setOpened(undefined)
              leaving?.()
              setLeaving(undefined)
            }}
          />
        </Suspense>
      ) : null}
      {opened?.kind === 'set-aside' ? (
        <SetAsideDialog
          propertyId={propertyId}
          line={opened.line}
          onClose={() => {
            setOpened(undefined)
            leaving?.()
            setLeaving(undefined)
          }}
        />
      ) : null}
    </div>
  )
}

// A problem the API words for people (no access, the hotel archived or gone, the module off);
// anything else is "didn't load".
function knownProblem(error: unknown): boolean {
  const code = errorCode(error)
  if (code === 'PROPERTY_NOT_FOUND' || code === 'PROPERTY_ARCHIVED' || code === 'FEATURE_OFF') {
    return true
  }
  return (error as { status?: unknown } | null)?.status === 403
}
