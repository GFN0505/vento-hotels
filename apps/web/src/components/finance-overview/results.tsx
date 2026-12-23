// The overview's first band (spec: stage-5-finance-home, "Sales / Costs / Profit"): one card with
// the month's three figures side by side, each with its change in words, and a bar showing how much
// of sales went on costs. Sales and costs are earned and incurred (accrual), so a line under them
// says so, then what the books don't hold yet: sales waiting in Suspense, and wages or cost of
// sales with nothing posted. Each figure opens the P&L behind it. A loss reads "Loss" in words and
// its amount in the danger token, never colour alone.
import { Link } from '@tanstack/react-router'
import type { FinanceOverview } from '@vento/shared'
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CircleAlert,
  Equal,
  type LucideIcon,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { viaState } from '@/lib/via'
import {
  type Change,
  changeLine,
  fullNaira,
  outShare,
  profitNotes,
  type ReportLink,
  suspenseLine,
  wholeNaira,
} from './model'

type Pnl = NonNullable<FinanceOverview['profitAndLoss']>

type Props = {
  pnl: Pnl | undefined
  period: FinanceOverview['period'] | undefined
  link: ReportLink | null
  // Finance can open Accounting from the empty state.
  accounting: boolean
  // Those who may map charge codes (ledger.setup) get a link from the Suspense line.
  canMap: boolean
}

export function ResultsCard({ pnl, period, link, accounting, canMap }: Props) {
  if (pnl && !pnl.posted) return <NothingPosted accounting={accounting} />
  const ready = pnl && period
  const loss = ready ? pnl.current.profit.startsWith('-') : false
  const share = ready ? outShare(pnl.current.moneyIn, pnl.current.moneyOut) : null
  const change = (now: string, before: string) =>
    ready ? changeLine(now, before, period, pnl.previousPosted, pnl.booksStart) : undefined
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card motion-safe:animate-[tile-in_320ms_ease-out_both]">
      <div className="grid gap-px bg-border sm:grid-cols-3">
        <Figure
          icon={ArrowDownLeft}
          tone="bg-em-bg text-em"
          label="Sales"
          amount={ready ? pnl.current.moneyIn : undefined}
          change={ready ? change(pnl.current.moneyIn, pnl.previous.moneyIn) : undefined}
          link={link}
        />
        <Figure
          icon={ArrowUpRight}
          tone="bg-am-bg text-am"
          label="Costs"
          amount={ready ? pnl.current.moneyOut : undefined}
          change={ready ? change(pnl.current.moneyOut, pnl.previous.moneyOut) : undefined}
          link={link}
        />
        <Figure
          icon={loss ? TrendingDown : TrendingUp}
          tone={loss ? 'bg-ro-bg text-ro' : 'bg-pri-soft text-pri-ink'}
          label={loss ? 'Loss' : 'Profit'}
          amount={ready ? pnl.current.profit : undefined}
          change={ready ? change(pnl.current.profit, pnl.previous.profit) : undefined}
          link={link}
          danger={loss}
        />
      </div>
      {share !== null ? <OutBar share={share} /> : null}
      {pnl ? <Notes pnl={pnl} canMap={canMap} /> : null}
    </div>
  )
}

// What the figures are (earned, not cash) and what the books don't hold yet.
function Notes({ pnl, canMap }: { pnl: Pnl; canMap: boolean }) {
  const notes = profitNotes(pnl)
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-surface-2/50 px-4 py-3 sm:px-5">
      <p className="text-sm text-text-2">
        Sales and costs are what was earned and incurred, paid or not, before VAT, consumption tax
        and service charge.
      </p>
      {pnl.suspense ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-am">
          <CircleAlert className="size-4 flex-none" aria-hidden="true" />
          <span className="num font-medium">{suspenseLine(pnl.suspense)}</span>
          {canMap ? (
            <Link
              to="/finance/accounting"
              search={{ company: pnl.suspense.entityId, tab: 'mapping', unmapped: true }}
              className="inline-flex w-fit items-center gap-1.5 font-medium text-pri-ink hover:underline max-lg:min-h-11"
            >
              Map charge codes
            </Link>
          ) : null}
        </p>
      ) : null}
      {notes.map((line) => (
        <p key={line} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-text-2">
          <Minus className="size-4 flex-none" aria-hidden="true" />
          {line}
        </p>
      ))}
    </div>
  )
}

