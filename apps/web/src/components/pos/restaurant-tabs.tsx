// Restaurant & bar's tabs (design #38 MenuSetup): Menu and Outlets and tables for whoever sets them
// up. Links, not ARIA tabs: each is its own page with its own address. Orders (brick 2) opens the
// full-screen table map;
// Printers in the design wait for brick 3 (kitchen display and tickets).
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'

const TABS = [
  // The table map is full screen, so this one leaves the tabs (Stage 3 brick 2).
  { to: '/pos' as const, label: 'Orders' },
  { to: '/restaurant/menu' as const, label: 'Menu' },
  { to: '/restaurant/outlets' as const, label: 'Outlets and tables' },
]

export function RestaurantTabs() {
  const me = useMe()
  if (!me.can('pos.setup')) return null
  return (
    <nav aria-label="Restaurant & bar" className="-mt-1 mb-5 border-b border-border">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((tab) => (
          <li key={tab.to} className="flex-none">
            <Link
              to={tab.to}
              activeOptions={{ exact: true, includeSearch: false }}
              className={cn(
                'flex h-11 items-center border-b-2 border-transparent px-3 font-medium whitespace-nowrap text-text-2 outline-offset-[-2px] hover:text-text lg:h-10',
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
