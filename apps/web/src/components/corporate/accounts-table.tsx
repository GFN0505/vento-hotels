// The account list (design #10's account rail and #15's ageing columns; spec "Corporate accounts
// list"): Account (name, CL-0001, Over limit / Archived), Credit (the meter), Balance, 0–30, 31–60,
// 61–90, 90+ (rose above 60 days), Pays for. Readers without city ledger figures see the credit
// status and Pays for only. The whole row opens the account; below md each row is a card.
import { Link } from '@tanstack/react-router'
import { type AccountRow, dec, PAYS_FOR_LABELS } from '@vento/shared'
import { ChevronRight } from 'lucide-react'
import { TD, TH } from '@/components/settings/table-styles'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { CreditMeter } from './credit-meter'
import { balanceWords, naira, paysForSentence } from './format'

type Props = {
  rows: readonly AccountRow[]
  figures: boolean
  // All hotels: name the companies each account owes.
  showCompanies: boolean
  dimmed: boolean
  hotelId: string | undefined
}

const BUCKETS = [
  ['d0_30', '0–30'],
  ['d31_60', '31–60'],
  ['d61_90', '61–90'],
  ['d90', '90+'],
] as const

export function AccountsTable({ rows, figures, showCompanies, dimmed, hotelId }: Props) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-5')}>
            Account
          </th>
          <th scope="col" className={cn(TH, 'w-48')}>
            Credit
          </th>
          {figures ? (
            <>
              <th scope="col" className={cn(TH, 'text-right')}>
                Balance
              </th>
              {BUCKETS.map(([key, label]) => (
                <th key={key} scope="col" className={cn(TH, 'text-right max-lg:hidden')}>
                  {label}
                </th>
              ))}
            </>
          ) : null}
          <th scope="col" className={cn(TH, 'pr-5')}>
            Pays for
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => (
          <Row
            key={row.id}
            row={row}
            figures={figures}
            showCompanies={showCompanies}
            hotelId={hotelId}
          />
        ))}
      </tbody>
    </table>
  )
}

function Row({
  row,
  figures,
  showCompanies,
  hotelId,
}: {
  row: AccountRow
  figures: boolean
  showCompanies: boolean
  hotelId: string | undefined
}) {
  const f = row.figures
  return (
    <tr
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('a')) return
        event.currentTarget.querySelector('a')?.click()
      }}
      className="group/row cursor-pointer hover:bg-surface-2/60 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-2 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0"
    >
      <td className={cn(TD, 'pl-5 max-md:basis-full')}>
        <span className="flex min-w-0 flex-col">
          <Link
            to="/corporate/$accountId"
            params={{ accountId: row.id }}
            search={hotelId ? { hotel: hotelId } : {}}
            className="flex min-h-11 min-w-0 items-center gap-2 font-medium group-hover/row:text-pri-ink md:min-h-0"
          >
            <span className="truncate" title={row.name}>
              {row.name}
            </span>
            {row.credit.status === 'over' ? (
              <StatusBadge tone="rose">Over limit</StatusBadge>
            ) : null}
            {row.archived ? <StatusBadge tone="slate">Archived</StatusBadge> : null}
            <ChevronRight
              className="ml-auto size-4 flex-none text-text-3 md:hidden"
              aria-hidden="true"
            />
          </Link>
          <span className="num text-sm text-text-3">
            {row.number}
            {row.tin ? ` · TIN ${row.tin}` : ''}
          </span>
        </span>
      </td>
      <td className={cn(TD, 'max-md:grow')}>
        <CreditMeter credit={row.credit} name={row.name} />
      </td>
      {figures && f ? (
        <>
          <td className={cn(TD, 'num text-right whitespace-nowrap max-md:font-semibold')}>
            <span className="block">{balanceWords(f.balance)}</span>
            {dec(f.ageing.credit).greaterThan(0) ? (
              <span className="block text-sm font-normal text-text-3">
                Unallocated {naira(f.ageing.credit)}
              </span>
            ) : null}
            {showCompanies && f.companies.length ? (
              <span className="block truncate text-sm font-normal text-text-3 md:max-w-52">
                {f.companies.join(' · ')}
              </span>
            ) : null}
          </td>
          {BUCKETS.map(([key], index) => {
            const amount = f.ageing[key]
            const late = index >= 2 && dec(amount).greaterThan(0)
            return (
              <td
                key={key}
                className={cn(
                  TD,
                  'num text-right whitespace-nowrap max-lg:hidden',
                  late ? 'text-ro' : dec(amount).isZero() ? 'text-text-3' : undefined,
                )}
              >
                {naira(amount)}
              </td>
            )
          })}
        </>
      ) : figures ? (
        <td className={cn(TD, 'text-text-3')} colSpan={5}>
          —
        </td>
      ) : null}
      <td className={cn(TD, 'pr-5 whitespace-nowrap text-text-2 max-md:text-sm')}>
        <span className="md:hidden">{paysForSentence(row.paysFor)}</span>
        <span className="max-md:hidden">{PAYS_FOR_LABELS[row.paysFor]}</span>
      </td>
    </tr>
  )
}
