// The account header (design #10): name with its account number tag, the facts line ("TIN … · RC …
// · 30-day terms · Pays for room nights"), the actions (Statement, Edit, Credit and terms, Receive
// payment, New booking) and the four figures: Balance, Credit limit with the meter and what's left,
// Past terms (rose above ₦0.00) and Room nights this year. Without city ledger figures, only the
// credit limit and its status.
import { type AccountDetail, CREDIT_STATUS_LABELS, dec } from '@vento/shared'
import { CalendarPlus, FileText, Landmark, Pencil, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ScopeEyebrow } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { CreditMeter } from './credit-meter'
import { balanceWords, CREDIT_TONES, factsLine, leftWords, naira } from './format'
import type { AccountSheet } from './search'
import { NEEDS_CONNECTION } from './search'

type Props = {
  account: AccountDetail
  online: boolean
  // "as of 17:32" on the figures while offline.
  asOf: string | undefined
  onOpen: (sheet: AccountSheet) => void
}

export function AccountHeader({ account, online, asOf, onOpen }: Props) {
  const off = online ? undefined : NEEDS_CONNECTION
  const can = account.can
  const figures = account.figures
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 sm:py-5">
        <div className="flex min-w-0 flex-col gap-1">
          <ScopeEyebrow kind="page" />
          <div className="flex flex-wrap items-center gap-2">
            <h1
              tabIndex={-1}
              className="text-[22px] leading-tight font-semibold tracking-[-0.02em] break-words focus:outline-none sm:text-[24px]"
            >
              {account.name}
            </h1>
            <span className="num rounded-sm bg-surface-2 px-1.5 py-0.5 text-sm font-medium text-text-2 ring-1 ring-border">
              {account.number}
            </span>
            {account.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
            {account.credit.status === 'over' ? (
              <StatusBadge tone="rose">Over limit</StatusBadge>
            ) : null}
          </div>
          <p className="num text-sm text-text-2">{factsLine(account)}</p>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full">
          {can.seeFigures ? (
            <Action
              icon={FileText}
              label="Statement"
              off={off}
              onClick={() => onOpen('statement')}
            />
          ) : null}
          {can.edit ? (
            <Action icon={Pencil} label="Edit" off={off} onClick={() => onOpen('edit')} />
          ) : null}
          {can.credit && !account.archived ? (
            <Action
              icon={ShieldCheck}
              label="Credit and terms"
              off={off}
              onClick={() => onOpen('credit')}
            />
          ) : null}
          {can.receive ? (
            <Action
              icon={Landmark}
              label="Receive payment"
              off={off ?? (account.archived ? 'This account was archived.' : undefined)}
              onClick={() => onOpen('receive')}
            />
          ) : null}
          {can.book && !account.archived ? (
            <Button
              variant="primary"
              className="max-lg:h-11 max-sm:grow"
              disabled={!online}
              title={
                online ? undefined : 'New bookings need a connection to check live availability.'
              }
              onClick={() => onOpen('book')}
            >
              <CalendarPlus className="size-4" aria-hidden="true" />
              New booking
            </Button>
          ) : null}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border px-5 py-4 lg:grid-cols-4">
        {figures ? (
          <Figure label="Balance" sub={asOf ? `as of ${asOf}` : undefined}>
            {balanceWords(figures.balance)}
          </Figure>
        ) : null}
        <Figure
          label="Credit limit"
          className={figures ? undefined : 'col-span-2'}
          sub={
            account.credit.status === 'rates_only' ? (
              'No credit: paid at check-out'
            ) : account.credit.usedPercent !== null ? (
              <span className="flex flex-col gap-1">
                <CreditMeter credit={account.credit} name={account.name} showUsed={false} />
                <span className={cn(account.credit.status === 'over' && 'text-ro')}>
                  {leftWords(account.credit)}
                </span>
              </span>
            ) : (
              <StatusBadge tone={CREDIT_TONES[account.credit.status]}>
                {CREDIT_STATUS_LABELS[account.credit.status]}
              </StatusBadge>
            )
          }
        >
          {dec(account.creditLimit).isZero() ? 'Rates only' : naira(account.creditLimit)}
        </Figure>
        {figures ? (
          <>
            <Figure label="Past terms">
              <span className={cn(dec(figures.ageing.pastTerms).greaterThan(0) && 'text-ro')}>
                {naira(figures.ageing.pastTerms)}
              </span>
            </Figure>
            <Figure label="Room nights this year">{figures.roomNightsThisYear}</Figure>
          </>
        ) : (
          <Figure label="Payment terms" className="col-span-2 lg:col-span-1">
            {account.paymentTermsDays} days
          </Figure>
        )}
      </dl>
    </Card>
  )
}

function Action({
  icon: Icon,
  label,
  off,
  onClick,
}: {
  icon: typeof FileText
  label: string
  off: string | undefined
  onClick: () => void
}) {
  return (
    <Button
      className="max-lg:h-11 max-sm:grow"
      disabled={Boolean(off)}
      title={off}
      onClick={onClick}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </Button>
  )
}

function Figure({
  label,
  sub,
  className,
  children,
}: {
  label: string
  sub?: ReactNode
  className?: string | undefined
  children: ReactNode
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <dt className="text-[11px] leading-4 font-semibold tracking-[0.05em] text-text-3 uppercase">
        {label}
      </dt>
      <dd className="num text-[18px] leading-6 font-semibold tracking-[-0.01em]">{children}</dd>
      {sub ? <dd className="num text-sm text-text-2">{sub}</dd> : null}
    </div>
  )
}
