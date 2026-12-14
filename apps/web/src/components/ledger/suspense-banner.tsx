// The Suspense banner (spec: stage-5-ledger-posts.md, "Suspense banner"): above the tabs while the
// company's Suspense account holds money. Map opens Mapping filtered to the items with no account;
// what already sits in Suspense is moved with a manual journal. The second line says, plainly, that
// the money isn't lost.
import { type LedgerCompany, suspenseWords } from '@vento/shared'
import { CircleAlert } from 'lucide-react'
import type { OnLedgerSearch } from './search'

export function SuspenseBanner({
  company,
  onSearch,
}: {
  company: LedgerCompany
  onSearch: OnLedgerSearch
}) {
  const { balance, items, chargeCodesOnly } = company.suspense
  if (Number(balance) === 0) return null
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-am-bg px-4 py-3 text-am"
    >
      <CircleAlert className="size-4 flex-none" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="num font-medium">{suspenseWords(balance, items, chargeCodesOnly)}</p>
        <p className="text-sm">
          Money Vento couldn't put under a heading yet. It's waiting for a home, not lost.
        </p>
      </div>
      {items > 0 ? (
        <button
          type="button"
          onClick={() =>
            onSearch({ tab: 'mapping', unmapped: true, journal: undefined }, { push: true })
          }
          className="inline-flex h-11 items-center rounded-sm border border-am/40 bg-surface px-4 font-medium text-text hover:bg-surface-2 lg:h-8"
        >
          Map
        </button>
      ) : null}
    </div>
  )
}
