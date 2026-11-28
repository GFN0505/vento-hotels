// Deposits held (design #34 Cash › deposits; spec "Deposits held"): a hotel page. Money received for
// stays not yet started, not revenue until applied: the total and its age bands, then each booking
// with what it holds, how it was paid and how old it is. Upcoming bookings open; cancelled and
// no-show ones need a decision: Refund or forfeit. Server-paginated, 50 a page; no export here
// (brick 15's report).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type DepositRow, formatRateDate, newId } from '@vento/shared'
import { AlertTriangle, Banknote, Hourglass, PiggyBank, SearchX } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { naira } from '@/components/folio/format'
import { RefundDialog } from '@/components/folio/posting-dialogs'
import { ReasonPills } from '@/components/folio/reason-pills'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'

export type DepositsSearch = { segment?: 'decision' | undefined; page?: number | undefined }

export function DepositsPage({
  search,
  onSearch,
}: {
  search: DepositsSearch
  onSearch: (patch: DepositsSearch) => void
}) {
  useScopedTitle('Deposits held')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <Skeleton />
  if (
    !me.can('payment.take') &&
    !me.can('leakage.view') &&
    !me.can('reservation.manage') &&
    !me.can('night_audit.run')
  ) {
    return <NoAccess what="deposits held" ask="Ask your GM." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Deposits held" scope="pick" />
        <PickHotel title="Deposits are held per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelDeposits
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      search={search}
      onSearch={onSearch}
    />
  )
}

