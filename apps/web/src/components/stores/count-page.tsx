// Count a store (spec: stage-5-stores.md, "User flow" 2–3), phone first: every item with an empty
// box in its issue unit, by category; no expected quantity anywhere before Submit count (blind). The
// PIN confirms it is the counter. Uncounted items are left out, not counted as zero. Then the result:
// per item expected, counted, difference and value, the total, and whether it posted or waits for
// approval (which the counter, or whoever sets up stores, can cancel with a reason).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  type CountSheet,
  type CountView,
  formatStockQuantity,
  formatUnitCost,
  newId,
  PIN_LENGTH,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
} from '@vento/shared'
import { ChevronLeft, ClipboardList } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { PinPad } from '@/components/ui/pin-pad'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import {
  countBadge,
  countHeadline,
  naira,
  quantityOf,
  shortDate,
  signedNaira,
  signedQuantity,
} from './format'

type Props = {
  storeId: string
  countId: string | undefined
  onCount: (countId: string | undefined) => void
}

export function CountPage({ storeId, countId, onCount }: Props) {
  return countId ? (
    <CountResult storeId={storeId} countId={countId} />
  ) : (
    <CountSheetPage storeId={storeId} onCount={onCount} />
  )
}

function BackToStore({ storeId, name }: { storeId: string; name: string }) {
  return (
    <Link
      to="/stores/$storeId"
      params={{ storeId }}
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      {name}
    </Link>
  )
}

function CountSheetPage({
  storeId,
  onCount,
}: {
  storeId: string
  onCount: (countId: string) => void
}) {
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote("Keep counting; submit once you're back online.")
  const sheet = useQuery(orpc.stores.countSheet.queryOptions({ input: { storeId } }))
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string>()
  const [asking, setAsking] = useState(false)
  useScopedTitle(sheet.data ? `Count · ${sheet.data.storeName}` : 'Count')

  if (sheet.isPending) return <RowsSkeleton rows={8} label="Loading the count sheet" />
  if (!sheet.data) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{problemMessage(sheet.error)}</p>
        {errorCode(sheet.error) ? null : (
          <LoadError
            subject="this count"
            onRetry={() => sheet.refetch()}
            retrying={sheet.isFetching}
          />
        )}
      </div>
    )
  }
  const data = sheet.data
  const filled = Object.values(typed).filter((value) => value.trim()).length
  const review = () => {
    const found: Record<string, string> = {}
    for (const [id, value] of Object.entries(typed)) {
      if (value.trim() && !quantityOf(value)) found[id] = 'A number, 0 or more'
    }
    setProblems(found)
    if (Object.keys(found).length > 0) return setProblem('Check the boxes marked in red.')
    if (filled === 0) return setProblem('Count at least one item.')
    setProblem(undefined)
    setAsking(true)
  }
  return (
    <div className="flex flex-col gap-5">
      <BackToStore storeId={storeId} name={data.storeName} />
      <PageHeader
        title={`Count ${data.storeName}`}
        description={`${data.hotelName} · Type what is on the shelf. Leave an item empty to skip it.`}
      />
      {data.waiting ? (
        <p role="status" className="rounded-lg bg-am-bg px-4 py-3 text-am">
          This store has a count waiting for approval. It needs an answer, or cancelling, before the
          next count.
        </p>
      ) : null}
      <SheetGroups data={data} typed={typed} problems={problems} onType={setTyped} />
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="text-sm text-text-2">{`${filled} of ${data.items.length} counted`}</span>
        <Button
          variant="primary"
          size="lg"
          className="max-lg:h-11"
          disabled={!online || data.waiting}
          onClick={review}
        >
          <ClipboardList className="size-4" aria-hidden="true" />
          Submit count
        </Button>
      </div>
      {asking ? (
        <SubmitDialog
          storeId={storeId}
          lines={Object.entries(typed)
            .filter(([, value]) => value.trim())
            .map(([storeItemId, value]) => ({ storeItemId, counted: quantityOf(value) ?? '' }))}
          onClose={() => setAsking(false)}
          onDone={onCount}
        />
      ) : null}
    </div>
  )
}

