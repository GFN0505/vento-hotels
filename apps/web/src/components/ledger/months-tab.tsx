// Ledger › Months (spec: "User flow" 7, "Months"): each month of the company, newest first, Open or
// Locked, with its journals. Finance locks a month after review (in order; not while a journal in it
// waits for approval). Only the owner reopens, with a reason, which the owner's report lists.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { LedgerCompany, LedgerOverview, MonthRow } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { TD, TH } from '@/components/settings/table-styles'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { ScrollRegion } from '@/components/ui/scroll-region'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { monthName } from './format'

type Props = { company: LedgerCompany; can: LedgerOverview['can'] | undefined }

export function MonthsTab({ company, can }: Props) {
  const online = useOnline()
  const client = useQueryClient()
  const list = useQuery(orpc.ledger.months.queryOptions({ input: { entityId: company.id } }))
  const [locking, setLocking] = useState<MonthRow>()
  const [reopening, setReopening] = useState<MonthRow>()
  const refresh = () => client.invalidateQueries({ queryKey: orpc.ledger.key() })
  const lock = useMutation({
    mutationFn: (month: string) => api.ledger.lockMonth({ entityId: company.id, month }),
    onSuccess: (row) => {
      toast.success(`${monthName(row.month)} locked`)
      setLocking(undefined)
      void refresh()
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const reopen = useMutation({
    mutationFn: (input: { month: string; reason: string }) =>
      api.ledger.reopenMonth({ entityId: company.id, ...input }),
    onSuccess: (row) => {
      toast.success(`${monthName(row.month)} reopened`)
      setReopening(undefined)
      void refresh()
    },
  })
  if (list.isPending) return <RowsSkeleton rows={4} label="Loading months" />
  if (!list.data) {
    return (
      <Card className="flex flex-col gap-2 p-4">
        <p className="font-medium">Couldn't load the months.</p>
        <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
      </Card>
    )
  }
  return (
    <Card className="overflow-hidden">
      <ScrollRegion label="Months" className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, 'pl-4')}>
                Month
              </th>
              <th scope="col" className={TH}>
                Status
              </th>
              <th scope="col" className={cn(TH, 'max-md:hidden')}>
                Journals
              </th>
              <th scope="col" className={cn(TH, 'pr-4 text-right')}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="[&>tr>td]:border-b [&>tr>td]:border-border [&>tr:last-child>td]:border-0">
            {list.data.items.map((row) => {
              const name = monthName(row.month)
              return (
                <tr key={row.month}>
                  <td className={cn(TD, 'pl-4 font-medium max-md:px-4 max-md:py-3')}>
                    {name}
                    <p className="text-sm font-normal text-text-3">{historyOf(row)}</p>
                  </td>
                  <td className={cn(TD, 'max-md:px-2')}>
                    <StatusBadge tone={row.status === 'locked' ? 'slate' : 'emerald'}>
                      {row.status === 'locked' ? 'Locked' : 'Open'}
                    </StatusBadge>
                  </td>
                  <td className={cn(TD, 'num text-sm text-text-2 max-md:hidden')}>
                    {row.journals}
                    {row.waiting ? ` · ${row.waiting} waiting` : ''}
                  </td>
                  <td className={cn(TD, 'pr-4 text-right max-md:px-4')}>
                    {row.status === 'open' && can?.lock ? (
                      <Button
                        size="sm"
                        className="max-lg:h-11"
                        disabled={!online}
                        onClick={() => setLocking(row)}
                      >
                        Lock {name.split(' ')[0]}
                      </Button>
                    ) : null}
                    {row.status === 'locked' && can?.reopen ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="max-lg:h-11"
                        disabled={!online}
                        onClick={() => setReopening(row)}
                      >
                        Reopen {name.split(' ')[0]}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </ScrollRegion>
      {locking ? (
        <Dialog
          open
          onClose={() => setLocking(undefined)}
          title={`Lock ${monthName(locking.month)}?`}
          description={`Nothing can be dated in ${monthName(locking.month)} once it is locked: no journal, reversal or opening balance. Only the owner can reopen it.`}
          footer={
            <>
              <Button onClick={() => setLocking(undefined)} disabled={lock.isPending}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={lock.isPending}
                onClick={() => lock.mutate(locking.month)}
              >
                Lock {monthName(locking.month).split(' ')[0]}
              </Button>
            </>
          }
        >
          <span />
        </Dialog>
      ) : null}
      <ReasonDialog
        open={Boolean(reopening)}
        title={reopening ? `Reopen ${monthName(reopening.month)}?` : 'Reopen'}
        description="Journals can be dated in it again until it is locked once more. The owner's report lists the reopening."
        label="Reason"
        confirmLabel={reopening ? `Reopen ${monthName(reopening.month).split(' ')[0]}` : 'Reopen'}
        pending={reopen.isPending}
        error={reopen.error ? problemMessage(reopen.error) : undefined}
        onConfirm={(reason) => reopening && reopen.mutate({ month: reopening.month, reason })}
        onClose={() => {
          reopen.reset()
          setReopening(undefined)
        }}
      />
    </Card>
  )
}

function historyOf(row: MonthRow): string {
  if (row.status === 'locked' && row.lockedByName) return `Locked by ${row.lockedByName}`
  if (row.reopenedByName) {
    return `Reopened by ${row.reopenedByName}${row.reopenReason ? `: ${row.reopenReason}` : ''}`
  }
  return ''
}
