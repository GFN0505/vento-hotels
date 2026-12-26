// Finance › Bank (spec: stage-5-bank-reconciliation.md): the company bank accounts this person can
// reconcile (every hotel of the company within their access), each with its last signed month and the
// statement lines waiting. A hotel picked in the switch shows its company's accounts; All hotels, all.

import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { monthLabel } from '@vento/shared'
import { ChevronRight, Landmark } from 'lucide-react'
import { FinanceTabs } from '@/components/payables/finance-tabs'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PageLink } from '@/components/shell/page-link'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { signedLine } from './format'

export function BankAccountsPage() {
  useScopedTitle('Bank')
  const me = useMe()
  const { scope } = useProperty()
  const allowed = me.can('bank.reconcile')
  const list = useQuery({ ...orpc.bank.accounts.queryOptions({ input: {} }), enabled: allowed })
  if (me.isPending) return <RowsSkeleton rows={4} label="Loading bank accounts" />
  if (!allowed) {
    return (
      <NoAccess
        what="bank reconciliation"
        ask="Only finance, a group admin or the owner can reconcile bank accounts. Ask your finance team."
      />
    )
  }
  const entityId = scope?.kind === 'hotel' ? scope.hotel.entityId : undefined
  const items = (list.data?.items ?? []).filter((a) => !entityId || a.companyId === entityId)
  return (
    <div className="flex flex-col gap-5">
      <FinanceTabs />
      <PageHeader
        title="Bank"
        description="Each account's statement against the ledger, month by month."
      />
      {list.isPending ? (
        <RowsSkeleton rows={3} label="Loading bank accounts" />
      ) : !list.data ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">Couldn't load the bank accounts.</p>
          <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={Landmark} tone="brand">
          No bank account to reconcile here. Accounts are added in <PageLink page="payments" />, and
          you need access to every hotel of the company that owns them.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2" aria-label="Bank accounts">
          {items.map((account) => (
            <li key={account.id}>
              <Link
                to="/finance/bank/$accountId"
                params={{ accountId: account.id }}
                search={account.month ? { month: account.month } : {}}
                className="group flex h-full items-start gap-3 rounded-md border border-border bg-surface p-4 shadow-card hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <span className="grid size-10 flex-none place-items-center rounded-full bg-pri-soft text-pri-ink">
                  <Landmark className="size-5" aria-hidden="true" />
                </span>
                <span className="flex min-w-0 grow flex-col gap-1">
                  <span className="font-semibold break-words">{account.label}</span>
                  <span className="text-sm text-text-2">
                    {account.companyName} · {account.currency}
                    {account.ledgerAccount ? ` · ${account.ledgerAccount}` : ''}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    {account.lastSigned ? (
                      <StatusBadge tone="emerald">
                        {monthLabel(account.lastSigned.month)} signed
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="slate">Not signed</StatusBadge>
                    )}
                    {account.waiting ? (
                      <StatusBadge tone="amber">
                        {account.waiting} {account.waiting === 1 ? 'line' : 'lines'} to explain
                      </StatusBadge>
                    ) : null}
                  </span>
                  {account.lastSigned ? (
                    <span className="text-sm text-text-3">{signedLine(account.lastSigned)}</span>
                  ) : null}
                </span>
                <ChevronRight
                  className="mt-1 size-4 flex-none text-text-3 group-hover:text-pri-ink"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
