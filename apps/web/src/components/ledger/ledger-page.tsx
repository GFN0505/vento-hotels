// Finance › Ledger (spec: stage-5-chart-of-accounts, "User flow" 1; design #15 Journals): one
// company's ledger, for a member who works at every hotel of it. Tabs Journals, Chart of accounts,
// Mapping and Months; Trial balance opens the report viewer; New journal (N) for journal.post. The
// ledger needs a connection: offline it shows what was loaded and changes wait.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Landmark, Plus, Rows3, WifiOff } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { typing } from '@/components/corporate/permissions'
import { FinanceTabs } from '@/components/payables/finance-tabs'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { AccountsTab } from './accounts-tab'
import { companyLine } from './format'
import { JournalsTab } from './journals-tab'
import { MappingTab } from './mapping-tab'
import { MonthsTab } from './months-tab'
import type { LedgerSearch, LedgerTab, OnLedgerSearch } from './search'
import { SuspenseBanner } from './suspense-banner'

const JournalSheet = lazy(() =>
  import('./journal-sheet').then((m) => ({ default: m.JournalSheet })),
)

// Each tab's one plain line, for the owner as much as for finance.
const TABS: readonly { tab: LedgerTab; label: string; about: string }[] = [
  {
    tab: 'journals',
    label: 'Journals',
    about: "The company's books. Each hotel's day is written here automatically after night audit.",
  },
  {
    tab: 'accounts',
    label: 'Chart of accounts',
    about: 'The list of headings money is recorded under, like Cash, Room revenue or VAT owed.',
  },
  {
    tab: 'mapping',
    label: 'Mapping',
    about:
      'Tells Vento which heading each charge, tax and payment goes to. Anything not mapped waits in Suspense.',
  },
  {
    tab: 'months',
    label: 'Months',
    about: "Lock a month once it's checked so nothing changes it.",
  },
]

type Props = { search: LedgerSearch; onSearch: OnLedgerSearch }

export function LedgerPage({ search, onSearch }: Props) {
  useScopedTitle('Ledger', { groupWide: true })
  const me = useMe()
  const online = useOnline()
  const canRead = me.can('ledger.view')
  const overview = useQuery({
    ...orpc.ledger.overview.queryOptions({ input: {} }),
    enabled: canRead,
  })
  const companies = overview.data?.companies ?? []
  const company = companies.find((c) => c.id === search.company) ?? companies[0]
  const can = overview.data?.can
  const tab: LedgerTab = search.tab ?? 'journals'

  useEffect(() => {
    if (!can?.post || !online || !company) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return
      if (typing(event.target) || search.sheet || document.querySelector('dialog[open]')) return
      event.preventDefault()
      onSearch({ sheet: 'new', tab: undefined }, { push: true })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [can?.post, online, company, search.sheet, onSearch])

  if (me.isPending) return <RowsSkeleton rows={6} label="Loading the ledger" />
  if (!canRead) {
    return (
      <NoAccess
        what="the ledger"
        ask="Only finance and the owner can open the ledger. Ask finance."
      />
    )
  }
  if (overview.isPending) return <RowsSkeleton rows={6} label="Loading the ledger" />
  if (!overview.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Couldn't load the ledger.</p>
        <LoadError onRetry={() => overview.refetch()} retrying={overview.isFetching} />
      </div>
    )
  }
  if (!company) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader scope="group-wide" title="General ledger" />
        <EmptyState icon={Landmark}>
          A company's ledger covers every one of its hotels. Ask the owner for access to all the
          hotels of a company.
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        scope="group-wide"
        title="General ledger"
        description={<span className="num">{companyLine(company)}</span>}
        actions={
          <>
            {companies.length > 1 ? (
              <div className="w-full sm:w-64">
                <SelectField
                  label="Company"
                  value={company.id}
                  options={companies.map((c) => ({ value: c.id, label: c.name }))}
                  onChange={(event) =>
                    onSearch({ company: event.target.value, journal: undefined, page: undefined })
                  }
                />
              </div>
            ) : null}
            <Link
              to="/reports/$report"
              params={{ report: 'trial_balance' }}
              search={{ hotel: company.hotels[0]?.id } as never}
              className="inline-flex h-11 items-center gap-2 rounded-sm border border-border-strong bg-surface px-4 font-medium text-text hover:bg-surface-2 lg:h-10"
            >
              <Rows3 className="size-4" aria-hidden="true" />
              Trial balance
            </Link>
            {can?.post ? (
              <Button
                variant="primary"
                size="lg"
                className="max-lg:h-11"
                disabled={!online}
                title={online ? undefined : 'Changes need a connection.'}
                aria-keyshortcuts="N"
                onClick={() => onSearch({ sheet: 'new', tab: undefined }, { push: true })}
              >
                <Plus className="size-4" aria-hidden="true" />
                New journal
                <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">
                  N
                </kbd>
              </Button>
            ) : null}
          </>
        }
      />
      <SuspenseBanner company={company} onSearch={onSearch} />
      <nav aria-label="Ledger" className="-mt-1 flex gap-1 overflow-x-auto">
        {TABS.map((each) => {
          const active = each.tab === tab
          return (
            <button
              key={each.tab}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() =>
                onSearch(
                  {
                    tab: each.tab === 'journals' ? undefined : each.tab,
                    page: undefined,
                    unmapped: undefined,
                  },
                  { push: true },
                )
              }
              className={cn(
                'flex h-11 flex-none items-center gap-1.5 rounded-full px-3.5 font-medium whitespace-nowrap text-text-2 hover:bg-surface-2 hover:text-text lg:h-8',
                active && 'bg-pri-soft text-pri-ink',
              )}
            >
              {each.label}
              {each.tab === 'journals' && company.waiting > 0 ? (
                <StatusBadge tone="amber">{company.waiting}</StatusBadge>
              ) : null}
              {each.tab === 'mapping' && company.unmapped > 0 ? (
                <StatusBadge tone="amber">{company.unmapped}</StatusBadge>
              ) : null}
            </button>
          )
        })}
      </nav>
      <p className="-mt-2 text-sm text-text-2">{TABS.find((each) => each.tab === tab)?.about}</p>
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          You're offline. Showing the ledger as last loaded; changes need a connection.
        </p>
      ) : null}
      {tab === 'journals' ? (
        <JournalsTab company={company} can={can} search={search} onSearch={onSearch} />
      ) : tab === 'accounts' ? (
        <AccountsTab company={company} canSetup={can?.setup ?? false} />
      ) : tab === 'mapping' ? (
        <MappingTab
          company={company}
          canSetup={can?.setup ?? false}
          unmappedOnly={search.unmapped ?? false}
          onShowAll={() => onSearch({ unmapped: undefined })}
        />
      ) : (
        <MonthsTab company={company} can={can} />
      )}
      {search.sheet && can?.post ? (
        <Suspense fallback={null}>
          <JournalSheet
            company={company}
            journalId={search.sheet === 'edit' ? search.journal : undefined}
            onClose={() => onSearch({ sheet: undefined })}
            onSaved={(id) => onSearch({ sheet: undefined, journal: id, tab: undefined })}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
