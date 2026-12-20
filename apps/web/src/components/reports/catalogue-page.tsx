// Reports (design #35 RepCatalogue; spec: stage-1-reports.md, "User flow" 1): the reports this
// person can open, grouped Front office, Money and Control, each a tile with its icon and one line
// on what it's for. The catalogue is the same for every hotel; a report asks for one.

import { Link } from '@tanstack/react-router'
import {
  canOpenReport,
  REPORT_GROUP_LABELS,
  REPORT_KEYS,
  REPORTS,
  type ReportGroup,
  type ReportKey,
  reportFeature,
} from '@vento/shared'
import {
  ArrowRight,
  Ban,
  BedDouble,
  BookUser,
  CalendarCheck,
  ChartColumn,
  Coins,
  Landmark,
  type LucideIcon,
  Package,
  Percent,
  PiggyBank,
  PlaneLanding,
  PlaneTakeoff,
  Receipt,
  Rows3,
  Scale,
  ScrollText,
  Sunrise,
  Truck,
  Wallet,
} from 'lucide-react'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { PageHeader } from '@/components/ui/page-header'
import { useMe } from '@/lib/me'

export const REPORT_ICONS: Record<ReportKey, LucideIcon> = {
  arrivals: PlaneLanding,
  departures: PlaneTakeoff,
  in_house: BedDouble,
  register: BookUser,
  flash: Sunrise,
  revenue: Coins,
  tax: Receipt,
  deposits: PiggyBank,
  ageing: Scale,
  shifts: Wallet,
  no_shows: Ban,
  discounts: Percent,
  trial_balance: Rows3,
  profit_and_loss: ChartColumn,
  account_detail: ScrollText,
  payables: Truck,
  bank_reconciliation: Landmark,
  tax_return: Receipt,
  stock_variance: Package,
  leave_balance: CalendarCheck,
}

const GROUP_TONES: Record<ReportGroup, string> = {
  front_office: 'bg-bl-bg text-bl',
  money: 'bg-em-bg text-em',
  control: 'bg-am-bg text-am',
}

const GROUPS: readonly ReportGroup[] = ['front_office', 'money', 'control']

export function CataloguePage() {
  useScopedTitle('Reports')
  const me = useMe()
  if (me.isPending) return <CatalogueSkeleton />
  const open = REPORT_KEYS.filter((key) => me.has(reportFeature(key)) && canOpenReport(key, me.can))
  if (open.length === 0) {
    return <NoAccess what="reports" ask="Ask your GM which reports you need." />
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reports"
        description={`${open.length} standard reports, one layout: filters, figures, print or Excel.`}
      />
      {GROUPS.map((group) => {
        const keys = open.filter((key) => REPORTS[key].group === group)
        if (keys.length === 0) return null
        return (
          <section key={group} aria-labelledby={`reports-${group}`} className="flex flex-col gap-3">
            <h2 id={`reports-${group}`} className="text-sm font-semibold text-text-2">
              {REPORT_GROUP_LABELS[group]}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {keys.map((key) => {
                const Icon = REPORT_ICONS[key]
                return (
                  <li key={key}>
                    <Link
                      to="/reports/$report"
                      params={{ report: key }}
                      className="group flex h-full items-start gap-3 rounded-lg border border-border bg-surface p-4 shadow-card transition duration-150 hover:-translate-y-px hover:border-pri-line hover:shadow-[var(--shadow-lg)] focus-visible:outline-2 focus-visible:outline-pri"
                    >
                      <span
                        className={`grid size-9 flex-none place-items-center rounded-lg ${GROUP_TONES[group]}`}
                      >
                        <Icon className="size-[18px]" aria-hidden="true" strokeWidth={1.9} />
                      </span>
                      <span className="flex min-w-0 grow flex-col gap-0.5">
                        <span className="font-medium">{REPORTS[key].label}</span>
                        <span className="text-sm text-text-2">{REPORTS[key].about}</span>
                      </span>
                      <ArrowRight
                        className="mt-1 size-4 flex-none text-text-3 transition-colors group-hover:text-pri-ink"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function CatalogueSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading reports"
      className="flex flex-col gap-6"
    >
      <span className="h-10 w-48 animate-pulse rounded-sm bg-surface-2" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span key={i} className="h-20 animate-pulse rounded-lg bg-surface-2" />
        ))}
      </div>
    </div>
  )
}
