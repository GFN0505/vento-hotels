// One return's card (spec: "User flow", "Main path"): the figures (each opens its lines), the
// due date and state, notes (before go-live, nothing posted, VAT credit, the ledger differs, changed
// since filed), what stops Mark filed, the payments, and the actions the person may take.
import { isPayrollKind, type TaxFigures, type TaxReturnCard } from '@vento/shared'
import { FileCheck2, Paperclip, Undo2, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { naira, STATUS_TONES, shortDate } from './format'
import type { TaxDialog } from './tax-page'

type Props = {
  card: TaxReturnCard
  online: boolean
  canVerify: boolean
  canRemit: boolean
  onOpen: (dialog: TaxDialog) => void
}

export function ReturnCard({ card, online, canVerify, canRemit, onOpen }: Props) {
  const figures: TaxFigures = card.filed?.figures ?? card.live
  const headingId = `tax-${card.key.replace(':', '-')}`
  const fromLines = !figures.preGoLive
  return (
    <Card
      role="region"
      className="flex h-full flex-col overflow-hidden"
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-5 py-3">
        <div className="flex min-w-0 flex-col">
          <h2 id={headingId} className="font-semibold">
            {card.label}
          </h2>
          <p className="text-sm text-text-2">
            {card.authority}
            {card.account ? ` · ${card.account}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <StatusBadge tone={STATUS_TONES[card.status]}>{card.statusWords}</StatusBadge>
          {card.due ? (
            <span className="flex items-center gap-1 text-sm text-text-2">
              {card.due.words}
              {card.due.toVerify && canVerify ? (
                <button
                  type="button"
                  className="min-h-11 px-1 font-medium text-pri-ink hover:underline lg:min-h-0"
                  onClick={() => onOpen({ kind: 'verify', card })}
                >
                  Verify
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
      <dl className="divide-y divide-border">
        {card.kind === 'vat' ? (
          <>
            <Figure
              label="Output VAT"
              value={figures.output}
              check={figures.check?.output}
              onOpen={fromLines ? () => onOpen({ kind: 'lines', card, side: 'output' }) : undefined}
            />
            <Figure
              label="Less input VAT"
              value={figures.input ?? '0.00'}
              check={figures.check?.input ?? undefined}
              onOpen={fromLines ? () => onOpen({ kind: 'lines', card, side: 'input' }) : undefined}
            />
            <Figure label="VAT to pay" value={figures.toPay} strong />
          </>
        ) : isPayrollKind(card.kind) ? (
          // Stage 5 brick 13: a payroll remittance carries its approved run's figure; no tax lines.
          <Figure label="From payroll" value={figures.toPay} strong />
        ) : (
          <>
            <Figure
              label={card.kind === 'wht' ? 'WHT deducted' : 'Consumption tax charged'}
              value={figures.output}
              check={figures.check?.output}
              onOpen={fromLines ? () => onOpen({ kind: 'lines', card, side: 'output' }) : undefined}
            />
            <Figure label="To pay" value={figures.toPay} strong />
          </>
        )}
        {card.payments.length ? (
          <Figure label="Paid" value={card.paid} note={`${naira(card.left)} still to pay`} />
        ) : null}
      </dl>
      {card.notes.length ? (
        <ul className="flex flex-col gap-1 border-t border-border bg-surface-2 px-5 py-3 text-sm text-text-2">
          {card.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      {card.filed ? (
        <p className="border-t border-border px-5 py-3 text-sm text-text-2">
          Filed by {card.filed.byName} on {shortDate(card.filed.filedOn)}
          {card.filed.reference ? ` · reference ${card.filed.reference}` : ''}
        </p>
      ) : null}
      {card.payments.length ? (
        <Payments card={card} online={online} canRemit={canRemit} onOpen={onOpen} />
      ) : null}
      <div className="grow" />
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
        {card.can.pay ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online}
            onClick={() => onOpen({ kind: 'pay', card })}
          >
            <Wallet className="size-4" aria-hidden="true" />
            Record payment
          </Button>
        ) : null}
        {!card.filed && card.can.file ? (
          <Button
            variant="primary"
            className="max-lg:h-11"
            disabled={!online || card.blockers.length > 0}
            aria-describedby={card.blockers.length ? `${headingId}-blockers` : undefined}
            onClick={() => onOpen({ kind: 'file', card })}
          >
            <FileCheck2 className="size-4" aria-hidden="true" />
            Mark filed
          </Button>
        ) : null}
        {card.can.unfile ? (
          <Button
            className="max-lg:h-11"
            disabled={!online}
            onClick={() => onOpen({ kind: 'unfile', card })}
          >
            <Undo2 className="size-4" aria-hidden="true" />
            Unfile
          </Button>
        ) : null}
        {!card.filed && card.blockers.length ? (
          <p id={`${headingId}-blockers`} className="text-sm text-am">
            {card.blockers[0]}
          </p>
        ) : null}
        {!card.filed && canVerify && card.whtToVerify[0] ? (
          <Button
            className="max-lg:h-11"
            disabled={!online}
            onClick={() => {
              const rule = card.whtToVerify[0]
              if (rule) onOpen({ kind: 'verifyWht', card, ruleId: rule.ruleId, words: rule.words })
            }}
          >
            Verify WHT rule
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

function Figure({
  label,
  value,
  check,
  note,
  strong,
  onOpen,
}: {
  label: string
  value: string
  check?: string | undefined
  note?: string
  strong?: boolean
  onOpen?: (() => void) | undefined
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-5 py-3">
      <dt className={cn('flex flex-col', strong && 'font-semibold')}>
        {label}
        {check !== undefined && check !== value ? (
          <span className="num text-sm font-normal text-text-3">Tax lines {naira(check)}</span>
        ) : null}
        {note ? <span className="num text-sm font-normal text-text-3">{note}</span> : null}
      </dt>
      <dd className={cn('num text-right', strong && 'text-lg font-semibold')}>
        {onOpen ? (
          <button
            type="button"
            className="min-h-11 font-medium text-pri-ink hover:underline lg:min-h-0"
            aria-label={`${label} ${naira(value)}: open the lines`}
            onClick={onOpen}
          >
            {naira(value)}
          </button>
        ) : (
          naira(value)
        )}
      </dd>
    </div>
  )
}

function Payments({
  card,
  online,
  canRemit,
  onOpen,
}: {
  card: TaxReturnCard
  online: boolean
  canRemit: boolean
  onOpen: Props['onOpen']
}) {
  const openReceipt = async (paymentId: string) => {
    // Open the tab first so the browser doesn't block it, then point it at the short-lived link.
    const tab = window.open('', '_blank', 'noopener')
    try {
      const link = await api.tax.receipt({ paymentId })
      if (tab) tab.location.href = link.url
      else window.location.assign(link.url)
    } catch (error) {
      tab?.close()
      window.alert(problemMessage(error))
    }
  }
  return (
    <div className="border-t border-border">
      <h3 className="px-5 pt-3 text-sm font-semibold text-text-2">Payments</h3>
      <ul className="divide-y divide-border">
        {card.payments.map((p) => (
          <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
            <span
              className={cn('flex min-w-0 grow basis-56 flex-col', p.reversed && 'text-text-3')}
            >
              <span className="font-medium break-words">
                {shortDate(p.paidOn)} · {p.bank} · receipt {p.receiptNumber}
              </span>
              <span className="text-sm text-text-3">
                {p.journalNumber} · {p.byName}
                {p.matched ? ' · matched to the bank' : ''}
                {p.matched && canRemit && !p.reversed
                  ? ' (to reverse it, unmatch it in Matching › Money out first)'
                  : ''}
                {p.reversed ? ` · reversed by ${p.reversed.byName}: ${p.reversed.reason}` : ''}
              </span>
            </span>
            <span className="flex items-center gap-1">
              <span className={cn('num font-medium', p.reversed && 'text-text-3 line-through')}>
                {naira(p.amount)}
              </span>
              {p.hasFile ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="max-lg:size-11"
                  aria-label={`Open receipt ${p.receiptNumber}`}
                  disabled={!online}
                  onClick={() => void openReceipt(p.id)}
                >
                  <Paperclip className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
              {canRemit && !p.reversed && !p.matched ? (
                <Button
                  variant="ghost"
                  className="max-lg:h-11"
                  disabled={!online}
                  onClick={() => onOpen({ kind: 'reverse', card, paymentId: p.id })}
                >
                  Reverse
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
