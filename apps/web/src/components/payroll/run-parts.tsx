// The run's sections (spec: stage-5-payroll-run.md, "User flow" 2): totals beside last month's, the
// checks, each hotel's service charge pool (brick 15), what changed since the previous run, one line
// per employee (with days worked and their share) and the one-off lines.
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type PayrollChanges,
  type PayrollRunDetail,
  type PayrollTotals,
  unpaidLeaveWords,
} from '@vento/shared'
import { ChevronRight, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/status-badge'
import { api } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { AttendanceCheck } from './attendance-short'
import { changeGroups, changesTitle, deductionLine, heldWords, naira, shareLine } from './format'
import { useRunSaved } from './use-run-saved'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
      </div>
      {children}
    </Card>
  )
}

const TOTAL_ROWS: readonly [string, Exclude<keyof PayrollTotals, 'headcount'>, boolean?][] = [
  ['Gross', 'gross'],
  ['Service charge shared (in gross)', 'serviceChargeShare'],
  ['Additions', 'additions'],
  ['PAYE', 'paye'],
  ['Pension', 'pension'],
  ['NHF', 'nhf'],
  ['Other deductions', 'otherDeductions'],
  ['Net to staff', 'net', true],
  ['Employer pension, NSITF, ITF', 'employerCosts'],
]

export function Totals({ run }: { run: PayrollRunDetail }) {
  return (
    <Section title={`Totals · ${run.totals.headcount} staff`}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-5 py-3 text-sm">
        {TOTAL_ROWS.map(([label, key, strong]) => {
          const was = run.previous?.[key]
          return (
            <div key={key} className="contents">
              <dt className="text-text-2">{label}</dt>
              <dd className={strong ? 'num font-semibold' : 'num'}>
                {naira(run.totals[key])}
                {was !== undefined && was !== run.totals[key] ? (
                  <span className="text-text-3"> · last month {naira(was)}</span>
                ) : null}
              </dd>
            </div>
          )
        })}
      </dl>
    </Section>
  )
}

export function Checks({ run }: { run: PayrollRunDetail }) {
  const held = heldWords(run.held)
  if (!held && run.toVerify.length === 0 && !run.attendance) return null
  return (
    <Section title="Checks">
      <ul className="divide-y divide-border">
        {run.attendance ? <AttendanceCheck run={run} warning={run.attendance} /> : null}
        {run.toVerify.length > 0 ? (
          <li className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2">
            <span className="grow text-am">
              Check the pay rules first. Approval waits for them. {run.toVerify.join(' ')}
            </span>
            <Link
              to="/settings/payroll"
              className="inline-flex min-h-11 items-center text-pri-ink hover:underline"
            >
              Settings › Payroll
            </Link>
          </li>
        ) : null}
        {held ? (
          <li className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 text-am">
            {held}
          </li>
        ) : null}
      </ul>
    </Section>
  )
}

