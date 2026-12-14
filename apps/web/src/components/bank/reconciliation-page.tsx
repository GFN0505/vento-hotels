// One bank account's month (spec: stage-5-bank-reconciliation.md, "Reconciliation", "Sign off"): the
// statement closing balance, less money in not yet on the statement, plus money out not yet on the
// statement, less lines Vento records after the month, against the ledger balance; the difference;
// the statement lines not yet in Vento; Sign off (one click and the PIN) when nothing stands in the
// way, else why not. A signed month shows the figures as they were signed.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  monthLabel,
  type ReconciliationItem,
  type ReconciliationLine,
  type ReconciliationView,
} from '@vento/shared'
import { ArrowLeft, Landmark, PenLine, ShieldCheck, WifiOff } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useState } from 'react'
import { FinanceTabs } from '@/components/payables/finance-tabs'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { naira, shortDate, signedLine, signedNaira } from './format'

const Dialogs = lazy(() => import('./bank-dialogs').then((m) => ({ default: m.BankDialogs })))

type Props = {
  accountId: string
  month: string | undefined
  onMonth: (month: string) => void
}

export function ReconciliationPage({ accountId, month, onMonth }: Props) {
  useScopedTitle('Bank')
  const me = useMe()
  const online = useOnline()
  const [dialog, setDialog] = useState<'closing' | 'sign'>()
  const allowed = me.can('bank.reconcile')
  const view = useQuery({
    ...orpc.bank.reconciliation.queryOptions({
      input: { bankAccountId: accountId, ...(month ? { month } : {}) },
    }),
    enabled: allowed,
  })
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading the reconciliation" />
  if (!allowed) {
    return (
      <NoAccess
        what="bank reconciliation"
        ask="Only finance, a group admin or the owner can reconcile bank accounts. Ask your finance team."
      />
    )
  }
  const back = (
    <Link
      to="/finance/bank"
      className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-text-2 hover:text-text lg:min-h-8"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Bank accounts
    </Link>
  )
  if (view.isPending) {
    return (
      <div className="flex flex-col gap-5">
        <FinanceTabs />
        {back}
        <RowsSkeleton rows={6} label="Loading the reconciliation" />
      </div>
    )
  }
  if (!view.data) {
    return (
      <div className="flex flex-col gap-3">
        <FinanceTabs />
        {back}
        <p className="font-medium">{problemMessage(view.error)}</p>
        <LoadError onRetry={() => view.refetch()} retrying={view.isFetching} />
      </div>
    )
  }
  const data = view.data
  const f = data.figures
  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      {back}
      <PageHeader
        scope="none"
        title={data.account.short}
        badge={
          data.signed ? (
            <StatusBadge tone="emerald">Signed</StatusBadge>
          ) : (
            <StatusBadge tone="slate">Not signed</StatusBadge>
          )
        }
        description={`${data.account.companyName} · ${data.account.ledgerAccount ?? 'Not mapped to a ledger account'}`}
        actions={
          <>
            <MonthPick view={data} onMonth={onMonth} />
            {data.can.setClosing ? (
              <Button
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => setDialog('closing')}
              >
                <PenLine className="size-4" aria-hidden="true" />
                Type closing balance
              </Button>
            ) : null}
            {data.signed ? null : (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={!online || !data.can.signOff}
                aria-describedby={data.blockers.length ? 'sign-off-blockers' : undefined}
                onClick={() => setDialog('sign')}
              >
                <ShieldCheck className="size-4" aria-hidden="true" />
                Sign off
              </Button>
            )}
          </>
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Reconciling needs a connection.
        </p>
      ) : null}
      {data.signed ? (
        <p className="rounded-lg bg-em-bg px-4 py-3 font-medium text-em">
          {signedLine(data.signed)}. {monthLabel(data.month)} is locked as signed.
        </p>
      ) : data.blockers.length && !data.notice ? (
        <ul
          id="sign-off-blockers"
          className="flex flex-col gap-1 rounded-lg bg-am-bg px-4 py-3 text-am"
          aria-label="Before Sign off"
        >
          {data.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : null}
      {data.notice || !f ? (
        <EmptyState icon={Landmark} tone="brand">
          {data.notice ?? 'Nothing to show for this month.'}
        </EmptyState>
      ) : (
        <>
          <Card className="overflow-hidden">
            <h2 className="border-b border-border px-5 py-3 font-semibold">
              {monthLabel(data.month)}
            </h2>
            <dl className="divide-y divide-border">
              <Sum
                label="Statement closing balance"
                value={f.closing.balance === null ? 'Not set' : signedNaira(f.closing.balance)}
                note={
                  f.closing.date
                    ? `${f.closing.source === 'typed' ? `Typed by ${f.closing.byName}` : 'From the statement'} · ${shortDate(f.closing.date)}`
                    : "Type the statement's closing balance."
                }
              />
              <Sum
                label="Less money in not yet on the statement"
                value={signedNaira(f.moneyIn.total)}
              />
              <Sum
                label="Plus money out not yet on the statement"
                value={signedNaira(f.moneyOut.total)}
              />
              {f.later.items.length ? (
                <Sum
                  label="Less lines Vento records after the month"
                  value={signedNaira(f.later.total)}
                />
              ) : null}
              <Sum label="Ledger balance" value={signedNaira(f.ledgerBalance)} strong />
              <Sum
                label="Difference"
                value={f.difference === null ? '—' : signedNaira(f.difference)}
                tone={f.difference === '0.00' ? 'good' : f.difference === null ? null : 'bad'}
                strong
              />
            </dl>
          </Card>
          <Items
            title="Money in not yet on the statement"
            items={f.moneyIn.items}
            total={f.moneyIn.total}
            empty="Every desk transfer in the ledger is on the statement."
          />
          <Items
            title="Money out not yet on the statement"
            items={f.moneyOut.items}
            total={f.moneyOut.total}
            empty="Every bill payment and top-up is on the statement."
          />
          {f.later.items.length ? (
            <Lines title="On the statement, in Vento after the month" lines={f.later.items} />
          ) : null}
          <Lines
            title="Statement lines not yet in Vento"
            lines={f.notInVento.items}
            empty="Every line on the statement is matched or posted."
            action={
              f.notInVento.items.length && !data.signed ? (
                <Link
                  to="/cash/matching"
                  search={{ segment: 'money_out' }}
                  className="text-sm font-medium text-pri-ink hover:underline"
                >
                  Open Matching
                </Link>
              ) : null
            }
          />
        </>
      )}
      {dialog ? (
        <Suspense fallback={null}>
          <Dialogs view={data} dialog={dialog} onClose={() => setDialog(undefined)} />
        </Suspense>
      ) : null}
    </div>
  )
}

