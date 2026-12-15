// The overview's Cash and Owed bands (spec: stage-5-finance-home): Cash in the bank and Petty cash,
// Owed to us and We owe, each a tile that opens the page behind it. A section the person can't read
// isn't shown; while loading, the permissions decide which skeletons stand in.
import type { FinanceOverview } from '@vento/shared'
import { dec } from '@vento/shared'
import { HandCoins, Landmark, ReceiptText, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import { StatTile } from '@/components/ui/stat-tile'
import {
  bankLine,
  bankLink,
  fullNaira,
  matchedLine,
  owedLine,
  oweLine,
  pettyLine,
  wholeNaira,
} from './model'

export type Shown = { bank: boolean; petty: boolean; owed: boolean; owe: boolean }

function Amount({ amount }: { amount: string }) {
  return (
    <>
      <span aria-hidden="true">{wholeNaira(amount)}</span>
      <span className="sr-only">{fullNaira(amount)}</span>
    </>
  )
}

function Band({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2.5">
      <h2 className="text-xs font-semibold tracking-[0.06em] text-text-3 uppercase">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  )
}

type Props = { data: FinanceOverview | undefined; shown: Shown; allHotels: boolean }

// Cash in the bank opens Finance › Bank (balances and reconciliation) for those who reconcile, else
// the trial balance; under it, how far the statements are matched.
export function CashBand({
  data,
  shown,
  allHotels,
  canReconcile,
}: Props & { canReconcile: boolean }) {
  if (!shown.bank && !shown.petty) return null
  const bank = data?.cash?.bank
  const petty = data?.cash?.pettyCash
  const bankShown = bank?.companies.some((c) => c.balance !== null) ?? false
  const report = data ? bankLink(data) : null
  const link = canReconcile
    ? { to: '/finance/bank' }
    : report
      ? { to: `/reports/${report.report}`, search: report.search, via: '/finance' as const }
      : null
  const matched = bank ? matchedLine(bank) : null
  return (
    <Band title="Cash">
      {shown.bank ? (
        <StatTile
          icon={Landmark}
          tone="blue"
          label="Cash in the bank"
          value={
            !bank ? undefined : bankShown ? (
              <Amount amount={bank.total} />
            ) : (
              <span className="text-lg font-medium text-text-2">Not available</span>
            )
          }
          context={bank ? bankLine(bank) : undefined}
          {...(link && bankShown ? link : {})}
        >
          {matched && bankShown ? (
            <span className="text-[13px] text-text-2 sm:text-sm">{matched}</span>
          ) : null}
        </StatTile>
      ) : null}
      {shown.petty ? (
        <StatTile
          icon={Wallet}
          tone="violet"
          label="Petty cash"
          value={petty ? <Amount amount={petty.balance} /> : undefined}
          context={petty ? pettyLine(petty, allHotels) : undefined}
          to="/finance/petty-cash"
        />
      ) : null}
    </Band>
  )
}

export function OwedBand({ data, shown }: Omit<Props, 'allHotels'>) {
  if (!shown.owed && !shown.owe) return null
  const owed = data?.owedToUs
  const owe = data?.weOwe
  const overdue = owe ? !dec(owe.overdue).isZero() : false
  return (
    <Band title="Owed">
      {shown.owed ? (
        <StatTile
          icon={HandCoins}
          tone={owed && !dec(owed.overdue).isZero() ? 'amber' : 'emerald'}
          label="Owed to us"
          value={owed ? <Amount amount={owed.total} /> : undefined}
          context={owed ? owedLine(owed) : undefined}
          to="/corporate"
          search={{ segment: 'owes' }}
          via="/finance"
        />
      ) : null}
      {shown.owe ? (
        <StatTile
          icon={ReceiptText}
          tone={overdue ? 'amber' : 'slate'}
          label="We owe"
          value={owe ? <Amount amount={owe.total} /> : undefined}
          context={owe ? oweLine(owe) : undefined}
          to="/finance/bills"
          search={overdue ? { overdue: 'true' } : { view: 'to_pay' }}
        />
      ) : null}
    </Band>
  )
}
