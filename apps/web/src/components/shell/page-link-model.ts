// The pages notes link to, and who can make the change there (components/shell/page-link.tsx).
// Permissions are written out so Home doesn't load @vento/shared's values.
import type { Feature, Permission } from '@vento/shared'

export type Page = {
  to: string
  search?: Record<string, string>
  // The page's name as notes write it.
  label: string
  needs: readonly Permission[]
  feature?: Feature
}

export const PAGES = {
  hotels: {
    to: '/settings/hotels',
    label: 'Settings › Hotels',
    needs: ['setup.manage', 'property.operating_times'],
  },
  companies: {
    to: '/settings/companies',
    label: 'Settings › Companies',
    needs: ['setup.manage', 'city_ledger.remind'],
  },
  members: {
    to: '/settings/members',
    label: 'Settings › Members and roles',
    needs: ['setup.manage'],
  },
  taxes: {
    to: '/settings/taxes',
    label: 'Settings › Taxes and charges',
    needs: ['finance.setup'],
    feature: 'front_desk',
  },
  payments: {
    to: '/settings/payments',
    label: 'Settings › Payments',
    needs: ['finance.setup'],
    feature: 'front_desk',
  },
  payroll: {
    to: '/settings/payroll',
    label: 'Settings › Payroll',
    needs: ['payroll.setup'],
    feature: 'hr_payroll',
  },
  rooms: {
    to: '/rates/rooms',
    label: 'Rates & channels › Rooms',
    needs: ['rooms.setup'],
    feature: 'front_desk',
  },
  plans: {
    to: '/rates/plans',
    label: 'Rates & channels › Rate plans',
    needs: ['rates.edit'],
    feature: 'front_desk',
  },
  agents: {
    to: '/guests/agents',
    label: 'Guests & sales › Travel agents',
    needs: ['corporate.manage'],
    feature: 'guests_sales',
  },
  outlets: {
    to: '/restaurant/outlets',
    label: 'Restaurant & bar › Outlets and tables',
    needs: ['pos.setup'],
    feature: 'restaurant_pos',
  },
  matching: {
    to: '/cash/matching',
    label: 'Cash › Matching',
    needs: ['payment.match'],
    feature: 'front_desk',
  },
  deposits: {
    to: '/cash/deposits',
    label: 'Cash › Deposits held',
    needs: ['payment.take', 'leakage.view', 'reservation.manage'],
    feature: 'front_desk',
  },
  transfers: {
    to: '/transfers',
    label: 'Transfers to confirm',
    needs: ['payment.take', 'leakage.view', 'reservation.manage'],
    feature: 'front_desk',
  },
  mapping: {
    to: '/finance/accounting',
    search: { tab: 'mapping' },
    label: 'Accounting › Account mapping',
    needs: ['ledger.view'],
    feature: 'finance',
  },
} as const satisfies Record<string, Page>

export type PageKey = keyof typeof PAGES

type Access = { can: (permission: Permission) => boolean; has: (feature: Feature) => boolean }

export function canOpenPage(key: PageKey, me: Access): boolean {
  const page: Page = PAGES[key]
  return page.needs.some((p) => me.can(p)) && (!page.feature || me.has(page.feature))
}

// The note before and after the page's name, or undefined when it doesn't name the page.
export function splitNote(text: string, label: string): [string, string] | undefined {
  const at = text.indexOf(label)
  return at < 0 ? undefined : [text.slice(0, at), text.slice(at + label.length)]
}
