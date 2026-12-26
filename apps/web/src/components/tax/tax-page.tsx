// Finance › Tax (spec: stage-5-tax-returns.md; design #15 Tax summary, built as a plain tab): one
// company's returns for a month, each a card with its figures, due date and state, and WHT suffered as
// a list. A hotel picked in the switch shows its company; All hotels, the company picked here.

import { useQuery } from '@tanstack/react-query'
import { monthLabel, type TaxMonthView, type TaxReturnCard } from '@vento/shared'
import { Receipt } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { FinanceTabs } from '@/components/payables/finance-tabs'
import { LoadError, RowsSkeleton, SETTINGS_KEPT } from '@/components/settings/load-states'
import { useOfflineNote } from '@/components/shell/offline-banner'
import { PageLink } from '@/components/shell/page-link'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { naira, shortDate } from './format'
import { ReturnCard } from './return-card'

const Dialogs = lazy(() => import('./tax-dialogs').then((m) => ({ default: m.TaxDialogs })))

export type TaxDialog =
  | { kind: 'file' | 'unfile' | 'pay'; card: TaxReturnCard }
  | { kind: 'reverse'; card: TaxReturnCard; paymentId: string }
  | { kind: 'lines'; card: TaxReturnCard; side: 'output' | 'input' }
  | { kind: 'verify'; card: TaxReturnCard }
  | { kind: 'verifyWht'; card: TaxReturnCard; ruleId: string; words: string }

type Props = {
  company: string | undefined
  month: string | undefined
  onSearch: (patch: { company?: string | undefined; month?: string | undefined }) => void
}

const FIELD =
  'num h-11 rounded-sm border border-border-strong bg-surface px-2.5 text-sm text-text lg:h-9'

export function TaxPage({ company, month, onSearch }: Props) {
  useScopedTitle('Tax')
  const me = useMe()
  const online = useOnline()
  // The app's one offline banner says what this page can't do offline (D28).
  useOfflineNote('Filing and payments need a connection.')
  const { scope } = useProperty()
  const [dialog, setDialog] = useState<TaxDialog>()
  const allowed = me.can('tax.remit') || me.can('ledger.view')
  const entityId = scope?.kind === 'hotel' ? scope.hotel.entityId : company
  const view = useQuery({
    ...orpc.tax.month.queryOptions({
      input: { ...(entityId ? { entityId } : {}), ...(month ? { month } : {}) },
    }),
    enabled: allowed,
  })
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading tax returns" />
  if (!allowed) {
    return (
      <NoAccess
        what="tax returns"
        ask="Only finance, a group admin or the owner can see tax returns. Ask your finance team."
      />
    )
  }
  const data = view.data
  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        scope="none"
        title="Tax"
        description={
          data
            ? `${data.company.name} · VAT, consumption tax and WHT from the ledger, month by month.`
            : 'VAT, consumption tax and WHT from the ledger, month by month.'
        }
        actions={
          data ? (
            <Pickers
              view={data}
              companyFixed={scope?.kind === 'hotel'}
              onSearch={(patch) => onSearch(patch)}
            />
          ) : null
        }
      />
      {view.isPending ? (
        <RowsSkeleton rows={6} label="Loading tax returns" />
      ) : !data ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">{problemMessage(view.error)}</p>
          <LoadError
            subject="settings"
            note={SETTINGS_KEPT}
            onRetry={() => view.refetch()}
            retrying={view.isFetching}
          />
        </div>
      ) : (
        <>
          {data.preGoLive ? (
            <p className="rounded-lg bg-bl-bg px-4 py-3 text-bl">
              {monthLabel(data.month)} is from before go-live: Vento has no lines for it. Mark filed
              asks for the amount from the old system.
            </p>
          ) : null}
          {data.returns.length === 0 ? (
            <EmptyState icon={Receipt} tone="brand">
              No tax to return for {data.company.name}. Set up taxes in <PageLink page="taxes" />{' '}
              and map them in <PageLink page="mapping" />.
            </EmptyState>
          ) : (
            <ul className="grid gap-4 xl:grid-cols-2" aria-label="Returns">
              {data.returns.map((card) => (
                <li key={card.key}>
                  <ReturnCard
                    card={card}
                    online={online}
                    canVerify={data.can.verify}
                    canRemit={data.can.remit}
                    onOpen={setDialog}
                  />
                </li>
              ))}
            </ul>
          )}
          <Suffered view={data} />
        </>
      )}
      {dialog && data ? (
        <Suspense fallback={null}>
          <Dialogs view={data} dialog={dialog} onClose={() => setDialog(undefined)} />
        </Suspense>
      ) : null}
    </div>
  )
}

function Pickers({
  view,
  companyFixed,
  onSearch,
}: {
  view: TaxMonthView
  companyFixed: boolean
  onSearch: Props['onSearch']
}) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      {!companyFixed && view.companies.length > 1 ? (
        <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
          <span className="sr-only">Company</span>
          <select
            className={FIELD}
            value={view.company.id}
            onChange={(event) => onSearch({ company: event.target.value, month: undefined })}
          >
            {view.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
        <span className="sr-only">Month</span>
        <input
          type="month"
          className={FIELD}
          value={view.month}
          max={view.latestMonth}
          onChange={(event) => event.target.value && onSearch({ month: event.target.value })}
        />
      </label>
    </div>
  )
}

// WHT suffered: deducted by corporate customers, a list, not a return.
function Suffered({ view }: { view: TaxMonthView }) {
  const s = view.suffered
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="font-semibold">WHT suffered</h2>
        <span className="text-sm text-text-2">
          Deducted by customers · <span className="num">{naira(s.awaited)}</span> awaiting credit
          notes, all months
        </span>
      </div>
      {s.items.length === 0 ? (
        <p className="px-5 py-4 text-text-2">
          No customer deducted WHT in {monthLabel(view.month)}.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {s.items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 px-5 py-3"
            >
              <span className="flex min-w-0 grow basis-60 flex-col">
                <span className="font-medium break-words">{item.words}</span>
                <span className="num text-sm text-text-3">
                  {shortDate(item.date)} · {item.hotelName} ·{' '}
                  {item.certificate ? `Credit note ${item.certificate}` : 'Awaited'}
                </span>
              </span>
              <span className="num font-medium">{naira(item.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
