// Ledger › Journals (design #15): the company's journals, waiting and drafts first, then posted,
// newest first, with All sources / Night audit / Manual / Opening balances / Reversal / Supplier bill / Bill payment / Petty cash; the open journal's lines beside the
// list (below it on a phone), with what can be done to it.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { JournalRow, JournalSource, LedgerCompany, LedgerOverview } from '@vento/shared'
import { JOURNAL_SOURCE_LABELS } from '@vento/shared'
import { NotebookPen } from 'lucide-react'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Pagination } from '@/components/ui/pagination'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { naira, STATUS_TONES, shortDate, statusLabel } from './format'
import { JournalDetailCard } from './journal-detail'
import type { LedgerSearch, OnLedgerSearch } from './search'

const PAGE_SIZE = 50
const SOURCES: readonly (JournalSource | undefined)[] = [
  undefined,
  'night_audit',
  'manual',
  'opening',
  'reversal',
  'bill',
  'bill_payment',
  'petty_cash',
  'tax_remittance',
  'stock_count',
  'goods_receipt',
  'stock_issue',
  'stock_transfer',
  'opening_invoice',
  'payroll',
  'payroll_payment',
]

type Props = {
  company: LedgerCompany
  can: LedgerOverview['can'] | undefined
  search: LedgerSearch
  onSearch: OnLedgerSearch
}

export function JournalsTab({ company, can, search, onSearch }: Props) {
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.ledger.journals.queryOptions({
      input: { entityId: company.id, source: search.source, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: keepPreviousData,
  })
  const data = list.data
  const openId = search.journal ?? data?.items[0]?.id
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="font-semibold">Journals</h2>
            <fieldset className="flex flex-wrap gap-1">
              <legend className="sr-only">Source</legend>
              {SOURCES.map((source) => {
                const on = search.source === source
                return (
                  <button
                    key={source ?? 'all'}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onSearch({ source, page: undefined, journal: undefined })}
                    className={cn(
                      'flex h-11 items-center rounded-full border px-3 text-sm font-medium lg:h-7',
                      on
                        ? 'border-pri-line bg-pri-soft text-pri-ink'
                        : 'border-border text-text-2 hover:bg-surface-2',
                    )}
                  >
                    {source ? JOURNAL_SOURCE_LABELS[source] : 'All sources'}
                  </button>
                )
              })}
            </fieldset>
          </div>
          {list.isPending ? (
            <RowsSkeleton rows={5} label="Loading journals" />
          ) : !data ? (
            <div className="flex flex-col gap-2 p-4">
              <p className="font-medium">Couldn't load journals.</p>
              <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
            </div>
          ) : data.items.length === 0 ? (
            <EmptyState icon={NotebookPen} className="m-4 border-dashed shadow-none">
              {search.source
                ? `No ${JOURNAL_SOURCE_LABELS[search.source].toLowerCase()} journals.`
                : "No journals yet. Each hotel's day appears here after its next night audit."}
            </EmptyState>
          ) : (
            <ScrollRegion label="Journals" className="md:overflow-x-auto">
              <JournalTable
                rows={data.items}
                openId={openId}
                dimmed={list.isPlaceholderData}
                onOpen={(id) => onSearch({ journal: id })}
              />
            </ScrollRegion>
          )}
        </Card>
        {data ? (
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={data.total}
            onPage={(next) => onSearch({ page: next }, { push: true })}
          />
        ) : null}
      </div>
      {openId ? (
        <JournalDetailCard
          key={openId}
          journalId={openId}
          company={company}
          canPost={can?.post ?? false}
          onEdit={() => onSearch({ sheet: 'edit', journal: openId }, { push: true })}
          onOpen={(id) => onSearch({ journal: id })}
        />
      ) : null}
    </div>
  )
}

function JournalTable({
  rows,
  openId,
  dimmed,
  onOpen,
}: {
  rows: readonly JournalRow[]
  openId: string | undefined
  dimmed: boolean
  onOpen: (id: string) => void
}) {
  return (
    <table
      className={cn(
        'w-full border-separate border-spacing-0 text-left transition-opacity max-md:block',
        dimmed && 'opacity-60',
      )}
    >
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={cn(TH, 'pl-4')}>
            Journal
          </th>
          <th scope="col" className={TH}>
            Date
          </th>
          <th scope="col" className={TH}>
            Description
          </th>
          <th scope="col" className={cn(TH, 'text-right')}>
            Amount
          </th>
          <th scope="col" className={cn(TH, 'pr-4')}>
            Status
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block max-md:divide-y max-md:divide-border">
        {rows.map((row) => {
          const open = row.id === openId
          return (
            <tr
              key={row.id}
              onClick={() => onOpen(row.id)}
              className={cn(
                'cursor-pointer hover:bg-surface-2/60 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 md:[&>td]:border-b md:[&>td]:border-border md:last:[&>td]:border-0',
                open && 'bg-pri-soft/50',
              )}
            >
              <td className={cn(TD, 'pl-4 max-md:basis-full')}>
                <button
                  type="button"
                  aria-current={open ? 'true' : undefined}
                  onClick={(event) => {
                    event.stopPropagation()
                    onOpen(row.id)
                  }}
                  className="num flex min-h-11 items-center text-left font-medium hover:text-pri-ink md:min-h-0"
                >
                  {row.number ?? JOURNAL_SOURCE_LABELS[row.source]}
                </button>
              </td>
              <td className={cn(TD, 'num text-sm whitespace-nowrap text-text-2')}>
                {shortDate(row.date)}
              </td>
              <td className={cn(TD, 'text-sm max-md:basis-full')}>
                <span className="line-clamp-2">{row.memo}</span>
              </td>
              <td className={cn(TD, 'num text-right text-sm whitespace-nowrap')}>
                {naira(row.amount)}
              </td>
              <td className={cn(TD, 'pr-4')}>
                <StatusBadge tone={STATUS_TONES[row.status]}>{statusLabel(row.status)}</StatusBadge>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
