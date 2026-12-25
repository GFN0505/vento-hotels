import {
  dec,
  type FolioPage as FolioData,
  formatRateDate,
  newId,
  type PostingView,
} from '@vento/shared'
import { ChevronDown, CircleCheck, Printer, ReceiptText, Undo2 } from 'lucide-react'
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { PRINT_OFFLINE, usePrintInvoice } from '@/components/corporate/print'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import type { Open } from './folio-types'
import { foreignLine, naira, paymentLine, tenderedLine } from './format'
import { RECEIPT_OFFLINE, usePrintReceipt } from './use-print-receipt'

export function PostingsSection({
  data,
  folio,
  search,
  onSearch,
  online,
  postBlocked,
  picked,
  setPicked,
  expanded,
  setExpanded,
  setOpen,
  refresh,
}: {
  data: FolioData
  folio: FolioData['folios'][number] | undefined
  search: { voids?: boolean | undefined }
  onSearch: (patch: { voids?: boolean | undefined }) => void
  online: boolean
  postBlocked: string | null
  picked: Set<string>
  setPicked: Dispatch<SetStateAction<Set<string>>>
  expanded: Set<string>
  setExpanded: Dispatch<SetStateAction<Set<string>>>
  setOpen: (open: Open) => void
  refresh: () => void
}) {
  const pickColumn = data.postings.items.some((posting) => posting.actions.move)
  return (
    <section
      aria-labelledby="postings-heading"
      className="overflow-hidden rounded-md border border-border bg-surface shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id="postings-heading" className="font-semibold">
          Postings
        </h2>
        {data.voids ? (
          <button
            type="button"
            aria-pressed={Boolean(search.voids)}
            onClick={() => onSearch({ voids: !search.voids })}
            className={cn(
              'inline-flex min-h-11 items-center rounded-full border px-3 text-sm lg:min-h-7',
              search.voids
                ? 'border-pri bg-pri-soft text-pri-ink'
                : 'border-border hover:bg-surface-2',
            )}
          >
            Show voids {data.voids}
          </button>
        ) : null}
      </div>
      {data.postings.items.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          action={
            data.can.post ? (
              <Button
                className="max-lg:h-11"
                disabled={Boolean(postBlocked)}
                onClick={() => setOpen({ kind: 'post' })}
              >
                Post charge
              </Button>
            ) : undefined
          }
        >
          No charges yet. Room nights post at check-out; extras post here as they happen.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {data.postings.items.map((posting) => (
            <PostingRow
              key={posting.id}
              posting={posting}
              online={online}
              checked={picked.has(posting.id)}
              expanded={expanded.has(posting.id)}
              canPick={posting.actions.move}
              pickColumn={pickColumn}
              canRefund={data.can.refund && Boolean(folio && dec(folio.balance).isNegative())}
              onPick={(on) =>
                setPicked((prev) => {
                  const next = new Set(prev)
                  if (on) next.add(posting.id)
                  else next.delete(posting.id)
                  return next
                })
              }
              onExpand={() =>
                setExpanded((prev) => {
                  const next = new Set(prev)
                  if (next.has(posting.id)) next.delete(posting.id)
                  else next.add(posting.id)
                  return next
                })
              }
              onOpen={setOpen}
              onUndo={() =>
                void api.postings
                  .undo({ idempotencyKey: newId(), postingId: posting.id })
                  .then(() => {
                    toast('Charge undone')
                    refresh()
                  })
                  .catch((error: unknown) => toast.error(problemMessage(error)))
              }
            />
          ))}
        </ul>
      )}
      {folio ? (
        <dl className="num flex flex-col gap-1 border-t border-border bg-surface-2/60 px-4 py-3 text-sm">
          <Total label="Charges">{naira(folio.charges)}</Total>
          {folio.taxes.length ? (
            <Total label="Includes" muted>
              {folio.taxes.map((t) => `${t.name} ${naira(t.amount)}`).join(' · ')}
            </Total>
          ) : null}
          <Total label="Payments">{naira(folio.payments)}</Total>
          <Total label="Balance" strong>
            {naira(folio.balance)}
          </Total>
        </dl>
      ) : null}
    </section>
  )
}

