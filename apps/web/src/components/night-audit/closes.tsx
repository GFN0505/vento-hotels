// Last night's card and Earlier closes (spec: "Done state and later visits"): every day closed at
// the hotel, newest first, 30 a page, each with Print. Printing needs a connection (it records the
// print).
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { clockAt, formatRateDate, type NightAuditState } from '@vento/shared'
import { AlertTriangle, MoonStar, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Pagination } from '@/components/ui/pagination'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { NEEDS_CONNECTION, naira } from './model'
import { closedAtLabel } from './run-model'
import { printSummary } from './summary-print'

const PAGE_SIZE = 30

export function usePrintSummary() {
  return useMutation({
    mutationFn: (id: string) => api.nightAudit.closes.print({ id }),
    onSuccess: printSummary,
    onError: (error) => toast.error(problemMessage(error)),
  })
}

export function PrintButton({
  id,
  online,
  label = 'Print summary',
  variant = 'default',
  ariaLabel,
}: {
  id: string
  online: boolean
  label?: string
  variant?: 'default' | 'primary' | 'ghost'
  ariaLabel?: string
}) {
  const print = usePrintSummary()
  return (
    <Button
      variant={variant}
      className="max-lg:h-11"
      disabled={!online}
      title={online ? undefined : NEEDS_CONNECTION}
      aria-label={ariaLabel}
      loading={print.isPending}
      onClick={() => print.mutate(id)}
    >
      <Printer className="size-4" aria-hidden="true" />
      {label}
    </Button>
  )
}

export function LastNight({ state, online }: { state: NightAuditState; online: boolean }) {
  const last = state.lastClose
  if (!last) return null
  const tz = state.hotel.timeZone
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4">
      <span className="grid size-9 flex-none place-items-center rounded-full bg-em-bg text-em">
        <MoonStar className="size-4" aria-hidden="true" />
      </span>
      <p className="num min-w-0 grow">
        <span className="font-semibold">Last night · {formatRateDate(last.businessDate)}</span>
        <span className="text-text-2">
          {' '}
          · closed {clockAt(last.closedAt, tz)} by {last.closedByName}
        </span>
      </p>
      <PrintButton id={last.id} online={online} />
    </Card>
  )
}

export function EarlierCloses({
  state,
  page,
  online,
  onPage,
}: {
  state: NightAuditState
  page: number
  online: boolean
  onPage: (page: number) => void
}) {
  const hotel = state.hotel
  const list = useQuery({
    ...orpc.nightAudit.closes.list.queryOptions({
      input: { propertyId: hotel.id, page, pageSize: PAGE_SIZE },
    }),
    placeholderData: keepPreviousData,
  })
  return (
    <section aria-labelledby="earlier-closes" className="flex flex-col gap-3">
      <h2 id="earlier-closes" className="text-md font-semibold">
        Earlier closes
      </h2>
      {list.isPending ? (
        <div
          className="h-32 animate-pulse rounded-md bg-surface-2"
          role="status"
          aria-label="Loading earlier closes"
        />
      ) : !list.data ? (
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <AlertTriangle className="size-5 text-ro" aria-hidden="true" />
          <span className="grow text-text-2">Earlier closes didn't load.</span>
          <Button className="max-lg:h-11" onClick={() => list.refetch()} loading={list.isFetching}>
            Try again
          </Button>
        </Card>
      ) : list.data.items.length === 0 ? (
        <Card className="p-4 text-text-2">
          No days closed at {hotel.name} yet. The first night audit makes the hotel live.
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden">
            <table className="w-full text-left">
              <thead className="text-sm text-text-2">
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Business date
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium max-md:hidden">
                    Closed
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium max-md:hidden">
                    By
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    Occupancy
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium max-sm:hidden">
                    Revenue
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    <span className="sr-only">Print</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {list.data.items.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="num px-4 py-2 font-medium whitespace-nowrap">
                      {formatRateDate(row.businessDate)}
                    </th>
                    <td className="num px-4 py-2 whitespace-nowrap max-md:hidden">
                      {closedAtLabel(row.closedAt, hotel.timeZone)}
                    </td>
                    <td
                      className="max-w-48 truncate px-4 py-2 max-md:hidden"
                      title={row.closedByName}
                    >
                      {row.closedByName}
                    </td>
                    <td className="num px-4 py-2 text-right">{row.occupancyPercent}%</td>
                    <td className="num px-4 py-2 text-right whitespace-nowrap max-sm:hidden">
                      {naira(row.revenueNet)}
                    </td>
                    <td className="px-2 py-1 text-right">
                      <PrintButton
                        id={row.id}
                        online={online}
                        label="Print"
                        variant="ghost"
                        ariaLabel={`Print summary for ${formatRateDate(row.businessDate)}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={onPage} />
        </>
      )}
    </section>
  )
}
