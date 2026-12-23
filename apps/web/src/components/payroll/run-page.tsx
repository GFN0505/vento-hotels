// A payroll run (design #16 PayrollRun; spec: stage-5-payroll-run.md, "User flow" 2 to 6): totals
// beside last month's, the checks (held pay, rules To verify), the service charge pools (brick 15,
// stage-5-service-charge.md), what changed since the previous run,
// one line per employee, one-off lines, and the actions the status and the member's rights allow.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { NEEDS_CONNECTION_PAYROLL, newId, type PayrollRunDetail } from '@vento/shared'
import { Download, FileSpreadsheet, Printer, RefreshCw, Send, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { saveFile } from '@/components/data-import/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button, buttonVariants } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { type AttendanceShort, AttendanceShortDialog, attendanceShortOf } from './attendance-short'
import { approvedWords, longDate, STATUS_TONES } from './format'
import { AddLineDialog, DaysDialog, DiscardDialog, PaidDialog } from './run-dialogs'
import { Adjustments, Changes, Checks, Lines, ServiceCharge, Totals } from './run-parts'
import { useRunSaved } from './use-run-saved'

type Dialog = 'line' | 'discard' | 'paid'

export function RunPage({ runId }: { runId: string }) {
  const me = useMe()
  const online = useOnline()
  const run = useQuery({ ...orpc.payrollRuns.get.queryOptions({ input: { runId } }) })
  useScopedTitle(run.data ? `Payroll · ${run.data.monthLabel}` : 'Payroll')
  const [dialog, setDialog] = useState<Dialog>()
  const [daysFor, setDaysFor] = useState<string>()

  if (run.isPending) return <RowsSkeleton rows={8} label="Loading the run" />
  if (!run.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Couldn't load this run.</p>
        <p className="text-text-2">{problemMessage(run.error)}</p>
        <LoadError onRetry={() => run.refetch()} retrying={run.isFetching} />
      </div>
    )
  }
  const data = run.data
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={`Payroll · ${data.monthLabel}`}
        badge={<StatusBadge tone={STATUS_TONES[data.status]}>{data.statusLabel}</StatusBadge>}
        description={byLine(data, me.role === 'owner')}
        actions={<Actions run={data} online={online} onDialog={setDialog} />}
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-lg bg-am-bg px-4 py-3 text-am">
          <WifiOff className="size-4 flex-none" aria-hidden="true" />
          {NEEDS_CONNECTION_PAYROLL}
        </p>
      ) : null}
      {data.sentBack && data.status === 'draft' ? (
        <p role="status" className="rounded-lg bg-am-bg px-4 py-3 text-am">
          Sent back by {data.sentBack.byName}: “{data.sentBack.reason}”
        </p>
      ) : null}
      <Totals run={data} />
      <Checks run={data} />
      <ServiceCharge run={data} />
      <Changes changes={data.changes} />
      <Lines run={data} onDays={online ? setDaysFor : undefined} />
      <Adjustments run={data} online={online} />
      {dialog === 'line' ? <AddLineDialog run={data} onClose={() => setDialog(undefined)} /> : null}
      {dialog === 'discard' ? (
        <DiscardDialog run={data} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'paid' ? <PaidDialog run={data} onClose={() => setDialog(undefined)} /> : null}
      {daysFor ? (
        <DaysDialog run={data} employeeId={daysFor} onClose={() => setDaysFor(undefined)} />
      ) : null}
    </div>
  )
}