function Figure({
  icon: Icon,
  tone,
  label,
  amount,
  change,
  link,
  danger = false,
}: {
  icon: LucideIcon
  tone: string
  label: string
  amount: string | undefined
  change: Change | undefined
  link: ReportLink | null
  danger?: boolean
}) {
  const body = (
    <>
      <span className="flex items-center gap-2.5">
        <span className={cn('grid size-8 flex-none place-items-center rounded-lg', tone)}>
          <Icon className="size-4" aria-hidden="true" strokeWidth={1.9} />
        </span>
        <span className="grow text-sm font-medium text-text-2">{label}</span>
        {link ? (
          <ArrowUpRight
            className="size-4 text-text-3 transition-colors group-hover:text-pri-ink"
            aria-hidden="true"
          />
        ) : null}
      </span>
      {amount === undefined ? (
        <span aria-hidden="true" className="h-8 w-32 animate-pulse rounded-sm bg-surface-2" />
      ) : (
        <span
          className={cn(
            'num text-[24px] leading-none font-semibold tracking-[-0.02em] sm:text-[28px]',
            danger && 'text-ro',
          )}
        >
          <span aria-hidden="true">{wholeNaira(amount)}</span>
          <span className="sr-only">{fullNaira(amount)}</span>
        </span>
      )}
      {change ? (
        <ChangeLine change={change} />
      ) : (
        <span aria-hidden="true" className="h-5 w-44 animate-pulse rounded-sm bg-surface-2" />
      )}
    </>
  )
  const classes = 'flex min-w-0 flex-col gap-3 bg-surface p-4 sm:p-5'
  if (!link || amount === undefined) return <div className={classes}>{body}</div>
  return (
    <Link
      to="/reports/$report"
      params={{ report: link.report }}
      search={link.search as never}
      state={viaState('/finance')}
      className={cn(classes, 'group transition-colors hover:bg-surface-2')}
    >
      {body}
    </Link>
  )
}

const CHANGE_ICONS: Record<Change['direction'], LucideIcon> = {
  up: TrendingUp,
  down: TrendingDown,
  same: Equal,
  none: Minus,
}

function ChangeLine({ change }: { change: Change }) {
  const Icon = CHANGE_ICONS[change.direction]
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-text-2 sm:text-sm">
      <Icon className="size-3.5 flex-none text-text-3" aria-hidden="true" />
      {change.words}
    </span>
  )
}

// "Costs were 72% of sales": the rest is what the hotel kept.
function OutBar({ share }: { share: number }) {
  const over = share > 100
  const words = `Costs were ${share}% of sales`
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-surface-2/50 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
      <div
        role="img"
        aria-label={words}
        className="flex h-2 min-w-0 grow overflow-hidden rounded-full bg-em-dot"
      >
        <span
          className={cn('h-full rounded-full', over ? 'bg-ro-dot' : 'bg-am-dot')}
          style={{ width: `${Math.min(share, 100)}%` }}
        />
      </div>
      <span aria-hidden="true" className="num flex-none text-sm text-text-2">
        {words}
      </span>
    </div>
  )
}

function NothingPosted({ accounting }: { accounting: boolean }) {
  return (
    <Panel>
      <span className="grid size-10 flex-none place-items-center rounded-xl bg-sl-bg text-sl">
        <Minus className="size-5" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-semibold">Nothing in the books for this month yet</p>
        <p className="text-text-2">
          Sales, costs and profit show here once night audit has posted a day.
        </p>
        {accounting ? (
          <Link
            to="/finance/accounting"
            className="mt-1 inline-flex w-fit items-center gap-1.5 font-medium text-pri-ink hover:underline max-lg:min-h-11"
          >
            <BookOpen className="size-4" aria-hidden="true" />
            Open Accounting
          </Link>
        ) : null}
      </div>
    </Panel>
  )
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-dashed border-border-strong bg-surface p-5 shadow-card">
      {children}
    </div>
  )
}
