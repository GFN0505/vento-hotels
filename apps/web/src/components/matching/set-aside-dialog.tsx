// Set aside (spec: "Set aside and bring back"): a line that isn't a desk payment, as other income,
// not a hotel payment, or a terminal settlement (pick the terminal and day; the report's settled
// total beside the line). A reason for the first two, and for a settlement that doesn't agree.
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  dec,
  newId,
  SET_ASIDE_LABELS,
  type SetAsideCategory,
  type StatementLineView,
} from '@vento/shared'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { REASON_HINT } from '@/components/ui/reason-dialog'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { money, when } from './format'
import { NEEDS_CONNECTION } from './matching-offline'
import { useRefreshMatching } from './use-match'

export function SetAsideDialog({
  propertyId,
  line,
  onClose,
}: {
  propertyId: string
  line: StatementLineView
  onClose: () => void
}) {
  const online = useOnline()
  const refresh = useRefreshMatching()
  const key = useRef(newId())
  const [category, setCategory] = useState<SetAsideCategory>('other_income')
  const [settlement, setSettlement] = useState<string>()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const options = useQuery({
    ...orpc.matching.settlements.queryOptions({ input: { propertyId, lineId: line.id } }),
    enabled: line.kind === 'bank',
  })
  const mutation = useMutation(orpc.matching.setAsideLine.mutationOptions())
  const categories = (Object.keys(SET_ASIDE_LABELS) as SetAsideCategory[]).filter(
    (c) => (c !== 'terminal_settlement' && c !== 'paystack_settlement') || line.kind === 'bank',
  )
  // Brick 11b: a Paystack settlement is picked from the same list, its own kind.
  const paystack = category === 'paystack_settlement'
  const isSettlement = category === 'terminal_settlement' || paystack
  const choices = (options.data?.items ?? []).filter((o) => (o.kind === 'paystack') === paystack)
  const picked = choices.find((o) => `${o.posTerminalId}:${o.date}` === settlement)
  const agrees = picked ? dec(picked.total).equals(line.amount) : false
  const needsReason = !isSettlement || (picked !== undefined && !agrees)
  const submit = async () => {
    if (isSettlement && !picked)
      return setProblem(
        paystack ? 'Pick the Paystack settlement.' : 'Pick the terminal and day it settles.',
      )
    if (needsReason && reason.trim().length < 5) return setProblem('Add a reason.')
    try {
      await mutation.mutateAsync({
        idempotencyKey: key.current,
        propertyId,
        lineId: line.id,
        category,
        ...(picked ? { posTerminalId: picked.posTerminalId, settlementDate: picked.date } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      })
      toast.success(
        `${money(line.amount, line.currency)} set aside as ${SET_ASIDE_LABELS[category].label.toLowerCase()}`,
      )
      void refresh()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Set aside ${money(line.amount, line.currency)}?`}
      description={`${when(line.date, line.time)} · ${line.from} · ${line.account}`}
      className="max-w-[560px]"
      footer={
        <>
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={mutation.isPending}
            disabled={!online}
            title={online ? undefined : NEEDS_CONNECTION}
            onClick={() => void submit()}
          >
            Set aside {money(line.amount, line.currency)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium text-text-2">What is it?</legend>
          {categories.map((c) => (
            <label
              key={c}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5',
                category === c
                  ? 'border-pri bg-pri-soft'
                  : 'border-border bg-surface hover:bg-surface-2',
              )}
            >
              <input
                type="radio"
                name="category"
                checked={category === c}
                onChange={() => {
                  setCategory(c)
                  setProblem(undefined)
                }}
                className="mt-1 size-4 flex-none accent-pri"
              />
              <span className="flex flex-col">
                <span className="font-medium">{SET_ASIDE_LABELS[c].label}</span>
                <span className="text-sm text-text-2">{SET_ASIDE_LABELS[c].hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {isSettlement ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="settlement" className="text-sm font-medium text-text-2">
              {paystack ? 'Paystack settlement' : 'Terminal and day'}
            </label>
            <select
              id="settlement"
              value={settlement ?? ''}
              onChange={(event) => setSettlement(event.target.value || undefined)}
              className="h-11 w-full rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text lg:text-[15px]"
            >
              <option value="">
                {paystack ? 'Pick the Paystack settlement' : 'Pick the terminal and day it settles'}
              </option>
              {choices.map((o) => (
                <option key={`${o.posTerminalId}:${o.date}`} value={`${o.posTerminalId}:${o.date}`}>
                  {o.terminal} · {when(o.date)} · {money(o.total)}
                </option>
              ))}
            </select>
            {options.isError ? (
              <span role="alert" className="flex flex-wrap items-center gap-2 text-sm text-ro">
                Couldn't load the settlements.
                <Button
                  size="sm"
                  onClick={() => void options.refetch()}
                  loading={options.isFetching}
                >
                  Try again
                </Button>
              </span>
            ) : options.data && choices.length === 0 ? (
              <span className="text-sm text-text-3">
                {paystack
                  ? 'No Paystack settlements to pick yet.'
                  : 'No terminal days to pick yet.'}
              </span>
            ) : null}
            {picked ? (
              <span className={cn('num text-sm', agrees ? 'text-em' : 'text-am')}>
                {paystack ? 'Paystack settled' : 'Report settled'} {money(picked.total)} · line{' '}
                {money(line.amount, line.currency)} · {agrees ? 'agree' : 'differ'}
              </span>
            ) : null}
          </div>
        ) : null}
        {needsReason ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="set-aside-reason" className="text-sm font-medium text-text-2">
              Reason
            </label>
            <textarea
              id="set-aside-reason"
              rows={2}
              maxLength={200}
              value={reason}
              aria-invalid={problem === 'Add a reason.' ? true : undefined}
              aria-describedby="set-aside-reason-hint"
              onChange={(event) => setReason(event.target.value)}
              className="w-full rounded-sm border border-input bg-surface px-2.5 py-2 text-[16px] focus:border-ring focus:ring-3 focus:ring-pri-line focus-visible:outline-none aria-invalid:border-ro-dot aria-invalid:ring-3 aria-invalid:ring-ro-bg lg:text-base"
            />
            <span id="set-aside-reason-hint" className="text-sm text-text-3">
              {REASON_HINT}
            </span>
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-ro">
            {problem}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
