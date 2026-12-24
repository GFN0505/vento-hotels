// A payslip on screen (design #16 Payslip; spec: stage-5-payroll-run.md, "Payslips"): earnings,
// each deduction with its rate, employer costs, net and year to date, with Download PDF. The
// payslip is the run's line, so it reads the same before and after payment.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Download } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { saveFile } from '@/components/data-import/format'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { longDate, naira } from './format'

export function PayslipPage({ runId, lineId }: { runId: string; lineId: string }) {
  const online = useOnline()
  const slip = useQuery({ ...orpc.payrollRuns.payslip.queryOptions({ input: { runId, lineId } }) })
  useScopedTitle('Payslip')
  const pdf = useMutation({
    mutationFn: () => api.payrollRuns.payslipPdf({ runId, lineId }),
    onSuccess: saveFile,
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (slip.isPending) return <RowsSkeleton rows={8} label="Loading the payslip" />
  if (!slip.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">Couldn't load this payslip.</p>
        <p className="text-text-2">{problemMessage(slip.error)}</p>
        <LoadError
          subject="this payslip"
          onRetry={() => slip.refetch()}
          retrying={slip.isFetching}
        />
      </div>
    )
  }
  const s = slip.data
  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/employees/payroll/$runId"
        params={{ runId }}
        className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-pri-ink hover:underline lg:min-h-0"
      >
        Payroll · {s.monthLabel}
      </Link>
      <PageHeader
        title={`Payslip · ${s.employee.fullName}`}
        description={[
          s.company.name,
          s.monthLabel,
          s.paidOn ? `Paid on ${longDate(s.paidOn)}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <Button
            size="lg"
            className="max-lg:h-11"
            disabled={!online}
            loading={pdf.isPending}
            onClick={() => pdf.mutate()}
          >
            <Download className="size-4" aria-hidden="true" />
            Download PDF
          </Button>
        }
      />
      <Block
        title="Employee"
        rows={[
          ['Staff number', s.employee.staffNumber],
          ['Job', `${s.employee.jobTitle} · ${s.employee.department}`],
          ['Started', longDate(s.employee.startDate)],
          ['Bank', s.employee.bank ?? 'Missing bank details'],
          ['Pension', s.employee.pfa ?? '—'],
          ['Tax state', s.employee.state ?? '—'],
        ]}
      />
      <Block
        title="Earnings"
        rows={[
          ...s.earnings.map((e) => [e.name, naira(e.amount)] as const),
          ['Gross pay', <strong key="gross">{naira(s.gross)}</strong>],
        ]}
      />
      <Block
        title="Deductions"
        rows={[
          ...s.deductions.map((d) => [d.label, naira(d.amount)] as const),
          ['Total deductions', naira(s.totalDeductions)],
          ['Net pay', <strong key="net">{naira(s.net)}</strong>],
        ]}
      />
      {s.employer.length > 0 ? (
        <Block
          title="Paid by the company, on top of pay"
          rows={s.employer.map((e) => [e.label, naira(e.amount)] as const)}
        />
      ) : null}
      <Block
        title="Year to date"
        rows={[
          ['Gross pay', naira(s.ytd.gross)],
          ['PAYE', naira(s.ytd.paye)],
          ['Employee pension', naira(s.ytd.pension)],
        ]}
      />
    </div>
  )
}

function Block({
  title,
  rows,
}: {
  title: string
  rows: readonly (readonly [string, ReactNode])[]
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-5 py-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-text-2">{label}</dt>
            <dd className="num break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