export function Changes({ changes }: { changes: PayrollChanges }) {
  const groups = changeGroups(changes)
  return (
    <Section title={changesTitle(changes.since)}>
      {groups.length === 0 ? (
        <p className="px-5 py-3 text-sm text-text-2">Nobody joined, left or changed pay or bank.</p>
      ) : (
        <ul className="divide-y divide-border">
          {groups.map((g) => (
            <li key={g.title} className="flex flex-col gap-1 px-5 py-3">
              <span className="font-medium">
                {g.title} · {g.items.length}
              </span>
              {g.items.map((item) => (
                <span key={item.employeeId} className="num text-sm text-text-2">
                  {item.name} · {item.words}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

// Each hotel's pool: what the ledger holds for the month, what was kept back and shared, and where
// the days worked come from.
export function ServiceCharge({ run }: { run: PayrollRunDetail }) {
  const typed = run.serviceCharge.daysFrom === 'typed'
  return (
    <Section title="Service charge">
      <ul className="divide-y divide-border">
        {run.serviceCharge.pools.length === 0 ? (
          <li className="px-5 py-3 text-sm text-text-2">
            No service charge in the ledger for {run.monthLabel}.
          </li>
        ) : (
          run.serviceCharge.pools.map((pool) => (
            <li
              key={pool.propertyId}
              className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2"
            >
              <span className="num grow">{pool.words}</span>
            </li>
          ))
        )}
        <li className="px-5 py-3 text-sm text-text-2">
          {typed
            ? 'Shared by points × days worked. Days are typed here: press Days worked on a line.'
            : 'Shared by points × days worked. Days come from attendance; correct them there, then Recalculate.'}
        </li>
      </ul>
    </Section>
  )
}

export function Lines({
  run,
  onDays,
}: {
  run: PayrollRunDetail
  onDays?: ((employeeId: string) => void) | undefined
}) {
  // Payslips exist once the run is approved: a draft's figures may still change.
  const slips = run.status === 'approved' || run.status === 'paid'
  const typing = run.status === 'draft' && run.can.change && run.serviceCharge.daysFrom === 'typed'
  return (
    <Section title="Employees">
      <ul className="divide-y divide-border">
        {run.lines.map((line) => (
          <li key={line.id}>
            <LineRow runId={run.id} lineId={slips ? line.id : null}>
              <span className="min-w-0 grow">
                <span className="block truncate font-medium group-hover/row:text-pri-ink">
                  {line.fullName}
                </span>
                <span className="num block text-sm text-text-2">
                  {[
                    line.staffNumber,
                    line.jobTitle,
                    `Gross ${naira(line.gross)}`,
                    line.additions !== '0.00' ? `Additions ${naira(line.additions)}` : null,
                    line.proration,
                    line.unpaidLeave
                      ? `${unpaidLeaveWords(line.unpaidLeave.days)} −${naira(line.unpaidLeave.amount)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span className="num block text-sm text-text-2">{deductionLine(line)}</span>
                {shareLine(line) ? (
                  <span className="num block text-sm text-text-2">{shareLine(line)}</span>
                ) : null}
              </span>
              {typing && onDays && line.daysWorked !== null ? (
                <Button variant="ghost" onClick={() => onDays(line.employeeId)}>
                  Days worked
                </Button>
              ) : null}
              {line.bank ? null : <StatusBadge tone="amber">Missing bank details</StatusBadge>}
              {line.payslip === 'failed' ? (
                <StatusBadge tone="rose">Payslip not sent</StatusBadge>
              ) : null}
              <span className="num font-medium">{naira(line.net)}</span>
              {slips ? (
                <ChevronRight className="size-4 flex-none text-text-3" aria-hidden="true" />
              ) : null}
            </LineRow>
          </li>
        ))}
      </ul>
    </Section>
  )
}

const ROW = 'group/row flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3'

// A line opens its payslip once there is one.
function LineRow({
  runId,
  lineId,
  children,
}: {
  runId: string
  lineId: string | null
  children: ReactNode
}) {
  if (!lineId) return <div className={ROW}>{children}</div>
  return (
    <Link
      to="/employees/payroll/$runId/payslips/$lineId"
      params={{ runId, lineId }}
      className={`${ROW} hover:bg-surface-2/60`}
    >
      {children}
    </Link>
  )
}

export function Adjustments({ run, online }: { run: PayrollRunDetail; online: boolean }) {
  const saved = useRunSaved()
  const remove = useMutation({
    mutationFn: (adjustmentId: string) =>
      api.payrollRuns.removeLine({ runId: run.id, version: run.version, adjustmentId }),
    onSuccess: () => {
      saved()
      toast.success('Line removed')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  if (run.adjustments.length === 0) return null
  const names = new Map(run.lines.map((l) => [l.employeeId, l.fullName]))
  const removable = run.status === 'draft' && run.can.change
  return (
    <Section title="One-off lines">
      <ul className="divide-y divide-border">
        {run.adjustments.map((a) => (
          <li key={a.id} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2">
            <span className="min-w-0 grow">
              <span className="block font-medium">
                {names.get(a.employeeId) ?? ''} · {a.label}
              </span>
              <span className="block text-sm text-text-2">
                {[
                  a.kind === 'addition'
                    ? a.taxable
                      ? 'Addition, taxed'
                      : 'Addition, not taxed'
                    : 'Deduction',
                  a.reason,
                  a.addedByName,
                ].join(' · ')}
              </span>
            </span>
            <span className="num font-medium">
              {a.kind === 'deduction' ? '− ' : ''}
              {naira(a.amount)}
            </span>
            {removable ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${a.label}`}
                disabled={!online || remove.isPending}
                onClick={() => remove.mutate(a.id)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  )
}