export function PostingRow({
  posting,
  online,
  checked,
  expanded,
  canPick,
  pickColumn,
  canRefund,
  onPick,
  onExpand,
  onOpen,
  onUndo,
}: {
  posting: PostingView
  online: boolean
  checked: boolean
  expanded: boolean
  canPick: boolean
  // Some row on the folio has a checkbox: rows without one keep its space, so the words line up.
  pickColumn: boolean
  // The folio is in credit and the person may refund: a Paystack payment offers Refund (D55).
  canRefund: boolean
  onPick: (on: boolean) => void
  onExpand: () => void
  onOpen: (open: Open) => void
  onUndo: () => void
}) {
  const isMoney =
    posting.kind === 'payment' || posting.kind === 'refund' || Boolean(posting.payment)
  const reversed = Boolean(posting.reversedBy)
  const reversal = posting.kind === 'reversal'
  const [undoLeft, setUndoLeft] = useState(posting.actions.undoSeconds)
  useEffect(() => {
    if (undoLeft <= 0) return
    const timer = setTimeout(() => setUndoLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [undoLeft])
  const payment = posting.payment
  const at = new Date(posting.at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })
  return (
    // Every row's words start after the checkbox column (an empty one where a row can't be picked)
    // and a payment's one step further in; the actions sit under the words they belong to.
    <li className={cn('flex flex-col gap-1 px-4 py-2.5', isMoney && 'bg-surface-2/40')}>
      <div className="flex items-start gap-3">
        {canPick ? (
          <input
            type="checkbox"
            aria-label={`Pick ${posting.description}`}
            checked={checked}
            onChange={(event) => onPick(event.target.checked)}
            className="mt-1 size-4 flex-none accent-pri"
          />
        ) : pickColumn ? (
          <span aria-hidden="true" className="size-4 flex-none" />
        ) : null}
        <div className={cn('flex min-w-0 grow flex-col', isMoney && 'sm:pl-7')}>
          <span
            className={cn(
              'flex flex-wrap items-center gap-x-2 gap-y-0.5',
              reversed && 'text-text-3 line-through',
            )}
          >
            <span className="min-w-0 break-words font-medium">
              {payment ? paymentLine(payment) : posting.description}
            </span>
            {/* Not confirmed → Confirmed by a person · not matched yet → Matched (brick 11). */}
            {payment?.paystack ? (
              <>
                <StatusBadge tone="emerald">Confirmed by Paystack</StatusBadge>
                {payment.paystack.differed ? (
                  <StatusBadge tone="amber">Different amount</StatusBadge>
                ) : null}
              </>
            ) : payment?.match && !payment.voided ? (
              <StatusBadge tone="emerald">{payment.match.words}</StatusBadge>
            ) : payment?.transfer && !payment.voided ? (
              payment.transfer.confirmed ? (
                <StatusBadge tone="slate">
                  Confirmed by {payment.transfer.byName} · not matched yet
                </StatusBadge>
              ) : (
                <StatusBadge tone="amber">Not confirmed</StatusBadge>
              )
            ) : null}
            {payment?.deposit && posting.kind === 'payment' ? (
              <StatusBadge tone="blue">Deposit</StatusBadge>
            ) : null}
            {payment?.invoice?.void ? <StatusBadge tone="slate">Invoice void</StatusBadge> : null}
          </span>
          <span className="num text-sm text-text-3">
            {formatRateDate(posting.businessDate, false)} ·{' '}
            {posting.department ? `${posting.department} · ` : ''}
            {posting.byName} · {at}
            {posting.moveNote ? ` · ${posting.moveNote}` : ''}
          </span>
          {payment && foreignLine(payment) ? (
            <span className="num text-sm text-text-3">{foreignLine(payment)}</span>
          ) : null}
          {payment && tenderedLine(payment) ? (
            <span className="num text-sm text-text-3">{tenderedLine(payment)}</span>
          ) : null}
          {payment?.paystack && payment.paystack.guestFee !== '0.00' ? (
            <span className="num text-sm text-text-3">
              Guest also paid the {naira(payment.paystack.guestFee)} Paystack fee
            </span>
          ) : null}
          {reversal ? (
            <span className="text-sm text-text-2">
              {posting.reversalKind === 'undo'
                ? 'Undone'
                : posting.reversalKind === 'move'
                  ? 'Moved'
                  : posting.reversalKind === 'correction'
                    ? 'Correction'
                    : 'Void'}
              {posting.reason ? ` · ${posting.reason}` : ''} · {posting.byName}
            </span>
          ) : null}
          {expanded && posting.taxLines.length ? (
            <dl className="num mt-1 flex flex-col gap-0.5 text-sm text-text-2">
              <Total label="Net">{naira(posting.net)}</Total>
              {posting.taxLines.map((line) => (
                <Total key={line.name} label={`${line.name} ${line.ratePercent}%`}>
                  {naira(line.amount)}
                </Total>
              ))}
              {dec(posting.rounding).isZero() ? null : (
                <Total label="Rounding">{naira(posting.rounding)}</Total>
              )}
            </dl>
          ) : null}
          <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
            {posting.taxLines.length ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-lg:h-11"
                aria-expanded={expanded}
                onClick={onExpand}
              >
                <ChevronDown
                  className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
                  aria-hidden="true"
                />
                Includes
              </Button>
            ) : null}
            {payment?.invoice ? <PrintInvoice invoice={payment.invoice} online={online} /> : null}
            {payment && !reversal && receiptFor(payment.method) ? (
              <PrintReceipt paymentId={payment.id} online={online} />
            ) : null}
            {undoLeft > 0 ? (
              <Button size="sm" className="max-lg:h-11" disabled={!online} onClick={onUndo}>
                <Undo2 className="size-3.5" aria-hidden="true" />
                Undo · {undoLeft}s
              </Button>
            ) : null}
            {posting.actions.void ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-ro max-lg:h-11"
                disabled={!online}
                onClick={() => onOpen({ kind: 'void', posting })}
              >
                {posting.actions.void === 'correct'
                  ? 'Correct'
                  : posting.actions.void === 'ask'
                    ? 'Void (ask)'
                    : 'Void'}
              </Button>
            ) : null}
            {payment?.paystack && payment.direction === 'in' && !reversed && canRefund ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-lg:h-11"
                disabled={!online}
                title={online ? undefined : 'Refunds need a connection.'}
                onClick={() => onOpen({ kind: 'refund', paymentId: payment.id })}
              >
                Refund
              </Button>
            ) : null}
            {posting.actions.move ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => onOpen({ kind: 'move', postings: [posting] })}
              >
                Move to other folio
              </Button>
            ) : null}
            {posting.actions.confirm ? (
              <Button
                size="sm"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() =>
                  onOpen({ kind: 'confirm', posting, mode: posting.actions.confirm ?? 'ask' })
                }
              >
                <CircleCheck className="size-3.5" aria-hidden="true" />
                {posting.actions.confirm === 'confirm' ? 'Confirm received' : 'Ask to confirm'}
              </Button>
            ) : null}
            {posting.voidBlocked ? (
              <span className="text-xs text-text-3">{posting.voidBlocked}</span>
            ) : null}
          </div>
        </div>
        <span
          className={cn(
            'num flex-none text-right font-medium',
            reversed && 'text-text-3 line-through',
            dec(posting.gross).isNegative() && 'text-text-2',
          )}
        >
          {naira(posting.gross)}
        </span>
      </div>
    </li>
  )
}

