// Payroll (design #16; spec: stage-5-payroll-run.md, "User flow" 1): a company's runs by month with
// status and net, for the company of the hotel the switch picks (All hotels: every company the
// member reaches whole). Prepare <month> in one click, the company and month prefilled.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { NEEDS_CONNECTION_PAYROLL, newId, PAYROLL_READERS, type PayrollRunRow } from '@vento/shared'
import { ChevronRight, Plus, Wallet, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { type AttendanceShort, AttendanceShortDialog, attendanceShortOf } from './attendance-short'
import { approvedWords, longDate, naira, STATUS_TONES } from './format'

const PAGE_SIZE = 50

type Props = { page: number | undefined; onPage: (page: number) => void }

export function RunsPage({ page = 1, onPage }: Props) {
  useScopedTitle('Payroll')
  const me = useMe()
  const online = useOnline()
  const navigate = useNavigate()
  const { scope } = useProperty()
  const canRead = PAYROLL_READERS.some((p) => me.can(p)) && me.can('employee.pay_view')
  const propertyId = scope?.kind === 'hotel' ? scope.hotel.id : undefined
  const list = useQuery({
    ...orpc.payrollRuns.list.queryOptions({ input: { propertyId, page, pageSize: PAGE_SIZE } }),
    enabled: canRead,
    placeholderData: keepPreviousData,
  })
  const [short, setShort] = useState<AttendanceShort | null>(null)
  const prepare = useMutation({
    mutationFn: (next: { entityId: string; month: string; attendanceReason?: string }) =>
      api.payrollRuns.prepare({ ...next, idempotencyKey: newId() }),
    onSuccess: (run) => {
      setShort(null)
      void navigate({ to: '/employees/payroll/$runId', params: { runId: run.id } })
    },
    onError: (error) => {
      const runId = errorData(error).runId
      // Someone prepared it a moment ago: open theirs.
      if (errorCode(error) === 'RUN_EXISTS' && typeof runId === 'string') {
        void navigate({ to: '/employees/payroll/$runId', params: { runId } })
        return
      }
      // D34: attendance looks incomplete; ask before sharing service charge.
      const found = attendanceShortOf(error)
      if (found) return setShort(found)
      if (!short) toast.error(problemMessage(error))
    },
  })

  if (me.isPending) return <RowsSkeleton rows={5} label="Loading payroll" />
  if (!canRead) {
    return <NoAccess what="payroll" ask="Only HR, finance and the owner see payroll runs." />
  }
  const data = list.data
  const next = data?.next
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Payroll"
        description={
          scope?.kind === 'hotel'
            ? (next?.companyName ?? data?.items[0]?.companyName)
            : 'Every company you look after'
        }
        actions={
          next ? (
            <Button
              variant="primary"
              size="lg"
              className="max-lg:h-11"
              disabled={!online}
              loading={prepare.isPending}
              title={online ? undefined : NEEDS_CONNECTION_PAYROLL}
              onClick={() => prepare.mutate({ entityId: next.entityId, month: next.month })}
            >
              <Plus className="size-4" aria-hidden="true" />
              {next.words}
            </Button>
          ) : undefined
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          {NEEDS_CONNECTION_PAYROLL}
        </p>
      ) : null}
      {scope?.kind === 'all' && data?.can.prepare ? (
        <p className="text-sm text-text-2">Pick a hotel to prepare its company's next run.</p>
      ) : null}
      <Card className="overflow-hidden">
        {list.isPending ? (
          <RowsSkeleton rows={5} label="Loading payroll" />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-4">
            <p className="font-medium">Couldn't load payroll.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Wallet} tone="brand" className="m-4 border-dashed shadow-none">
            {next ? `No runs yet. ${next.words} to start.` : 'No payroll runs yet.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {data.items.map((row) => (
              <Row key={row.id} row={row} owner={me.role === 'owner'} />
            ))}
          </ul>
        )}
      </Card>
      {short && next ? (
        <AttendanceShortDialog
          short={short}
          confirmLabel={next.words}
          pending={prepare.isPending}
          error={
            prepare.error && !attendanceShortOf(prepare.error)
              ? problemMessage(prepare.error)
              : undefined
          }
          onClose={() => setShort(null)}
          onConfirm={(attendanceReason) =>
            prepare.mutate({ entityId: next.entityId, month: next.month, attendanceReason })
          }
        />
      ) : null}
      {data ? (
        <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={onPage} />
      ) : null}
    </div>
  )
}

function Row({ row, owner }: { row: PayrollRunRow; owner: boolean }) {
  const who = approvedWords(row, owner) ?? `Prepared by ${row.preparedByName}`
  return (
    <li>
      <Link
        to="/employees/payroll/$runId"
        params={{ runId: row.id }}
        className="group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2/60"
      >
        <span className="min-w-0 grow">
          <span className="block truncate font-medium group-hover/row:text-pri-ink">
            {row.monthLabel}
          </span>
          <span className="num block truncate text-sm text-text-2">
            {[
              row.companyName,
              `${row.headcount} staff`,
              who,
              row.paidOn ? `Paid on ${longDate(row.paidOn)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="num font-medium">{naira(row.net)}</span>
        <StatusBadge tone={STATUS_TONES[row.status]}>{row.statusLabel}</StatusBadge>
        <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
      </Link>
    </li>
  )
}
