// Finance's tabs (Stage 5 brick 6): Ledger for whoever reads the books, Bills, Suppliers and Petty
// cash for the people who enter, approve or pay what the hotels owe; Bank (brick 7) for whoever
// reconciles the bank accounts. Links, not ARIA tabs: each is
// its own page with its own address, like Cash's tabs.
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'

export function useFinanceTabs() {
  const me = useMe()
  const bills = me.can('bill.enter') || me.can('bill.approve') || me.can('bill.pay')
  return [
    ...(me.can('ledger.view') ? [{ to: '/finance' as const, label: 'Ledger' }] : []),
    ...(bills ? [{ to: '/finance/bills' as const, label: 'Bills' }] : []),
    ...(me.can('supplier.manage') || me.can('bill.enter') || me.can('bill.pay')
      ? [{ to: '/finance/suppliers' as const, label: 'Suppliers' }]
      : []),
    ...(me.can('petty_cash.spend') || me.can('bill.pay')
      ? [{ to: '/finance/petty-cash' as const, label: 'Petty cash' }]
      : []),
    ...(me.can('bank.reconcile') ? [{ to: '/finance/bank' as const, label: 'Bank' }] : []),
  ]
}

export function FinanceTabs() {
  const tabs = useFinanceTabs()
  if (tabs.length < 2) return null
  return (
    <nav aria-label="Finance" className="-mt-1 border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <li key={tab.to} className="flex-none">
            <Link
              to={tab.to}
              activeOptions={{ exact: tab.to === '/finance', includeSearch: false }}
              className={cn(
                'flex h-11 items-center border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-text-2 hover:text-text lg:h-10',
                'data-[status=active]:border-pri data-[status=active]:text-text',
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
