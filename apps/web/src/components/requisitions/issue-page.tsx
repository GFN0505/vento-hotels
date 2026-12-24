// Issue (spec: stage-5-requisitions.md, "User flow" 3), phone first: each line with Asked, already
// Issued and an empty Issue now box in its issue unit; "Nothing more to come" closes it with less;
// then Issue with the storekeeper's PIN. What was typed stays on the phone until it is issued.

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronLeft, PackageCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { PageHeader } from '@/components/ui/page-header'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { issueDraftKey, plain, quantityOf, shortDate, unitsWords } from './format'
import { PinConfirm } from './pin-confirm'
import { QuantityLine } from './quantity-line'
import { useTyped } from './use-typed'

export function IssuePage({ requisitionId }: { requisitionId: string }) {
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote("What you type stays on this device; issue once you're back online.")
  const navigate = useNavigate()
  const client = useQueryClient()
  const requisition = useQuery(orpc.requisitions.get.queryOptions({ input: { requisitionId } }))
  const { typed, update, clear } = useTyped(issueDraftKey(requisitionId))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  const [asking, setAsking] = useState(false)
  const r = requisition.data
  useScopedTitle(r?.number ? `Issue ${r.number}` : 'Issue')

  if (requisition.isPending) return <RowsSkeleton rows={5} label="Loading the requisition" />
  if (!r) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{problemMessage(requisition.error)}</p>
        {errorCode(requisition.error) ? null : (
          <LoadError
            subject="this requisition"
            onRetry={() => requisition.refetch()}
            retrying={requisition.isFetching}
          />
        )}
      </div>
    )
  }
  const back = (
    <Link
      to="/stores/requisitions/$requisitionId"
      params={{ requisitionId }}
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      {r.number ?? 'The requisition'}
    </Link>
  )
  if (!r.can.issue) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="font-medium">
          {r.status === 'issued'
            ? `${r.number} is issued. Nothing more is issued on it.`
            : r.status === 'approved'
              ? `You raised ${r.number}, so someone else issues it.`
              : `${r.number ?? 'This requisition'} isn't approved, so it can't be issued yet.`}
        </p>
      </div>
    )
  }
  const now = r.lines.map((line) => ({ line, now: quantityOf(typed.quantities[line.id] ?? '') }))
  const entered = now.filter((e) => e.now !== undefined && Number(e.now) > 0)
  const issuedBefore = r.issues.length > 0
  const review = () => {
    const found: Record<string, string> = {}
    for (const { line, now: q } of now) {
      const text = typed.quantities[line.id]?.trim()
      if (text && !q) found[line.id] = 'A number, 0 or more'
      else if (q && Number(q) > Number(line.toIssue)) {
        found[line.id] = `Up to ${plain(line.toIssue)}. Ask for a new requisition for more.`
      }
    }
    setProblems(found)
    if (Object.keys(found).length > 0) return setProblem('Check the boxes marked in red.')
    if (entered.length === 0 && !(typed.nothingMore && issuedBefore)) {
      return setProblem("Enter what you're issuing on at least one line.")
    }
    setProblem(undefined)
    setAsking(true)
  }
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      {back}
      <PageHeader
        title={`Issue ${r.number}`}
        description={`${r.storeName} · for ${r.raisedByName} · asked ${shortDate(r.requestDate)}`}
      />
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">What you're issuing</h2>
        <ul className="divide-y divide-border">
          {r.lines.map((line) => (
            <QuantityLine
              key={line.id}
              id={line.id}
              name={line.name}
              facts={[
                `Asked ${unitsWords(line.asked, line.issueUnit)}`,
                `issued ${plain(line.issued)}`,
              ].join(' · ')}
              label="Issue now"
              note={
                Number(line.toIssue) > 0 ? `${plain(line.toIssue)} to issue` : 'Nothing to issue'
              }
              warn={false}
              error={problems[line.id]}
              all={line.toIssue}
              unit={line.issueUnit}
              typed={typed.quantities[line.id] ?? ''}
              onType={(text) => update({ quantities: { ...typed.quantities, [line.id]: text } })}
            />
          ))}
        </ul>
      </Card>
      <Card className="p-5">
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
        <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
          <Checkbox
            checked={typed.nothingMore}
            onChange={(event) => update({ nothingMore: event.target.checked })}
          />
          <span>
            <span className="block font-medium">Nothing more to come</span>
            <span className="block text-sm text-text-2">
              What isn't issued now won't be: the requisition reads Issued.
            </span>
          </span>
        </label>
      </Card>
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problem}
        </p>
      ) : null}
      <div className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:px-6">
        <span className="num grow">
          <span className="block text-sm text-text-2">Lines</span>
          <span className="block font-semibold">{`${entered.length} of ${r.lines.length}`}</span>
        </span>
        <Button
          variant="primary"
          size="lg"
          className="h-12 px-6"
          disabled={!online}
          onClick={review}
        >
          <PackageCheck className="size-4" aria-hidden="true" />
          Issue
        </Button>
      </div>
      {asking ? (
        <PinConfirm
          title="Issue"
          description={`${entered.length} ${entered.length === 1 ? 'line' : 'lines'} from the ${r.storeName}.`}
          confirmLabel="Issue"
          run={(pin, idempotencyKey) =>
            api.requisitions.issue({
              requisitionId,
              lines: r.lines.map((line) => ({
                lineId: line.id,
                quantity: entered.find((e) => e.line.id === line.id)?.now ?? '0',
              })),
              nothingMore: typed.nothingMore,
              pin,
              idempotencyKey,
            })
          }
          onClose={() => setAsking(false)}
          onDone={(saved) => {
            clear()
            void client.invalidateQueries({ queryKey: orpc.requisitions.key() })
            void client.invalidateQueries({ queryKey: orpc.stores.key() })
            toast.success(
              saved.status === 'issued'
                ? `${saved.number} issued`
                : `Issued. The rest stays open on ${saved.number}`,
            )
            void navigate({
              to: '/stores/requisitions/$requisitionId',
              params: { requisitionId },
              replace: true,
            })
          }}
        />
      ) : null}
    </div>
  )
}
