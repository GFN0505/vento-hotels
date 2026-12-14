// Match to… (the open bill payments and top-ups of the line's account, same amount first; a reason
// when the record is outside the matching window) and Bank charge (the company's expense account,
// 6130 Bank charges first, and the hotel it's booked to).
import { useMutation, useQuery } from '@tanstack/react-query'
import { type DebitCandidate, type DebitLineView, newId } from '@vento/shared'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select-field'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { money, when } from './format'
import { RowsSkeleton } from './list-states'
import { useRefreshMatching } from './use-match'

type Props = { propertyId: string; line: DebitLineView; onClose: () => void }

export function MatchDebitDialog({ propertyId, line, onClose }: Props) {
  const online = useOnline()
  const refresh = useRefreshMatching()
  const key = useRef(newId())
  const formId = useId()
  const [picked, setPicked] = useState<DebitCandidate>()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const [needsReason, setNeedsReason] = useState(false)
  const candidates = useQuery(
    orpc.bank.moneyOut.candidates.queryOptions({ input: { propertyId, lineId: line.id } }),
  )
  const match = useMutation(orpc.bank.moneyOut.match.mutationOptions())
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!picked) return setProblem('Pick the payment or top-up this line is.')
    try {
      await match.mutateAsync({
        idempotencyKey: key.current,
        propertyId,
        lineId: line.id,
        kind: picked.kind,
        recordId: picked.id,
        how: 'manual',
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      })
      toast.success(`Matched ${money(line.amount)}`)
      void refresh()
      onClose()
    } catch (error) {
      key.current = newId()
      if (errorCode(error) === 'OUT_OF_WINDOW_REASON_REQUIRED') setNeedsReason(true)
      setProblem(problemMessage(error))
    }
  }
  const items = candidates.data?.items ?? []
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Match ${money(line.amount)} to…`}
      description={`${when(line.date)} · ${line.account} · ${line.narration}`}
      footer={
        <>
          <Button onClick={onClose} disabled={match.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online || !picked}
            loading={match.isPending}
          >
            Match
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problem}
          </p>
        ) : null}
        {candidates.isPending ? (
          <RowsSkeleton label="Loading payments and top-ups" />
        ) : items.length === 0 ? (
          <p className="text-text-2">
            No bill payment or petty cash top-up from {line.account} is waiting. Record the payment
            in Bills first, or post the line as a bank charge.
          </p>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-text-2">
              Payments and top-ups from {line.account}
            </legend>
            {items.map((item) => (
              <label
                key={item.id}
                className={cn(
                  'flex cursor-pointer items-start justify-between gap-3 rounded-sm border px-3 py-2',
                  picked?.id === item.id ? 'border-pri bg-pri-soft' : 'border-border',
                )}
              >
                <span className="flex min-w-0 items-start gap-2">
                  <input
                    type="radio"
                    name="record"
                    className="mt-1 size-4 accent-[var(--pri)]"
                    checked={picked?.id === item.id}
                    onChange={() => {
                      setPicked(item)
                      setProblem(undefined)
                    }}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium break-words">{item.words}</span>
                    <span className="num text-sm text-text-2">
                      {when(item.date)} · {item.hotelName}
                      {item.daysApart ? ` · ${item.daysApart} days from the line` : ''}
                    </span>
                  </span>
                </span>
                <span className={cn('num font-semibold', !item.sameAmount && 'text-text-3')}>
                  {money(item.amount)}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {needsReason ? (
          <Field
            label="Reason"
            hint="Why this line goes with a payment outside the matching window."
            value={reason}
            maxLength={200}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
      </form>
    </Dialog>
  )
}

export function ChargeDialog({ propertyId, line, onClose }: Props) {
  const online = useOnline()
  const refresh = useRefreshMatching()
  const key = useRef(newId())
  const formId = useId()
  const options = useQuery(
    orpc.bank.moneyOut.chargeOptions.queryOptions({ input: { propertyId, lineId: line.id } }),
  )
  const [accountId, setAccountId] = useState<string>()
  const [hotelId, setHotelId] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const charge = useMutation(orpc.bank.moneyOut.charge.mutationOptions())
  const account = accountId ?? options.data?.suggested ?? ''
  const hotel =
    hotelId ??
    options.data?.hotels.find((h) => h.id === propertyId)?.id ??
    options.data?.hotels[0]?.id ??
    ''
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!account) return setProblem('Pick the expense account.')
    try {
      const done = await charge.mutateAsync({
        idempotencyKey: key.current,
        propertyId,
        lineId: line.id,
        accountId: account,
        hotelId: hotel,
      })
      toast.success(`Bank charge posted · ${done.journalNumber}`)
      void refresh()
      onClose()
    } catch (error) {
      key.current = newId()
      setProblem(problemMessage(error))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Post ${money(line.amount)} as a bank charge`}
      description={`${when(line.date)} · ${line.account} · ${line.narration}. Posted on the line’s date: the expense account up, the bank down.`}
      footer={
        <>
          <Button onClick={onClose} disabled={charge.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online || options.isPending}
            loading={charge.isPending}
          >
            Post bank charge
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {problem ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problem}
          </p>
        ) : null}
        {options.isPending ? (
          <RowsSkeleton label="Loading accounts" />
        ) : (
          <>
            <SelectField
              label="Expense account"
              hint="Bank charges, stamp duty and the like."
              value={account}
              placeholder="Pick an account"
              options={(options.data?.accounts ?? []).map((a) => ({ value: a.id, label: a.label }))}
              onChange={(event) => setAccountId(event.target.value)}
            />
            <SelectField
              label="Hotel"
              value={hotel}
              options={(options.data?.hotels ?? []).map((h) => ({ value: h.id, label: h.name }))}
              onChange={(event) => setHotelId(event.target.value)}
            />
          </>
        )}
      </form>
    </Dialog>
  )
}
