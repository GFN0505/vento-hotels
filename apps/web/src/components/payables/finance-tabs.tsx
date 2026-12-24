// Finance's tabs (Stage 5 brick 6; spec: stage-5-finance-home, "Tabs"): Overview for the owner,
// the GM and finance; Bills, Suppliers and Petty cash for the people who enter, approve or pay what
// the hotels owe; and Accounting, a menu of the books (Journals, Chart of accounts, Account mapping,
// Months, Trial balance, Profit and loss), each item only with its permission; Bank (brick 7) for whoever reconciles the bank accounts; Tax (brick 8) for
// whoever files tax returns or reads the ledger. Links, not ARIA
// tabs: each is its own page with its own address, like Cash's tabs.
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { AccountingMenu } from './accounting-menu'

export type AccountingItem = {
  label: string
  to: '/finance/accounting' | '/reports/$report'
  params?: { report: 'trial_balance' | 'profit_and_loss' }
  search?: { tab: 'accounts' | 'mapping' | 'months' }
  group: 'ledger' | 'reports'
}

export function useAccountingItems(): AccountingItem[] {
  const me = useMe()
  const ledger = me.can('ledger.view')
  const book = (label: string, tab?: 'accounts' | 'mapping' | 'months'): AccountingItem => ({
    label,
    to: '/finance/accounting',
    ...(tab ? { search: { tab } } : {}),
    group: 'ledger',
  })
  return [
    ...(ledger
      ? [
          book('Journals'),
          book('Chart of accounts', 'accounts'),
          book('Account mapping', 'mapping'),
          book('Months', 'months'),
        ]
      : []),
    ...(ledger
      ? [
          {
            label: 'Trial balance',
            to: '/reports/$report' as const,
            params: { report: 'trial_balance' as const },
            group: 'reports' as const,
          },
        ]
      : []),
    ...(me.can('pnl.view')
      ? [
          {
            label: 'Profit and loss',
            to: '/reports/$report' as const,
            params: { report: 'profit_and_loss' as const },
            group: 'reports' as const,
          },
        ]
      : []),
  ]
}

// The plain tabs, in order; the landing for someone without the overview is the first of them.
export function useFinanceTabs() {
  const me = useMe()
  const bills = me.can('bill.enter') || me.can('bill.approve') || me.can('bill.pay')
  return [
    // FINANCE_OVERVIEW_READERS, written out so the first page doesn't load @vento/shared's values.
    ...(me.can('ledger.view') || me.can('pnl.view')
      ? [{ to: '/finance' as const, label: 'Overview' }]
      : []),
    ...(bills ? [{ to: '/finance/bills' as const, label: 'Bills' }] : []),
    ...(me.can('supplier.manage') || me.can('bill.enter') || me.can('bill.pay')
      ? [{ to: '/finance/suppliers' as const, label: 'Suppliers' }]
      : []),
    ...(me.can('petty_cash.spend') || me.can('bill.pay')
      ? [{ to: '/finance/petty-cash' as const, label: 'Petty cash' }]
      : []),
    ...(me.can('bank.reconcile') ? [{ to: '/finance/bank' as const, label: 'Bank' }] : []),
    ...(me.can('tax.remit') || me.can('ledger.view')
      ? [{ to: '/finance/tax' as const, label: 'Tax' }]
      : []),
  ]
}

const TAB = cn(
  'flex h-11 items-center border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-text-2 outline-offset-[-2px] hover:text-text lg:h-10',
  'data-[status=active]:border-pri data-[status=active]:text-text',
)

export function FinanceTabs() {
  const tabs = useFinanceTabs()
  const accounting = useAccountingItems()
  if (tabs.length + (accounting.length > 0 ? 1 : 0) < 2) return null
  return (
    <nav aria-label="Finance" className="-mt-1 border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.to} className="flex-none">
            <Link
              to={tab.to}
              activeOptions={{ exact: tab.to === '/finance', includeSearch: false }}
              className={TAB}
            >
              {tab.label}
            </Link>
          </li>
        ))}
        {accounting.length > 0 ? (
          <li className="flex-none">
            <AccountingMenu items={accounting} />
          </li>
        ) : null}
      </ul>
    </nav>
  )
}