// "Kora Hospitality Ltd · Prepared by Yetunde Ogunleye · Approved by Kunle Ade · Paid on 30 Nov 2026"
function byLine(run: PayrollRunDetail, owner: boolean) {
  return [
    run.companyName,
    `Prepared by ${run.preparedByName}`,
    approvedWords(run, owner),
    run.status === 'reviewed' && run.approval ? `With ${run.approval.approverName}` : null,
    run.paid ? `Paid on ${longDate(run.paid.paidOn)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

function Actions({
  run,
  online,
  onDialog,
}: {
  run: PayrollRunDetail
  online: boolean
  onDialog: (dialog: Dialog) => void
}) {
  const saved = useRunSaved()
  const [short, setShort] = useState<AttendanceShort | null>(null)
  const recalculate = useMutation({
    mutationFn: (attendanceReason?: string) =>
      api.payrollRuns.recalculate({ runId: run.id, version: run.version, attendanceReason }),
    onSuccess: () => {
      setShort(null)
      saved()
      toast.success('Recalculated')
    },
    onError: (error) => {
      // D34: attendance looks incomplete; ask before sharing service charge.
      const found = attendanceShortOf(error)
      if (found) return setShort(found)
      if (!short) toast.error(problemMessage(error))
    },
  })
  const submit = useMutation({
    mutationFn: () =>
      api.payrollRuns.submit({ runId: run.id, version: run.version, idempotencyKey: newId() }),
    onSuccess: (next) => {
      saved()
      toast.success(next.status === 'approved' ? `${run.monthLabel} approved` : 'Sent for approval')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const file = useMutation({
    mutationFn: (which: 'bank' | 'remit' | 'print') =>
      which === 'bank'
        ? api.payrollRuns.bankSchedule({ runId: run.id })
        : which === 'remit'
          ? api.payrollRuns.remittanceSchedules({ runId: run.id })
          : api.payrollRuns.printPayslips({ runId: run.id }),
    onSuccess: saveFile,
    onError: (error) => toast.error(problemMessage(error)),
  })
  const draft = run.status === 'draft'
  const locked = run.status === 'approved' || run.status === 'paid'
  const button = 'max-lg:h-11'
  return (
    <div className="flex flex-wrap gap-2 max-sm:w-full">
      {draft && run.can.change ? (
        <>
          <Button
            size="lg"
            className={button}
            disabled={!online}
            loading={recalculate.isPending}
            onClick={() => recalculate.mutate(undefined)}
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            Recalculate
          </Button>
          {short ? (
            <AttendanceShortDialog
              short={short}
              confirmLabel="Recalculate"
              pending={recalculate.isPending}
              error={
                recalculate.error && !attendanceShortOf(recalculate.error)
                  ? problemMessage(recalculate.error)
                  : undefined
              }
              onClose={() => setShort(null)}
              onConfirm={(reason) => recalculate.mutate(reason)}
            />
          ) : null}
          <Button size="lg" className={button} disabled={!online} onClick={() => onDialog('line')}>
            Add a one-off line
          </Button>
          <Button
            size="lg"
            variant="danger"
            className={button}
            disabled={!online}
            onClick={() => onDialog('discard')}
          >
            Discard draft
          </Button>
        </>
      ) : null}
      {draft && run.can.submit ? (
        <Button
          size="lg"
          variant="primary"
          className={button}
          disabled={!online}
          loading={submit.isPending}
          onClick={() => submit.mutate()}
        >
          <Send className="size-4" aria-hidden="true" />
          Send for approval
        </Button>
      ) : null}
      {run.status === 'reviewed' && run.can.approve && run.approval ? (
        <Link
          to="/approvals"
          search={{ id: run.approval.id }}
          className={cn(buttonVariants({ variant: 'primary', size: 'lg' }), button)}
        >
          Approve or send back
        </Link>
      ) : null}
      {locked && run.can.export ? (
        <>
          <Button
            size="lg"
            className={button}
            disabled={!online || file.isPending}
            onClick={() => file.mutate('bank')}
          >
            <Download className="size-4" aria-hidden="true" />
            Download bank schedule
          </Button>
          <Button
            size="lg"
            className={button}
            disabled={!online || file.isPending}
            onClick={() => file.mutate('remit')}
          >
            <FileSpreadsheet className="size-4" aria-hidden="true" />
            Remittance schedules
          </Button>
        </>
      ) : null}
      {run.status === 'approved' && run.can.pay ? (
        <Button
          size="lg"
          variant="primary"
          className={button}
          disabled={!online}
          onClick={() => onDialog('paid')}
        >
          Mark as paid
        </Button>
      ) : null}
      {run.status === 'paid' && run.can.export ? (
        <Button
          size="lg"
          className={button}
          disabled={!online || file.isPending}
          onClick={() => file.mutate('print')}
        >
          <Printer className="size-4" aria-hidden="true" />
          Print payslips
        </Button>
      ) : null}
    </div>
  )
}