function SheetGroups({
  data,
  typed,
  problems,
  onType,
}: {
  data: CountSheet
  typed: Record<string, string>
  problems: Record<string, string>
  onType: (update: (now: Record<string, string>) => Record<string, string>) => void
}) {
  return (
    <>
      {STOCK_CATEGORIES.map((category) => {
        const items = data.items.filter((item) => item.category === category)
        if (items.length === 0) return null
        return (
          <Card key={category} className="overflow-hidden">
            <h2 className="border-b border-border px-5 py-3 font-semibold">
              {STOCK_CATEGORY_LABELS[category]}
            </h2>
            <ul className="divide-y divide-border">
              {items.map((item) => {
                const id = `count-${item.storeItemId}`
                const error = problems[item.storeItemId]
                return (
                  <li key={item.storeItemId} className="flex items-center gap-4 px-5 py-3">
                    <label htmlFor={id} className="min-w-0 grow">
                      <span className="block font-medium">{item.name}</span>
                      <span className={cn('block text-sm', error ? 'text-ro' : 'text-text-2')}>
                        {error ?? `In ${item.issueUnit}`}
                      </span>
                    </label>
                    <Input
                      id={id}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={error ? true : undefined}
                      value={typed[item.storeItemId] ?? ''}
                      onChange={(event) => {
                        const value = event.target.value
                        onType((now) => ({ ...now, [item.storeItemId]: value }))
                      }}
                      className="num w-28 text-right max-lg:h-11"
                    />
                  </li>
                )
              })}
            </ul>
          </Card>
        )
      })}
    </>
  )
}

function SubmitDialog({
  storeId,
  lines,
  onClose,
  onDone,
}: {
  storeId: string
  lines: { storeItemId: string; counted: string }[]
  onClose: () => void
  onDone: (countId: string) => void
}) {
  const online = useOnline()
  const client = useQueryClient()
  const key = useRef(newId())
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<{ message: string; locked: boolean }>()
  const submit = useMutation({
    mutationFn: (entered: string) =>
      api.stores.submitCount({ storeId, lines, pin: entered, idempotencyKey: key.current }),
    onSuccess: (view) => {
      void client.invalidateQueries({ queryKey: orpc.stores.key() })
      toast.success(
        view.status === 'posted'
          ? 'Count posted'
          : `Count sent to ${view.approverName ?? 'approval'}`,
      )
      onDone(view.id)
    },
    onError: (error) => {
      const code = errorCode(error) ?? ''
      // A wrong PIN keeps the same count; anything else starts a fresh one when tried again.
      if (!code.startsWith('PIN') && code !== 'WRONG_PIN' && code !== 'NEEDS_PIN') {
        key.current = newId()
      }
      setPin('')
      setShake((n) => n + 1)
      setProblem({
        message: problemMessage(error),
        locked: ['PIN_LOCKED', 'PIN_NEEDS_RESET', 'NEEDS_PIN'].includes(code),
      })
    },
  })
  const go = () => {
    if (pin.length !== PIN_LENGTH || submit.isPending || !online) return
    submit.mutate(pin)
  }
  return (
    <Dialog
      open
      onClose={() => (submit.isPending ? undefined : onClose())}
      title="Submit count"
      description={`${lines.length} ${lines.length === 1 ? 'item' : 'items'} counted. Items left empty are not counted.`}
      className="max-w-[360px]"
    >
      <div className="flex flex-col items-center gap-3 pt-1">
        <p className="text-center text-sm text-text-2">Enter your PIN. Typing digits works too.</p>
        <PinPad
          size="md"
          length={pin.length}
          shake={shake}
          error={Boolean(problem)}
          disabled={!online || submit.isPending || Boolean(problem?.locked)}
          keyboard
          onDigit={(digit) => {
            setProblem(undefined)
            setPin((value) => (value.length < PIN_LENGTH ? value + digit : value))
          }}
          onErase={() => setPin((value) => value.slice(0, -1))}
          onEnter={go}
        />
        <p role="alert" className="min-h-5 text-center text-sm text-ro">
          {problem?.message ?? ''}
        </p>
        <Button
          variant="primary"
          size="lg"
          className="w-full max-w-[236px]"
          disabled={!online || pin.length !== PIN_LENGTH || Boolean(problem?.locked)}
          loading={submit.isPending}
          onClick={go}
        >
          Submit count
        </Button>
      </div>
    </Dialog>
  )
}

