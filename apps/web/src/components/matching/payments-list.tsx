// Desk payments (spec: "The queue"): transfers and card payments the desk recorded that no bank or
// terminal line proves yet, with who took them, the confirmation, the age and the best line.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { DeskPaymentView } from '@vento/shared'
import { CheckCircle2, SearchX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { confidenceLabel, confidenceTone, money, when } from './format'
import { ListError, RowsSkeleton } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import type { ListProps } from './segment-list'
import { useMatch } from './use-match'
import { useStepBack } from './use-step-back'

export function PaymentsList({ propertyId, summary, search, onSearch, onOpen }: ListProps) {
  const online = useOnline()
  const list = useQuery(
    orpc.matching.payments.list.queryOptions({
      input: {
        propertyId,
        page: search.page ?? 1,
        pageSize: 50,
        ...(search.q ? { search: search.q } : {}),
      },
    }),
  )
  useStepBack(list.data, onSearch)
  const { match, pending } = useMatch(propertyId)
  if (list.isPending) return <RowsSkeleton label="Loading desk payments" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  if (data.items.length === 0) {
    return search.q ? (
      <EmptyState
        icon={SearchX}
        action={
          <Button
            className="max-lg:h-11"
            onClick={() => onSearch({ q: undefined, page: undefined })}
          >
            Clear filters
          </Button>
        }
      >
        No payments match these filters.
      </EmptyState>
    ) : (
      <EmptyState icon={CheckCircle2}>Every desk transfer and card payment is matched.</EmptyState>
    )
  }
  const accept = async (payment: DeskPaymentView) => {
    const s = payment.suggestion
    if (!s?.paymentId || !s.canAccept) return
    try {
      await match({ paymentId: payment.id, lineIds: s.lineIds, how: 'accepted' })
    } catch (error) {
      toast.error(problemMessage(error))
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul className="divide-y divide-border" aria-label="Desk payments">
          {data.items.map((payment) => {
            const s = payment.suggestion
            return (
              <li
                key={payment.id}
                className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    {payment.stayId ? (
                      <Link
                        to="/folio/$stayId"
                        params={{ stayId: payment.stayId }}
                        className="font-medium hover:text-pri-ink hover:underline"
                      >
                        {payment.guestName}
                      </Link>
                    ) : (
                      <span className="font-medium">{payment.guestName}</span>
                    )}
                    <span className="num text-sm text-text-3">
                      {payment.reservationNumber} · {payment.folio}
                    </span>
                    {payment.confirmation ? (
                      <StatusBadge
                        tone={payment.confirmation === 'Not confirmed' ? 'amber' : 'slate'}
                      >
                        {payment.confirmation}
                      </StatusBadge>
                    ) : null}
                  </span>
                  <span className="num text-sm text-text-2">
                    {when(payment.businessDate)} · {payment.methodWords} · taken by{' '}
                    {payment.takenBy} ·{' '}
                    <span className={cn(payment.over && 'text-ro')}>{payment.ageWords}</span>
                  </span>
                  {payment.fxWords ? (
                    <span className="num text-sm text-text-3">{payment.fxWords}</span>
                  ) : null}
                  {s ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <span
                        className={cn(
                          'break-words',
                          s.confidence === 'none' ? 'text-text-3' : 'text-text',
                        )}
                      >
                        {s.confidence === 'none' ? s.words : `Suggested line: ${s.words}`}
                      </span>
                      <StatusBadge tone={confidenceTone(s.confidence)}>
                        {confidenceLabel(s.confidence)}
                      </StatusBadge>
                    </span>
                  ) : null}
                  {s?.note ? <span className="text-sm text-am">{s.note}</span> : null}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="num font-semibold">
                    {money(payment.amount, payment.currency)}
                  </span>
                  {summary.can.match ? (
                    <>
                      {s?.paymentId && s.canAccept ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="max-lg:h-11"
                          disabled={!online || pending}
                          title={online ? undefined : NEEDS_CONNECTION}
                          onClick={() => void accept(payment)}
                        >
                          Match
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        title={online ? undefined : NEEDS_CONNECTION}
                        onClick={() => onOpen({ kind: 'find-line', payment })}
                      >
                        Find a line
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(page) => onSearch({ page })}
      />
    </div>
  )
}