function HotelDeposits({
  propertyId,
  search,
  onSearch,
}: {
  propertyId: string
  search: DepositsSearch
  onSearch: (patch: DepositsSearch) => void
}) {
  const online = useOnline()
  const [deciding, setDeciding] = useState<DepositRow>()
  const [refunding, setRefunding] = useState<DepositRow>()
  const [forfeiting, setForfeiting] = useState<DepositRow>()
  const list = useQuery(
    orpc.deposits.list.queryOptions({
      input: { propertyId, segment: search.segment ?? 'all', page: search.page ?? 1, pageSize: 50 },
    }),
  )
  const data = list.data
  if (list.isPending) return <Skeleton />
  if (!data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Deposits held" />
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => list.refetch()}
              loading={list.isFetching}
            >
              Try again
            </Button>
          }
        >
          {problemMessage(list.error)}
        </EmptyState>
      </div>
    )
  }
  const s = data.stats
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Deposits held"
        description={`${data.hotel.name} · money received for stays not yet started · not revenue until applied`}
      />
      {!online ? (
        <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Offline. Deposits held as last loaded; refunds and forfeits need a connection.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          icon={PiggyBank}
          label="Held"
          value={naira(s.held)}
          context={`${s.count} ${s.count === 1 ? 'booking' : 'bookings'}`}
          tone="violet"
        />
        <StatTile icon={Banknote} label="0–30 days" value={naira(s.recent)} tone="emerald" />
        <StatTile icon={Hourglass} label="31–90 days" value={naira(s.aging)} tone="amber" />
        <StatTile icon={AlertTriangle} label="Over 90 days" value={naira(s.old)} tone="slate" />
      </div>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Show</legend>
        {(
          [
            ['all', 'All'],
            ['decision', `Needs a decision ${s.needsDecision}`],
          ] as const
        ).map(([value, label]) => {
          const on = (search.segment ?? 'all') === value
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onSearch({ segment: value === 'all' ? undefined : value, page: undefined })
              }
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm lg:min-h-8',
                on
                  ? 'border-pri bg-pri-soft font-medium text-pri-ink'
                  : 'border-border bg-surface hover:bg-surface-2',
              )}
            >
              {label}
            </button>
          )
        })}
      </fieldset>
      {data.items.length === 0 ? (
        search.segment ? (
          <EmptyState
            icon={SearchX}
            action={
              <Button
                className="max-lg:h-11"
                onClick={() => onSearch({ segment: undefined, page: undefined })}
              >
                Clear filters
              </Button>
            }
          >
            No deposits match these filters.
          </EmptyState>
        ) : (
          <EmptyState icon={PiggyBank}>
            No deposits held at {data.hotel.name}. No guest money is waiting for a stay to start.
          </EmptyState>
        )
      ) : (
        <section
          aria-label="Deposits"
          className="overflow-hidden rounded-md border border-border bg-surface shadow-card"
        >
          <ul className="divide-y divide-border">
            {data.items.map((row) => (
              <li
                key={row.folioId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/reservations/$reservationId"
                      params={{ reservationId: row.reservationId }}
                      className="font-medium hover:text-pri-ink hover:underline"
                    >
                      {row.guestName}
                    </Link>
                    <span className="num text-sm text-text-3">{row.number}</span>
                    {row.needsDecision ? (
                      <StatusBadge tone="rose">Needs a decision</StatusBadge>
                    ) : null}
                  </span>
                  <span className="num text-sm text-text-2">
                    {row.status === 'confirmed'
                      ? `Arrives ${formatRateDate(row.arrival, false)}`
                      : row.status === 'cancelled'
                        ? 'cancelled'
                        : `no-show ${formatRateDate(row.arrival, false)}`}{' '}
                    · {row.paidBy} ·{' '}
                    <span
                      className={cn(
                        row.ageDays > 90 ? 'text-ro' : row.ageDays > 30 ? 'text-am' : undefined,
                      )}
                    >
                      {row.ageDays} {row.ageDays === 1 ? 'day' : 'days'}
                    </span>
                  </span>
                </div>
                <span className="flex items-center gap-3">
                  <span className="num font-semibold">{naira(row.held)}</span>
                  {row.needsDecision && (data.can.refund || data.can.forfeit) ? (
                    <Button
                      size="sm"
                      variant="primary"
                      className="max-lg:h-11"
                      disabled={!online}
                      onClick={() => setDeciding(row)}
                    >
                      Refund or forfeit
                    </Button>
                  ) : (
                    <Link
                      to="/folio/$stayId"
                      params={{ stayId: row.stayId }}
                      className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-2.5 text-sm font-medium hover:bg-surface-2 lg:h-7"
                      aria-label={`Open ${row.guestName}'s folio`}
                    >
                      Open
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize ? (
            <div className="flex items-center justify-between border-t border-border px-4 py-2 text-sm text-text-2">
              <span className="num">
                {(data.page - 1) * data.pageSize + 1}–
                {Math.min(data.total, data.page * data.pageSize)} of {data.total}
              </span>
              <span className="flex gap-2">
                <Button
                  size="sm"
                  disabled={data.page === 1}
                  onClick={() => onSearch({ page: data.page - 1 })}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={data.page * data.pageSize >= data.total}
                  onClick={() => onSearch({ page: data.page + 1 })}
                >
                  Next
                </Button>
              </span>
            </div>
          ) : null}
        </section>
      )}
      {deciding ? (
        <Dialog
          open
          onClose={() => setDeciding(undefined)}
          title={`${deciding.guestName} · ${naira(deciding.held)}`}
          description={`${deciding.number} · ${deciding.status === 'cancelled' ? 'cancelled' : 'no-show'} · ${deciding.paidBy}`}
          className="max-w-[480px]"
          footer={
            <div className="flex w-full flex-wrap justify-end gap-2">
              {data.can.forfeit ? (
                <Button
                  className="max-lg:h-11"
                  onClick={() => {
                    setForfeiting(deciding)
                    setDeciding(undefined)
                  }}
                >
                  Forfeit {naira(deciding.held)}
                </Button>
              ) : null}
              {data.can.refund ? (
                <Button
                  variant="primary"
                  className="max-lg:h-11"
                  onClick={() => {
                    setRefunding(deciding)
                    setDeciding(undefined)
                  }}
                >
                  Refund {naira(deciding.held)}
                </Button>
              ) : null}
            </div>
          }
        >
          <p className="text-sm text-text-2">
            Refund it to the guest, or keep it as hotel revenue with a reason.
          </p>
        </Dialog>
      ) : null}
      {refunding ? (
        <RefundDialog
          folioId={refunding.folioId}
          number={refunding.number}
          credit={refunding.held}
          payments={[]}
          timeZone="Africa/Lagos"
          onClose={() => setRefunding(undefined)}
        />
      ) : null}
      {forfeiting ? (
        <ForfeitDialog row={forfeiting} onClose={() => setForfeiting(undefined)} />
      ) : null}
    </div>
  )
}

function ForfeitDialog({ row, onClose }: { row: DepositRow; onClose: () => void }) {
  const client = useQueryClient()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const key = useRef(newId())
  const forfeit = useMutation(orpc.deposits.forfeit.mutationOptions())
  const submit = async () => {
    if (reason.trim().length < 3) return setProblem('Add a reason.')
    try {
      await forfeit.mutateAsync({
        idempotencyKey: key.current,
        folioId: row.folioId,
        reason: reason.trim(),
      })
      toast.success(`${naira(row.held)} forfeited`)
      void client.invalidateQueries({ queryKey: orpc.deposits.key() })
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Forfeit ${naira(row.held)} from ${row.guestName}'s ${row.status === 'cancelled' ? 'cancelled' : 'no-show'} booking?`}
      description="It's posted as hotel revenue with your name and reason."
      className="max-w-[520px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="max-lg:h-11"
            loading={forfeit.isPending}
            onClick={() => void submit()}
          >
            Forfeit {naira(row.held)}
          </Button>
        </div>
      }
    >
      <ReasonPills
        reasons={['Guest agreed', 'Non-refundable booking', 'No reply from the guest']}
        value={reason}
        onChange={setReason}
        error={problem}
      />
    </Dialog>
  )
}

function Skeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading deposits held"
      className="flex flex-col gap-4"
    >
      <span className="h-10 w-64 animate-pulse rounded-sm bg-surface-2" />
      <span className="h-24 animate-pulse rounded-md bg-surface-2" />
      <span className="h-64 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