function MonthPick({ view, onMonth }: { view: ReconciliationView; onMonth: (m: string) => void }) {
  const months = view.months.some((m) => m.month === view.month)
    ? view.months
    : [{ month: view.month, signed: false }, ...view.months]
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
      <span className="sr-only">Month</span>
      <select
        className="num h-11 rounded-sm border border-border-strong bg-surface px-2.5 text-sm text-text lg:h-9"
        value={view.month}
        onChange={(event) => onMonth(event.target.value)}
      >
        {months.map((m) => (
          <option key={m.month} value={m.month}>
            {monthLabel(m.month)}
            {m.signed ? ' · signed' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

function Sum({
  label,
  value,
  note,
  strong,
  tone,
}: {
  label: string
  value: string
  note?: string
  strong?: boolean
  tone?: 'good' | 'bad' | null
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-5 py-3">
      <dt className={cn('flex flex-col', strong && 'font-semibold')}>
        {label}
        {note ? <span className="text-sm font-normal text-text-3">{note}</span> : null}
      </dt>
      <dd
        className={cn(
          'num text-right',
          strong && 'font-semibold',
          tone === 'good' && 'text-em',
          tone === 'bad' && 'text-ro',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

function Section({
  title,
  total,
  action,
  children,
}: {
  title: string
  total?: string | undefined
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
        <span className="flex items-center gap-3">
          {action}
          {total ? <span className="num font-semibold">{total}</span> : null}
        </span>
      </div>
      {children}
    </Card>
  )
}

function Items({
  title,
  items,
  total,
  empty,
}: {
  title: string
  items: ReconciliationItem[]
  total: string
  empty: string
}) {
  return (
    <Section title={title} total={items.length ? naira(total) : undefined}>
      {items.length === 0 ? (
        <p className="px-5 py-4 text-text-2">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 px-5 py-3"
            >
              <span className="flex min-w-0 grow basis-60 flex-col">
                <ItemLink item={item} />
                <span className="num text-sm text-text-3">{shortDate(item.date)}</span>
              </span>
              <span className="num font-medium">{naira(item.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function ItemLink({ item }: { item: ReconciliationItem }) {
  const cls = 'font-medium break-words text-pri-ink hover:underline'
  if (item.opens?.to === 'bill') {
    return (
      <Link to="/finance/bills/$billId" params={{ billId: item.opens.id }} className={cls}>
        {item.words}
      </Link>
    )
  }
  if (item.opens?.to === 'petty_cash' && item.opens.propertyId) {
    return (
      <Link to="/finance/petty-cash" search={{ hotel: item.opens.propertyId }} className={cls}>
        {item.words}
      </Link>
    )
  }
  if (item.opens?.to === 'stay' && item.opens.propertyId) {
    return (
      <Link
        to="/folio/$stayId"
        params={{ stayId: item.opens.id }}
        search={{ hotel: item.opens.propertyId }}
        className={cls}
      >
        {item.words}
      </Link>
    )
  }
  return <span className="font-medium break-words">{item.words}</span>
}

function Lines({
  title,
  lines,
  empty,
  action,
}: {
  title: string
  lines: ReconciliationLine[]
  empty?: string
  action?: ReactNode
}) {
  return (
    <Section title={title} action={action}>
      {lines.length === 0 ? (
        <p className="px-5 py-4 text-text-2">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {lines.map((line) => (
            <li
              key={line.id}
              className="flex flex-wrap items-start justify-between gap-3 px-5 py-3"
            >
              <span className="flex min-w-0 grow basis-60 flex-col">
                <span className="font-medium break-words">{line.narration}</span>
                <span className="num text-sm text-text-3">
                  {shortDate(line.date)} · {line.direction === 'in' ? 'Money in' : 'Money out'} ·{' '}
                  {line.note}
                </span>
              </span>
              <span className="num font-medium">{signedNaira(line.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
