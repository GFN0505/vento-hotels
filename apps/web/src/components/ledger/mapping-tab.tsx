// Ledger › Mapping (spec: "User flow" 3, "Mapping"): what the company's hotels record and the
// account each posts to, grouped by kind. Finance changes one with its select (only accounts of the
// right type are offered); an item without an account reads "Not mapped · posts to Suspense".
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ACCOUNT_TYPE_LABELS,
  type LedgerCompany,
  MAPPING_ACCOUNT_TYPE,
  MAPPING_KIND_LABELS,
  MAPPING_KINDS,
  type MappingRow,
} from '@vento/shared'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Card } from '@/components/ui/card'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

const NOT_MAPPED = 'Not mapped · posts to Suspense'

type Props = {
  company: LedgerCompany
  canSetup: boolean
  // The Suspense banner's Map: only the items with no active account.
  unmappedOnly: boolean
  onShowAll: () => void
}

const isUnmapped = (row: MappingRow) => !row.account || row.account.archived

export function MappingTab({ company, canSetup, unmappedOnly, onShowAll }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const list = useQuery(orpc.ledger.mappings.queryOptions({ input: { entityId: company.id } }))
  const accounts = useQuery(
    orpc.ledger.accounts.queryOptions({ input: { entityId: company.id, pageSize: 100 } }),
  )
  const set = useMutation({
    mutationFn: (input: { row: MappingRow; accountId: string }) =>
      api.ledger.setMapping({
        entityId: company.id,
        kind: input.row.kind,
        key: input.row.key,
        accountId: input.accountId,
      }),
    onSuccess: (row) => {
      toast.success(`${row.label} posts to ${row.account?.number} ${row.account?.name}`)
      void client.invalidateQueries({ queryKey: orpc.ledger.key() })
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (list.isPending) return <RowsSkeleton rows={8} label="Loading the mapping" />
  if (!list.data) {
    return (
      <Card className="flex flex-col gap-2 p-4">
        <p className="font-medium">Couldn't load the mapping.</p>
        <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
      </Card>
    )
  }
  const items = unmappedOnly ? list.data.items.filter(isUnmapped) : list.data.items
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-sm text-text-2">
          {list.data.unmapped === 0
            ? 'Every item posts to an account.'
            : `${list.data.unmapped} ${list.data.unmapped === 1 ? 'item is' : 'items are'} not mapped and would post to Suspense.`}
        </p>
        {unmappedOnly ? (
          <button
            type="button"
            onClick={onShowAll}
            className="inline-flex min-h-11 items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
          >
            Show every item
          </button>
        ) : null}
      </div>
      {MAPPING_KINDS.map((kind) => {
        const rows = items.filter((r) => r.kind === kind)
        if (rows.length === 0) return null
        const needs = MAPPING_ACCOUNT_TYPE[kind]
        const options = (accounts.data?.items ?? []).filter((a) => a.type === needs)
        return (
          <Card key={kind} className="overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-4 py-2.5">
              <h2 className="font-semibold">{MAPPING_KIND_LABELS[kind]}</h2>
              <span className="text-sm text-text-2">
                To {ACCOUNT_TYPE_LABELS[needs].toLowerCase()} accounts
              </span>
            </div>
            <ScrollRegion label={MAPPING_KIND_LABELS[kind]} className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-0 text-left">
                <thead className="sr-only">
                  <tr>
                    <th scope="col" className={TH}>
                      Item
                    </th>
                    <th scope="col" className={TH}>
                      Account
                    </th>
                  </tr>
                </thead>
                <tbody className="[&>tr>td]:border-b [&>tr>td]:border-border [&>tr:last-child>td]:border-0">
                  {rows.map((row) => {
                    const label = [row.label, row.hotelName].filter(Boolean).join(' · ')
                    const value = row.account && !row.account.archived ? row.account.id : ''
                    return (
                      <tr key={`${row.kind}:${row.key}`}>
                        <td className={cn(TD, 'pl-4 max-md:px-4 max-md:pt-3 max-md:pb-1')}>
                          {label}
                        </td>
                        <td className={cn(TD, 'pr-4 max-md:px-4 max-md:pb-3 md:w-[22rem]')}>
                          {canSetup ? (
                            <select
                              aria-label={`Account for ${label}`}
                              value={value}
                              disabled={!online || set.isPending}
                              onChange={(event) =>
                                event.target.value &&
                                set.mutate({ row, accountId: event.target.value })
                              }
                              className="h-11 w-full rounded-sm border border-input bg-surface px-2 text-[16px] text-text focus:border-ring focus-visible:outline-none focus:ring-3 focus:ring-pri-line lg:h-9 lg:text-[15px]"
                            >
                              {value ? null : <option value="">{NOT_MAPPED}</option>}
                              {options.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.number} {a.name}
                                </option>
                              ))}
                            </select>
                          ) : row.account ? (
                            <span className="num">
                              {row.account.number} {row.account.name}
                            </span>
                          ) : (
                            <StatusBadge tone="amber">{NOT_MAPPED}</StatusBadge>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </ScrollRegion>
          </Card>
        )
      })}
    </div>
  )
}
