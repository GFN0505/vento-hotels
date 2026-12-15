// The ledger reports' controls (spec: stage-5-ledger-posts.md, "P&L report", "Account detail
// report"): a month; for the P&L, this hotel or the whole company (finance and the owner only); for
// account detail, which account of the hotel's company.
import { useQuery } from '@tanstack/react-query'
import { REPORTS, type ReportKey, type ReportView } from '@vento/shared'
import { DebitCreditHint } from '@/components/ledger/debit-credit-hint'
import { orpc } from '@/lib/api'
import type { OnReportSearch, ReportSearch } from './report-page'

// What the report is for, in one plain line (the catalogue's), and what Debit and Credit mean where
// the report has those columns.
export function LedgerAbout({ report }: { report: ReportKey }) {
  return (
    <div className="-mt-2 flex flex-col gap-1">
      <p className="text-text-2">{REPORTS[report].about}.</p>
      {report === 'profit_and_loss' ||
      report === 'bank_reconciliation' ||
      report === 'tax_return' ? null : (
        <DebitCreditHint />
      )}
    </div>
  )
}

const FIELD =
  'h-11 rounded-sm border border-border-strong bg-surface px-2.5 text-sm text-text lg:h-8 num'

export function LedgerFilters({
  report,
  view,
  search,
  onSearch,
}: {
  report: ReportKey
  view: ReportView | undefined
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const latest = view?.latest ?? undefined
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
        Month
        <input
          type="month"
          className={FIELD}
          value={(search.date ?? view?.from ?? '').slice(0, 7)}
          max={latest?.slice(0, 7)}
          onChange={(event) => event.target.value && onSearch({ date: `${event.target.value}-01` })}
        />
      </label>
      {report === 'profit_and_loss' ? <Scope view={view} onSearch={onSearch} /> : null}
      {report === 'account_detail' ? (
        <AccountPick view={view} search={search} onSearch={onSearch} />
      ) : null}
      {report === 'bank_reconciliation' ? (
        <BankPick view={view} search={search} onSearch={onSearch} />
      ) : null}
      {report === 'tax_return' && view?.taxReturn ? (
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
          Return
          <select
            className={`${FIELD} max-w-full sm:min-w-64`}
            value={search.tax ?? view.taxReturn.key}
            onChange={(event) => onSearch({ tax: event.target.value })}
          >
            {view.taxReturn.options.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {report === 'trial_balance' ? (
        <p className="pb-2 text-sm text-text-3 lg:pb-1.5">
          {view ? `${view.hotel.entityName}: every hotel of the company` : 'The hotel’s company'}
        </p>
      ) : null}
    </div>
  )
}

function Scope({ view, onSearch }: { view: ReportView | undefined; onSearch: OnReportSearch }) {
  if (!view) return null
  // A GM sees their own hotel's P&L: there's nothing to switch to.
  if (!view.canCompanyWide) {
    return <p className="pb-2 text-sm text-text-3 lg:pb-1.5">{view.hotel.name} only</p>
  }
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-text-2">
      Show
      <select
        className={FIELD}
        value={view.companyWide ? 'company' : 'hotel'}
        onChange={(event) => onSearch({ all: event.target.value === 'company' || undefined })}
      >
        <option value="hotel">{view.hotel.name}</option>
        <option value="company">{view.hotel.entityName} (every hotel)</option>
      </select>
    </label>
  )
}

function AccountPick({
  view,
  search,
  onSearch,
}: {
  view: ReportView | undefined
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const entityId = view?.hotel.entityId
  const accounts = useQuery({
    ...orpc.ledger.accounts.queryOptions({ input: { entityId: entityId ?? '', pageSize: 100 } }),
    enabled: Boolean(entityId),
  })
  const items = accounts.data?.items ?? []
  const value = search.account ?? view?.account?.id ?? ''
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
      Account
      <select
        className={`${FIELD} max-w-full sm:min-w-72`}
        value={value}
        disabled={items.length === 0}
        onChange={(event) => onSearch({ account: event.target.value })}
      >
        {items.length === 0 && view?.account ? (
          <option value={view.account.id}>{view.account.label}</option>
        ) : null}
        {items.map((account) => (
          <option key={account.id} value={account.id}>
            {account.number} {account.name}
          </option>
        ))}
      </select>
    </label>
  )
}

// Bank reconciliation (Stage 5 brick 7): which bank account of the hotel's company.
function BankPick({
  view,
  search,
  onSearch,
}: {
  view: ReportView | undefined
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  const accounts = useQuery(orpc.bank.accounts.queryOptions({ input: {} }))
  const items = (accounts.data?.items ?? []).filter((a) => a.companyId === view?.hotel.entityId)
  const value = search.account ?? view?.account?.id ?? ''
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-text-2">
      Bank account
      <select
        className={`${FIELD} max-w-full sm:min-w-64`}
        value={value}
        disabled={items.length === 0}
        onChange={(event) => onSearch({ account: event.target.value })}
      >
        {items.length === 0 && view?.account ? (
          <option value={view.account.id}>{view.account.label}</option>
        ) : null}
        {items.map((account) => (
          <option key={account.id} value={account.id}>
            {account.label}
          </option>
        ))}
      </select>
    </label>
  )
}
