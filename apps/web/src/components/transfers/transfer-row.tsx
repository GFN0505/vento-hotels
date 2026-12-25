// One booking awaiting a transfer: who, which booking and stay, how much into which account, how
// long it's held, and whether the guest says they've paid. Wraps into a card on phones.
import { Link } from '@tanstack/react-router'
import type { HeldTransfer } from '@vento/shared'
import { Clock } from 'lucide-react'
import { naira } from '@/components/folio/format'
import { stayLine } from '@/components/reservations/format'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { heldUntilWords, kindWords, minutesLeft, saidPaidWords } from './format'

type Props = {
  row: HeldTransfer
  timeZone: string
  now: number
  canConfirm: boolean
  online: boolean
  onConfirm: () => void
}

export function TransferRow({ row, timeZone, now, canConfirm, online, onConfirm }: Props) {
  const left = minutesLeft(row.holdUntil, now)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3">
      <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{row.guestName}</span>
          <Link
            to="/reservations/$reservationId"
            params={{ reservationId: row.reservationId }}
            className="num text-sm text-pri-ink hover:underline"
            aria-label={`Open booking ${row.number} for ${row.guestName}`}
          >
            {row.number}
          </Link>
          {row.saidPaidAt ? (
            <StatusBadge tone="blue">{saidPaidWords(row.saidPaidAt, timeZone)}</StatusBadge>
          ) : null}
        </span>
        <span className="num text-sm text-text-2">
          {stayLine(row.arrival, row.departure)} · {row.account}
        </span>
        <span
          className={cn(
            'num flex items-center gap-1 text-sm',
            left === null ? 'text-text-3' : 'font-medium text-am',
          )}
        >
          <Clock className="size-3.5 flex-none" aria-hidden="true" />
          {heldUntilWords(row.holdUntil, timeZone, now)}
          {left === null ? null : left === 0 ? ' · releasing now' : ` · ${left} min left`}
        </span>
      </div>
      <div className="flex items-center gap-3 max-sm:w-full max-sm:justify-between">
        <span className="flex flex-col items-end max-sm:items-start">
          <span className="num font-semibold">{naira(row.amount)}</span>
          <span className="text-sm text-text-2">{kindWords(row.kind)}</span>
        </span>
        {canConfirm ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online}
            onClick={onConfirm}
            aria-label={`Confirm payment from ${row.guestName}, ${row.number}`}
          >
            Confirm payment
          </Button>
        ) : null}
      </div>
    </li>
  )
}
