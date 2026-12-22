// Money in, formerly Bank lines (spec: "The queue"): bank and terminal lines not tied to a desk payment yet, oldest
// first, each with its best suggestion and confidence, its age (rose past the hotel's threshold),
// and Match (the suggestion, one click with Undo), Find a payment and Set aside. A company's
// transfer also offers Receive to city ledger (brick 12, R). Keys: ↑↓ move, ↵ match, F find,
// S set aside, R receive. A table on wide screens, cards on phones (one list for both).
import { useQuery } from '@tanstack/react-query'
import type { StatementLineView } from '@vento/shared'
import { CheckCircle2, Landmark, SearchX } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { SUGGESTION_REASONS } from '@/components/corporate/format'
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

const RECEIVE_OFFLINE = 'Receiving needs a connection.'

export function LinesList({ propertyId, summary, search, onSearch, onOpen }: ListProps) {
  const online = useOnline()
  const list = useQuery(
    orpc.matching.lines.list.queryOptions({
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
  const listRef = useRef<HTMLUListElement>(null)
  // After ↵, F or S on a row: once that row leaves the list (matched or set aside), focus goes to
  // its neighbour instead of the top of the page.
  const handoff = useRef<{ from: string; to: string | undefined }>(undefined)
  const items = list.data?.items
  useEffect(() => {
    const move = handoff.current
    if (!move || !items || items.some((line) => line.id === move.from)) return
    handoff.current = undefined
    const target = move.to
      ? listRef.current?.querySelector<HTMLLIElement>(`li[data-row="${move.to}"]`)
      : listRef.current?.querySelector<HTMLLIElement>('li[data-row]')
    target?.focus()
  }, [items])
  if (list.isPending) return <RowsSkeleton label="Loading bank lines" />
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  const can = summary.can.match && online
  if (data.items.length === 0) {
    if (search.q) {
      return (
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
          No lines match these filters.
        </EmptyState>
      )
    }
    if (summary.neverImported) {
      return (
        <EmptyState
          icon={Landmark}
          tone="brand"
          action={
            summary.can.import ? (
              <Button
                variant="primary"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => onOpen({ kind: 'import' })}
              >
                Import statement
              </Button>
            ) : undefined
          }
        >
          No statements imported yet. Import your bank statement and terminal report to check that
          desk transfers and card payments reached the hotel's accounts.
        </EmptyState>
      )
    }
    return (
      <EmptyState
        icon={CheckCircle2}
        action={
          <Button
            className="max-lg:h-11"
            onClick={() => onSearch({ segment: 'matched', page: undefined, q: undefined })}
          >
            See matched today
          </Button>
        }
      >
        Nothing to match. Every bank and terminal line is tied to a payment or set aside.
      </EmptyState>
    )
  }
  const accept = async (line: StatementLineView) => {
    const s = line.suggestion
    if (!s?.paymentId || !s.canAccept) return
    try {
      await match({ paymentId: s.paymentId, lineIds: s.lineIds, how: 'accepted' })
    } catch (error) {
      toast.error(problemMessage(error))
    }
  }
  const onKey = (event: KeyboardEvent<HTMLLIElement>, line: StatementLineView) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLLIElement>('li[data-row]') ?? [])]
    const at = rows.indexOf(event.currentTarget)
    if (event.target !== event.currentTarget) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      rows[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    } else if (!can) {
      return
    } else if (['enter', 'f', 's', 'r'].includes(event.key.toLowerCase())) {
      handoff.current = {
        from: line.id,
        to: (rows[at + 1] ?? rows[at - 1])?.dataset.row,
      }
    }
    if (!can || event.key === 'ArrowDown' || event.key === 'ArrowUp') return
    if (event.key === 'Enter') {
      event.preventDefault()
      void accept(line)
    } else if (event.key.toLowerCase() === 'f') {
      event.preventDefault()
      onOpen({ kind: 'find-payment', line })
    } else if (event.key.toLowerCase() === 's') {
      event.preventDefault()
      onOpen({ kind: 'set-aside', line })
    } else if (event.key.toLowerCase() === 'r' && line.canReceive) {
      event.preventDefault()
      onOpen({ kind: 'receive', line })
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
        <ul ref={listRef} className="divide-y divide-border" aria-label="Money in">
          {data.items.map((line) => {
            const s = line.suggestion
            return (
              <li
                key={line.id}
                data-row={line.id}
                aria-keyshortcuts={`ArrowUp ArrowDown Enter F S${line.canReceive ? ' R' : ''}`}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the queue's keys work on the focused row.
                tabIndex={0}
                onKeyDown={(event) => onKey(event, line)}
                className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-words">{line.from}</span>
                    {line.sharedWith.length ? (
                      <StatusBadge tone="slate">
                        Shared with {line.sharedWith.join(', ')}
                      </StatusBadge>
                    ) : null}
                  </span>
                  <span className="num text-sm text-text-2">
                    {when(line.date, line.time)} · {line.account}
                    {line.reference ? ` · ref ${line.reference}` : ''}
                    {line.rrn ? ` · RRN ${line.rrn}` : ''} ·{' '}
                    <span className={cn(line.over && 'text-ro')}>{line.ageWords}</span>
                  </span>
                  {s ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <span
                        className={cn(
                          'break-words',
                          s.confidence === 'none' ? 'text-text-3' : 'text-text',
                        )}
                      >
                        {s.confidence === 'none' ? s.words : `Suggested: ${s.words}`}
                      </span>
                      <StatusBadge tone={confidenceTone(s.confidence)}>
                        {confidenceLabel(s.confidence)}
                      </StatusBadge>
                    </span>
                  ) : null}
                  {s?.note ? <span className="text-sm text-am">{s.note}</span> : null}
                  {line.cityLedger ? (
                    <span className="text-sm break-words">
                      Suggested: City ledger · {line.cityLedger.name} ·{' '}
                      {SUGGESTION_REASONS[line.cityLedger.reason]}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="num font-semibold">{money(line.amount, line.currency)}</span>
                  {line.canReceive ? (
                    <Button
                      size="sm"
                      variant={
                        line.cityLedger && !(s?.paymentId && s.canAccept) ? 'primary' : 'default'
                      }
                      className="max-lg:h-11"
                      disabled={!online}
                      title={online ? undefined : RECEIVE_OFFLINE}
                      aria-keyshortcuts="R"
                      onClick={() => onOpen({ kind: 'receive', line })}
                    >
                      Receive to city ledger
                    </Button>
                  ) : null}
                  {summary.can.match ? (
                    <>
                      {s?.paymentId && s.canAccept ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="max-lg:h-11"
                          disabled={!online || pending}
                          title={online ? undefined : NEEDS_CONNECTION}
                          onClick={() => void accept(line)}
                        >
                          Match
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        title={online ? undefined : NEEDS_CONNECTION}
                        onClick={() => onOpen({ kind: 'find-payment', line })}
                      >
                        Find a payment
                      </Button>
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        title={online ? undefined : NEEDS_CONNECTION}
                        onClick={() => onOpen({ kind: 'set-aside', line })}
                      >
                        Set aside
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      {!online ? <p className="text-sm text-text-3">{NEEDS_CONNECTION}</p> : null}
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(page) => onSearch({ page })}
      />
    </div>
  )
}
