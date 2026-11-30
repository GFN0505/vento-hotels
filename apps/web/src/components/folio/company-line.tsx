// The company folio's credit line (spec: "Credit line on the company folio header"): "Acme Energy
// Ltd · CL-0001 · Credit used ₦4,420,000.00 of ₦15,000,000.00" with the meter (brand; amber "Near
// the limit" at 80%; rose "Over limit"). Accounts without credit: "Rates only. The balance is paid
// at check-out." Offline it says how old the figure is.
import { Link } from '@tanstack/react-router'
import {
  CREDIT_STATUS_LABELS,
  creditUsedPercent,
  type FolioCompany,
  formatMoney,
} from '@vento/shared'
import { CREDIT_TONES, METER_FILL } from '@/components/corporate/format'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export function CompanyLine({
  company,
  asOf,
}: {
  company: FolioCompany
  asOf: string | undefined
}) {
  const name = (
    <Link
      to="/corporate/$accountId"
      params={{ accountId: company.accountId }}
      className="font-medium text-text hover:text-pri-ink hover:underline"
    >
      {company.name}
    </Link>
  )
  if (company.status === 'rates_only') {
    return (
      <p className="num flex flex-wrap items-center gap-x-1.5 text-sm text-text-2">
        {name} · {company.number} · Rates only. The balance is paid at check-out.
      </p>
    )
  }
  const percent = creditUsedPercent(company.used, company.limit)
  return (
    <div className="flex flex-col gap-1.5 rounded-sm bg-surface-2 px-3 py-2 ring-1 ring-border">
      <p className="num flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-text-2">
        {name} · {company.number} · Credit used {naira(company.used)} of {naira(company.limit)}
        {company.status === 'within' ? null : (
          <StatusBadge tone={CREDIT_TONES[company.status]}>
            {CREDIT_STATUS_LABELS[company.status]}
          </StatusBadge>
        )}
        {company.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
        {asOf ? <span className="text-text-3">· as of {asOf}</span> : null}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: a styled bar; <meter> can't be styled the same in every browser. */}
      <span
        role="meter"
        aria-label={`Credit used by ${company.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% · ${CREDIT_STATUS_LABELS[company.status]}`}
        className="block h-1.5 max-w-md overflow-hidden rounded-full bg-surface-3"
      >
        <span
          className={cn('block h-full rounded-full', METER_FILL[company.status])}
          style={{ width: `${percent}%` }}
        />
      </span>
    </div>
  )
}