function CountResult({ storeId, countId }: { storeId: string; countId: string }) {
  const online = useOnline()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [cancelling, setCancelling] = useState(false)
  const count = useQuery(orpc.stores.count.queryOptions({ input: { countId } }))
  useScopedTitle(count.data ? `Count · ${count.data.storeName}` : 'Count')
  const cancel = useMutation({
    mutationFn: (reason: string) => api.stores.cancelCount({ countId, reason }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orpc.stores.key() })
      toast.success('Count cancelled')
      setCancelling(false)
    },
  })
  if (count.isPending) return <RowsSkeleton rows={6} label="Loading the count" />
  if (!count.data) {
    return (
      <div className="flex flex-col gap-3">
        <p className="font-medium">{problemMessage(count.error)}</p>
        {errorCode(count.error) ? null : (
          <LoadError
            subject="this count"
            onRetry={() => count.refetch()}
            retrying={count.isFetching}
          />
        )}
      </div>
    )
  }
  const view = count.data
  const badge = countBadge(view.status)
  return (
    <div className="flex flex-col gap-5">
      <BackToStore storeId={storeId} name={view.storeName} />
      <PageHeader
        title={`${view.storeName} count`}
        badge={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        description={`${view.hotelName} · Counted by ${view.submittedByName} · ${shortDate(view.businessDate)}`}
        actions={
          view.canCancel ? (
            <Button
              size="lg"
              className="max-lg:h-11"
              disabled={!online}
              onClick={() => setCancelling(true)}
            >
              Cancel count
            </Button>
          ) : (
            <Button
              size="lg"
              className="max-lg:h-11"
              onClick={() => void navigate({ to: '/stores/$storeId', params: { storeId } })}
            >
              Back to the store
            </Button>
          )
        }
      />
      <ResultSummary view={view} />
      <Card className="overflow-hidden">
        <h2 className="border-b border-border px-5 py-3 font-semibold">Counted</h2>
        <ul className="divide-y divide-border">
          {view.lines.map((line) => (
            <li key={line.name} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3">
              <span className="min-w-0 grow">
                <span className="block font-medium">{line.name}</span>
                <span className="num block text-sm text-text-2">
                  {line.expected !== null && line.unitCost !== null
                    ? `Expected ${formatStockQuantity(line.expected, line.issueUnit)} · counted ${formatStockQuantity(line.counted, line.issueUnit)} · ${formatUnitCost(line.unitCost)} each`
                    : `Counted ${formatStockQuantity(line.counted, line.issueUnit)}`}
                </span>
              </span>
              {line.difference !== null && line.value !== null ? (
                <span className="text-right">
                  <span className="num block font-medium whitespace-nowrap">
                    {signedQuantity(line.difference, line.issueUnit)}
                  </span>
                  <span
                    className={cn(
                      'num block text-sm whitespace-nowrap',
                      line.value.startsWith('-') ? 'text-ro' : 'text-text-2',
                    )}
                  >
                    {signedNaira(line.value)}
                  </span>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
      {view.notCounted.length > 0 ? (
        <Card className="overflow-hidden">
          <h2 className="border-b border-border px-5 py-3 font-semibold">Not counted</h2>
          <p className="px-5 py-3 text-sm text-text-2">
            {view.notCounted
              .map((item) =>
                item.value === null ? item.name : `${item.name} ${naira(item.value)}`,
              )
              .join(' · ')}
            {view.notCountedValue !== null
              ? ` · ${naira(view.notCountedValue)} on hand, not counted`
              : ''}
          </p>
        </Card>
      ) : null}
      <ReasonDialog
        open={cancelling}
        title="Cancel this count?"
        description="Nothing has moved yet. The approval request is withdrawn too."
        label="Why"
        confirmLabel="Cancel count"
        destructive
        pending={cancel.isPending}
        error={cancel.error ? problemMessage(cancel.error) : undefined}
        onConfirm={(reason) => cancel.mutate(reason)}
        onClose={() => setCancelling(false)}
      />
    </div>
  )
}

function ResultSummary({ view }: { view: CountView }) {
  const tone =
    view.status === 'posted'
      ? 'bg-em-bg text-em'
      : view.status === 'cancelled'
        ? 'bg-sl-bg text-sl'
        : 'bg-am-bg text-am'
  const detail =
    view.status === 'posted'
      ? [
          view.approverName ? `Approved by ${view.approverName}` : 'Within the hotel’s limit',
          view.journalNumber ? `Journal ${view.journalNumber}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : view.status === 'cancelled'
        ? `Cancelled by ${view.cancelledByName ?? ''}: ${view.cancelReason ?? ''}`
        : view.total === null
          ? 'It needs approval. Nothing moves until then.'
          : `Over the hotel's ${naira(view.limit)} limit, so it needs approval. Nothing moves until then.`
  // Overages don't hide shortages: both are shown when a count has both.
  const both =
    view.short !== null && view.over !== null && view.short !== '0.00' && view.over !== '0.00'
      ? `Short ${naira(view.short)} · over ${naira(view.over)}`
      : null
  return (
    <div role="status" className={cn('rounded-lg px-4 py-3', tone)}>
      <p className="num font-semibold">{countHeadline(view)}</p>
      {both ? <p className="num text-sm">{both}</p> : null}
      <p className="text-sm">{detail}</p>
    </div>
  )
}
