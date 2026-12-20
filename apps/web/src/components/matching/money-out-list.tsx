// Money out (spec: stage-5-bank-reconciliation.md, "Matching money out"): debits on the company's
// naira accounts, oldest first. Each shows its suggestion (a bill payment or petty cash top-up with the
// same amount) with Accept, and Match to… and Bank charge. Done lists what was matched or posted, with
// Unmatch or Reverse (a reason) while the month isn't signed off.
import { useMutation, useQuery } from '@tanstack/react-query'
import { type DebitLineView, newId } from '@vento/shared'
import { ArrowUpRight, CheckCircle2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { money, when } from './format'
import { ListError, RowsSkeleton } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import { ChargeDialog, MatchDebitDialog } from './money-out-dialogs'
import { ReasonAction } from './reason-action'
import type { ListProps } from './segment-list'
import { useRefreshMatching } from './use-match'
import { useStepBack } from './use-step-back'

type Opened =
  | { kind: 'match'; line: DebitLineView }
  | { kind: 'charge'; line: DebitLineView }
  | { kind: 'undo'; line: DebitLineView }

export function MoneyOutList({ propertyId, search, onSearch }: ListProps) {
  const online = useOnline()
  const refresh = useRefreshMatching()
  const [opened, setOpened] = useState<Opened>()
  const [problem, setProblem] = useState<{ id: string; message: string }>()
  const state = search.done ? 'done' : 'waiting'
  const list = useQuery(
    orpc.bank.moneyOut.list.queryOptions({
      input: { propertyId, state, page: search.page ?? 1, pageSize: 50, search: search.q },
    }),
  )
  useStepBack(list.data, onSearch)
  const accept = useMutation(orpc.bank.moneyOut.match.mutationOptions())
  const keys = useRef(new Map<string, string>())
  const keyFor = (id: string) => {
    const found = keys.current.get(id)
    if (found) return found
    const made = newId()
    keys.current.set(id, made)
    return made
  }
  const onAccept = async (line: DebitLineView) => {
    if (!line.suggestion) return
    setProblem(undefined)
    try {
      await accept.mutateAsync({
        idempotencyKey: keyFor(line.id),
        propertyId,
        lineId: line.id,
        kind: line.suggestion.kind,
        recordId: line.suggestion.recordId,
        how: 'accepted',
      })
      toast.success(`Matched ${money(line.amount)}`)
      void refresh()
    } catch (error) {
      keys.current.delete(line.id)
      setProblem({ id: line.id, message: problemMessage(error) })
    }
  }
  const toggle = (
    <fieldset className="flex gap-2">
      <legend className="sr-only">Show money out</legend>
      {(['waiting', 'done'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={state === value}
          onClick={() => onSearch({ done: value === 'done' ? true : undefined, page: undefined })}
          className={cn(
            'inline-flex min-h-11 items-center rounded-sm border px-3 text-sm lg:min-h-8',
            state === value
              ? 'border-pri bg-pri-soft font-medium text-pri-ink'
              : 'border-border bg-surface hover:bg-surface-2',
          )}
        >
          {value === 'waiting' ? 'To explain' : 'Matched or posted'}
        </button>
      ))}
    </fieldset>
  )
  if (list.isPending) {
    return (
      <div className="flex flex-col gap-3">
        {toggle}
        <RowsSkeleton label="Loading money out" />
      </div>
    )
  }
  if (!list.data) return <ListError retry={() => list.refetch()} retrying={list.isFetching} />
  const data = list.data
  return (
    <div className="flex flex-col gap-3">
      {toggle}
      {data.items.length === 0 ? (
        <EmptyState icon={state === 'waiting' ? CheckCircle2 : ArrowUpRight} tone="brand">
          {search.q
            ? 'No money out matches that search.'
            : state === 'waiting'
              ? 'Every debit is matched or posted. Import a statement to bring in more.'
              : 'Nothing matched or posted yet.'}
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-md border border-border bg-surface shadow-card">
          <ul className="divide-y divide-border" aria-label="Money out">
            {data.items.map((line) => (
              <li
                key={line.id}
                className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-words">{line.narration}</span>
                    {line.over ? <StatusBadge tone="amber">{line.ageWords}</StatusBadge> : null}
                  </span>
                  <span className="num text-sm text-text-2">
                    {when(line.date)} · {line.account}
                    {line.reference ? ` · ref ${line.reference}` : ''}
                  </span>
                  {line.link ? (
                    <span className="text-sm text-text-3">
                      {line.link.words}
                      {line.link.journalNumber ? ` · ${line.link.journalNumber}` : ''} ·{' '}
                      {line.link.byName}
                    </span>
                  ) : line.suggestion ? (
                    <span className="text-sm text-text-2">
                      <StatusBadge
                        tone={line.suggestion.confidence === 'high_reference' ? 'emerald' : 'blue'}
                        className="mr-2"
                      >
                        {line.suggestion.confidence === 'high_reference'
                          ? 'Reference found'
                          : 'Same amount'}
                      </StatusBadge>
                      {line.suggestion.words}
                    </span>
                  ) : (
                    <span className="text-sm text-text-3">No Vento record with this amount.</span>
                  )}
                  {problem?.id === line.id ? (
                    <span role="alert" className="text-sm text-ro">
                      {problem.message}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="num font-semibold">{money(line.amount)}</span>
                  {line.link ? (
                    line.link.canUndo ? (
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        title={online ? undefined : NEEDS_CONNECTION}
                        onClick={() => setOpened({ kind: 'undo', line })}
                      >
                        {line.link.kind === 'bank_charge' ? 'Reverse' : 'Unmatch'}
                      </Button>
                    ) : (
                      <StatusBadge tone="slate">Signed off</StatusBadge>
                    )
                  ) : (
                    <>
                      {line.suggestion?.canAccept ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="max-lg:h-11"
                          disabled={!online}
                          loading={accept.isPending && accept.variables?.lineId === line.id}
                          onClick={() => void onAccept(line)}
                        >
                          Accept
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        onClick={() => setOpened({ kind: 'match', line })}
                      >
                        Match to…
                      </Button>
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        onClick={() => setOpened({ kind: 'charge', line })}
                      >
                        Bank charge
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPage={(page) => onSearch({ page })}
      />
      {opened?.kind === 'match' ? (
        <MatchDebitDialog
          propertyId={propertyId}
          line={opened.line}
          onClose={() => setOpened(undefined)}
        />
      ) : null}
      {opened?.kind === 'charge' ? (
        <ChargeDialog
          propertyId={propertyId}
          line={opened.line}
          onClose={() => setOpened(undefined)}
        />
      ) : null}
      {opened?.kind === 'undo' && opened.line.link ? (
        <ReasonAction
          title={
            opened.line.link.kind === 'bank_charge'
              ? `Reverse the ${money(opened.line.amount)} bank charge?`
              : `Unmatch ${money(opened.line.amount)}?`
          }
          description={
            opened.line.link.kind === 'bank_charge'
              ? 'A reversing journal is posted on the line’s date. The line waits in Money out again.'
              : 'The line waits in Money out again.'
          }
          label="Reason"
          confirmLabel={opened.line.link.kind === 'bank_charge' ? 'Reverse' : 'Unmatch'}
          done={opened.line.link.kind === 'bank_charge' ? 'Bank charge reversed' : 'Unmatched'}
          run={(input) => api.bank.moneyOut.undo({ ...input, linkId: opened.line.link?.id ?? '' })}
          onClose={() => setOpened(undefined)}
        />
      ) : null}
    </div>
  )
}
