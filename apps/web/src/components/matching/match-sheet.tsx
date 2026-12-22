// Find a payment / Find a line (spec: "Manual match and accept"): the other side's candidates at the
// hotels the person can access, nearest amount and date first, searchable. A line takes one payment;
// a payment takes up to 3 lines. Match stays disabled while the amounts differ ("Amounts differ by
// ₦5,000.00…"); a line outside the date window needs a reason. Nobody matches a payment they took.
import { useQuery } from '@tanstack/react-query'
import type { Candidate, DeskPaymentView, StatementLineView } from '@vento/shared'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import {
  confidenceLabel,
  confidenceTone,
  furthestDays,
  money,
  selectionCheck,
  when,
} from './format'
import { ListError } from './list-states'
import { NEEDS_CONNECTION } from './matching-offline'
import { useMatch } from './use-match'

type From = { line: StatementLineView } | { payment: DeskPaymentView }

export function MatchSheet({
  propertyId,
  from,
  onClose,
}: {
  propertyId: string
  from: From
  onClose: () => void
}) {
  const online = useOnline()
  const me = useMe()
  const [q, setQ] = useState('')
  // One request a moment after the last key, not one per keystroke.
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 250)
    return () => clearTimeout(timer)
  }, [q])
  const [picked, setPicked] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const { match, pending } = useMatch(propertyId)
  const settings = useQuery(orpc.matchingSettings.get.queryOptions({ input: { propertyId } }))
  const candidates = useQuery(
    orpc.matching.candidates.queryOptions({
      input: {
        propertyId,
        ...('line' in from ? { lineId: from.line.id } : { paymentId: from.payment.id }),
        ...(search ? { search } : {}),
      },
    }),
  )
  const items = candidates.data?.items ?? []
  const chosen = items.filter((c) => picked.includes(c.payment?.id ?? c.line?.id ?? ''))
  const payment = 'payment' in from ? from.payment : chosen[0]?.payment
  const lines: { amount: string; settledAmount: string | null }[] =
    'line' in from ? [from.line] : chosen.flatMap((c) => (c.line ? [c.line] : []))
  const split = 'line' in from && (chosen[0]?.withLineIds.length ?? 0) > 0
  const check = payment
    ? selectionCheck(payment, lines, settings.data?.posFeeMaxPercent ?? '0.00')
    : null
  // Until the hotel's settings load, nothing can be checked, so Match waits for them.
  const window = settings.data?.dateWindowDays ?? 0
  const outside = furthestDays(chosen) > window
  const mine = payment?.takenByMemberId === me.data?.member.id
  const title =
    'line' in from
      ? `Match bank line · ${money(from.line.amount, from.line.currency)} · ${from.line.from.replace(/^(Transfer|POS) · /, '')} · ${when(from.line.date)}`
      : `Match payment · ${money(from.payment.amount, from.payment.currency)} · ${from.payment.guestName}`
  const toggle = (id: string) => {
    setProblem(undefined)
    if ('line' in from) return setPicked([id])
    setPicked((now) =>
      now.includes(id) ? now.filter((x) => x !== id) : now.length >= 3 ? now : [...now, id],
    )
  }
  const submit = async () => {
    if (!payment) return
    if (outside && reason.trim().length < 5) return setProblem('Add a reason.')
    const lineIds =
      'line' in from
        ? [from.line.id, ...(chosen[0]?.withLineIds ?? [])]
        : chosen.flatMap((c) => (c.line ? [c.line.id] : []))
    try {
      await match({
        paymentId: payment.id,
        lineIds,
        how: chosen.some((c) => c.confidence !== 'none') ? 'accepted' : 'manual',
        ...(outside ? { reason: reason.trim() } : {}),
      })
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
      toast.error(problemMessage(error))
    }
  }
  const blocked = !payment
    ? null
    : mine
      ? `You took this ${payment.method === 'pos_terminal' ? 'card payment' : 'transfer'}. Ask another manager to match it.`
      : check && !check.agrees && !split && lines.length > 0
        ? `Amounts differ by ${money(check.difference, payment.currency)}. Lines and payments are matched only when they agree.`
        : null
  const count = 'line' in from ? 1 + (chosen[0]?.withLineIds.length ?? 0) : chosen.length
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      description={'line' in from ? 'Pick the desk payment it proves.' : 'Pick up to 3 lines'}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="num text-sm text-text-2">
            {payment && check && 'payment' in from
              ? `Selected ${money(check.total, payment.currency)} of ${money(payment.amount, payment.currency)}`
              : null}
          </span>
          <span className="flex gap-2">
            <Button className="max-lg:h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="max-lg:h-11"
              loading={pending}
              disabled={
                !online || !settings.data || !payment || Boolean(blocked) || chosen.length === 0
              }
              title={online ? undefined : NEEDS_CONNECTION}
              onClick={() => void submit()}
            >
              {count > 1 ? `Match ${count} lines` : 'Match'}
            </Button>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Search"
          type="search"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          hint={'line' in from ? 'Guest, booking or reference' : 'Sender, amount or reference'}
        />
        {candidates.isPending ? (
          <span
            role="status"
            aria-label="Loading"
            className="h-24 animate-pulse rounded-md bg-surface-2"
          />
        ) : candidates.isError ? (
          <ListError retry={() => candidates.refetch()} retrying={candidates.isFetching} />
        ) : items.length === 0 ? (
          <p className="text-text-2">
            {'line' in from
              ? 'No desk payment of this account is waiting to be matched.'
              : 'No bank or terminal line of this account is waiting to be matched.'}
          </p>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{'line' in from ? 'Desk payments' : 'Lines'}</legend>
            {items.map((c) => (
              <CandidateRow
                key={c.payment?.id ?? c.line?.id}
                candidate={c}
                single={'line' in from}
                checked={picked.includes(c.payment?.id ?? c.line?.id ?? '')}
                onToggle={toggle}
              />
            ))}
          </fieldset>
        )}
        {settings.isError ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-ro">
            The hotel's matching settings didn't load, so amounts can't be checked yet.
            <Button size="sm" className="max-lg:h-11" onClick={() => settings.refetch()}>
              Try again
            </Button>
          </p>
        ) : null}
        {blocked ? (
          <p role="alert" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            {blocked}
          </p>
        ) : null}
        {outside ? (
          <Field
            label="Reason"
            value={reason}
            maxLength={200}
            onChange={(event) => setReason(event.target.value)}
            hint={`Line is ${furthestDays(chosen)} days from the payment. Add a reason.`}
            error={problem === 'Add a reason.' ? problem : undefined}
          />
        ) : null}
        {problem && problem !== 'Add a reason.' ? (
          <p role="alert" className="text-sm text-ro">
            {problem}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}

function CandidateRow({
  candidate,
  single,
  checked,
  onToggle,
}: {
  candidate: Candidate
  single: boolean
  checked: boolean
  onToggle: (id: string) => void
}) {
  const id = candidate.payment?.id ?? candidate.line?.id ?? ''
  const p = candidate.payment
  const l = candidate.line
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5',
        checked ? 'border-pri bg-pri-soft' : 'border-border bg-surface hover:bg-surface-2',
      )}
    >
      <input
        type={single ? 'radio' : 'checkbox'}
        name="candidate"
        checked={checked}
        onChange={() => onToggle(id)}
        className="mt-1 size-4 flex-none accent-pri"
      />
      <span className="flex min-w-0 grow flex-col gap-0.5">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium break-words">{p ? p.guestName : l?.from}</span>
          <span className="num font-semibold">
            {p ? money(p.amount, p.currency) : l ? money(l.amount, l.currency) : ''}
          </span>
        </span>
        <span className="num text-sm text-text-2">
          {p
            ? `${p.reservationNumber} · ${p.folio} · ${p.methodWords} · taken by ${p.takenBy} · ${when(p.businessDate)}`
            : l
              ? `${when(l.date, l.time)} · ${l.account}`
              : ''}
        </span>
        {candidate.confidence !== 'none' ? (
          <StatusBadge tone={confidenceTone(candidate.confidence)} className="w-fit">
            {confidenceLabel(candidate.confidence)}
          </StatusBadge>
        ) : null}
        {candidate.withLineIds.length ? (
          <span className="text-sm text-text-3">
            With {candidate.withLineIds.length} other{' '}
            {candidate.withLineIds.length === 1 ? 'line' : 'lines'} from the same sender
          </span>
        ) : null}
      </span>
    </label>
  )
}