export function Total({
  label,
  children,
  strong,
  muted,
}: {
  label: string
  children: ReactNode
  strong?: boolean
  muted?: boolean
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap justify-between gap-x-4',
        strong && 'border-t border-border pt-1 font-semibold',
        muted && 'text-text-3',
      )}
    >
      <dt>{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

// Print invoice on a city ledger payment (brick 12): one audited print per press.
function PrintInvoice({
  invoice,
  online,
}: {
  invoice: { id: string; number: string }
  online: boolean
}) {
  const { print, printing } = usePrintInvoice()
  return (
    <Button
      size="sm"
      variant="ghost"
      className="max-lg:h-11"
      disabled={!online}
      title={online ? undefined : PRINT_OFFLINE}
      loading={printing === invoice.id}
      aria-label={`Print invoice ${invoice.number}`}
      onClick={() => print(invoice.id)}
    >
      <Printer className="size-3.5" aria-hidden="true" />
      Print invoice
    </Button>
  )
}

// Bug report P3-9: money taken at the desk gets a receipt; a city ledger settlement has its invoice
// and a deposit brought forward was receipted by the old system.
const receiptFor = (method: string) => method !== 'city_ledger' && method !== 'brought_forward'

// Print receipt on a payment or refund: one audited print per press (original, then reprints).
function PrintReceipt({ paymentId, online }: { paymentId: string; online: boolean }) {
  const { print, printing } = usePrintReceipt()
  return (
    <Button
      size="sm"
      variant="ghost"
      className="max-lg:h-11"
      disabled={!online}
      title={online ? undefined : RECEIPT_OFFLINE}
      loading={printing === paymentId}
      onClick={() => print(paymentId)}
    >
      <Printer className="size-3.5" aria-hidden="true" />
      Print receipt
    </Button>
  )
}
