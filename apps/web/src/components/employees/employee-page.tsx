// An employee (spec: stage-5-employees.md, "User flow" 3): who they are and where they work; Pay with
// the amounts in force, their history and the year to date, Hidden without `employee.pay_view`;
// bank, pension and tax details, masked the same way. Change bank account (with a reason, on the
// owner's report), Change pay, Year to date, Signs in as, Mark as left and Archive; each opens a
// dialog kept in the address.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  departmentLabel,
  EMPLOYEE_READERS,
  type EmployeeDetail,
  formatPhone,
  shareTermsWords,
} from '@vento/shared'
import {
  Archive,
  CalendarRange,
  ChevronLeft,
  Landmark,
  LogOut,
  Pencil,
  UserRound,
  Wallet,
} from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'
import { ClockPinCard } from '@/components/rosters/clock-pin-card'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MaskedValue, useReveal } from '@/components/ui/masked-value'
import { ScopeEyebrow } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { EmployeeDialogs } from './employee-dialogs'
import {
  bankLine,
  engagementLine,
  longDate,
  monthlyTotal,
  NEEDS_CONNECTION,
  naira,
  onFileLine,
  statusOf,
} from './format'
import type { EmployeeDialog } from './search'

type Props = {
  employeeId: string
  dialog: EmployeeDialog | undefined
  onDialog: (dialog: EmployeeDialog | undefined) => void
}

export function EmployeePage({ employeeId, dialog, onDialog }: Props) {
  const me = useMe()
  const online = useOnline()
  const canRead = EMPLOYEE_READERS.some((p) => me.can(p))
  const query = useQuery({
    ...orpc.employees.get.queryOptions({ input: { employeeId } }),
    enabled: canRead,
  })
  useScopedTitle(query.data?.fullName ?? 'Employee')
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading employee" />
  if (!canRead)
    return <NoAccess what="employees" ask="Only HR, finance and the owner see employees." />
  if (query.isPending) return <RowsSkeleton rows={6} label="Loading employee" />
  if (!query.data) {
    return (
      <div className="flex flex-col gap-3">
        <BackToEmployees />
        <p className="font-medium">
          {errorCode(query.error) === 'EMPLOYEE_NOT_FOUND'
            ? "We couldn't find that employee."
            : online
              ? problemMessage(query.error)
              : NEEDS_CONNECTION}
        </p>
        <LoadError
          subject="this employee"
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    )
  }
  return <Loaded employee={query.data} online={online} dialog={dialog} onDialog={onDialog} />
}

function BackToEmployees() {
  return (
    <Link
      to="/employees"
      className="flex min-h-11 items-center gap-2 self-start text-sm text-text-2 hover:text-text"
    >
      <ChevronLeft className="size-4" aria-hidden="true" />
      Employees
    </Link>
  )
}

// A tax ID, pension or NHF number: the last 4 for pay readers, with a Show that the API checks
// (pay view and every one of the employee's hotels) and audits (privacy gaps).
function Statutory({
  employee,
  which,
  masked,
  onFile,
  label,
}: {
  employee: EmployeeDetail
  which: 'taxId' | 'pensionNumber' | 'nhfNumber'
  masked: string | null | undefined
  onFile: boolean
  label: string
}) {
  const reveal = useReveal(
    () => api.employees.reveal({ employeeId: employee.id, which }),
    employee.version,
  )
  if (!employee.can.payView || !masked) {
    return <>{onFileLine(masked, onFile, employee.can.payView)}</>
  }
  return (
    <MaskedValue
      masked={masked}
      shown={reveal.value?.value}
      canShow
      pending={reveal.pending}
      onShow={reveal.show}
      label={label}
    />
  )
}

type LoadedProps = {
  employee: EmployeeDetail
  online: boolean
  dialog: EmployeeDialog | undefined
  onDialog: (dialog: EmployeeDialog | undefined) => void
}

function Loaded({ employee, online, dialog, onDialog }: LoadedProps) {
  const { can } = employee
  const active = employee.status === 'active'
  const status = statusOf(employee)
  const off = online ? undefined : NEEDS_CONNECTION
  const pay = employee.pay
  const total = monthlyTotal(employee)
  const me = useMe()
  // Stage 5 brick 14: with Rosters & attendance on, HR sets the clock-in PIN here.
  const showClockPin = me.has('rosters_attendance') && me.can('employee.manage') && active
  // Masked phone and account number (D54); Show is checked and audited by the API.
  const phone = useReveal(
    () => api.employees.reveal({ employeeId: employee.id, which: 'phone' }),
    employee.version,
  )
  const account = useReveal(
    () => api.employees.reveal({ employeeId: employee.id, which: 'account' }),
    employee.version,
  )
  return (
    <div className="flex flex-col gap-5">
      <BackToEmployees />
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 sm:py-5">
          <div className="flex min-w-0 flex-col gap-1">
            <ScopeEyebrow kind="page" />
            <div className="flex flex-wrap items-center gap-2">
              <h1
                tabIndex={-1}
                className="text-[22px] leading-tight font-semibold tracking-[-0.02em] break-words focus:outline-none sm:text-[24px]"
              >
                {employee.fullName}
              </h1>
              <span className="num rounded-sm bg-surface-2 px-1.5 py-0.5 text-sm font-medium text-text-2 ring-1 ring-border">
                {employee.staffNumber}
              </span>
              <StatusBadge tone={employee.archived ? 'slate' : status.tone}>
                {employee.archived ? 'Archived' : status.label}
              </StatusBadge>
              {!employee.bankMasked && active ? (
                <StatusBadge tone="amber">Missing bank details</StatusBadge>
              ) : null}
            </div>
            <p className="num text-sm text-text-2">
              {[
                employee.jobTitle,
                departmentLabel(employee.department),
                employee.hotels.map((h) => h.name).join(', '),
                `Started ${longDate(employee.startDate)}`,
              ].join(' · ')}
            </p>
          </div>
          {can.manage ? (
            <div className="flex flex-wrap gap-2 max-sm:w-full">
              {active ? (
                <Action
                  icon={Pencil}
                  label="Edit details"
                  off={off}
                  onClick={() => onDialog('edit')}
                />
              ) : null}
              {active && can.payView ? (
                <Action
                  icon={Landmark}
                  label="Change bank account"
                  off={off}
                  onClick={() => onDialog('bank')}
                />
              ) : null}
              {active ? (
                <Action
                  icon={LogOut}
                  label="Mark as left"
                  off={off}
                  onClick={() => onDialog('left')}
                />
              ) : null}
              {!active && !employee.archived ? (
                <Action
                  icon={Archive}
                  label="Archive"
                  off={off}
                  onClick={() => onDialog('archive')}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Details">
          <Facts
            rows={[
              ['Company', employee.entity.name],
              ['Hotels', employee.hotels.map((h) => h.name).join(', ')],
              [
                'Phone',
                <MaskedValue
                  key="phone"
                  masked={employee.maskedPhone}
                  shown={phone.value ? formatPhone(phone.value.value) : undefined}
                  canShow
                  pending={phone.pending}
                  onShow={phone.show}
                  label="Show phone"
                />,
              ],
              ['Email', employee.email ?? 'Not given'],
              ['State of residence', employee.stateOfResidence ?? 'Not given'],
              ['Engagement', engagementLine(employee)],
              ...(employee.status === 'left' && employee.leftOn
                ? ([
                    ['Left', `${longDate(employee.leftOn)} · ${employee.leftReason ?? ''}`],
                  ] as const)
                : []),
            ]}
          />
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
            <UserRound className="size-4 flex-none text-text-3" aria-hidden="true" />
            <span className="grow text-sm">
              {employee.member ? `Signs in as ${employee.member.name}` : "Doesn't sign in to Vento"}
            </span>
            {can.manage && active ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => onDialog('member')}
              >
                Change
              </Button>
            ) : null}
          </div>
        </Section>

        <Section
          title="Pay"
          action={
            can.manage && can.payView && active ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => onDialog('pay')}
              >
                <Wallet className="size-4" aria-hidden="true" />
                Change pay
              </Button>
            ) : undefined
          }
        >
          {pay ? (
            employee.engagement === 'casual' ? (
              <Facts rows={[['Daily rate', pay.dailyRate ? naira(pay.dailyRate) : 'Not set']]} />
            ) : pay.components.length ? (
              <Facts
                rows={[
                  ...pay.components.map(
                    (c) =>
                      [
                        `${c.name} a month`,
                        `${naira(c.amount)} · from ${longDate(c.effectiveFrom)}`,
                      ] as const,
                  ),
                  ['Total a month', total ?? naira('0.00')],
                ]}
              />
            ) : (
              <p className="px-5 py-3 text-sm text-text-2">No pay set yet.</p>
            )
          ) : (
            <Facts rows={[['Pay', 'Hidden']]} />
          )}
        </Section>

        <Section
          title="Service charge"
          action={
            can.manage && can.payView && active ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => onDialog('share')}
              >
                Change
              </Button>
            ) : undefined
          }
        >
          <Facts
            rows={[
              [
                'Service charge',
                shareTermsWords(
                  employee.shareTerms.serviceChargeEligible,
                  employee.shareTerms.serviceChargePoints,
                ),
              ],
              ['Pension and NHF', employee.shareTerms.pensionAndNhf ? 'Apply' : "Don't apply"],
            ]}
          />
        </Section>

        <Section title="Bank, pension and tax">
          <Facts
            rows={[
              [
                'Bank',
                <span key="bank" className="inline-flex flex-wrap items-center gap-x-1.5">
                  {bankLine(employee, account.value?.value)}
                  {pay?.bank && !account.value ? (
                    <MaskedValue
                      masked=""
                      canShow
                      pending={account.pending}
                      onShow={account.show}
                      label="Show account number"
                    />
                  ) : null}
                </span>,
              ],
              ['PFA', can.payView ? (pay?.pfa ?? 'Not given') : 'Hidden'],
              [
                'Pension number',
                <Statutory
                  key="pension"
                  employee={employee}
                  which="pensionNumber"
                  masked={pay?.maskedPensionNumber}
                  onFile={employee.onFile.pension}
                  label="Show pension number"
                />,
              ],
              [
                'Tax ID',
                <Statutory
                  key="tax"
                  employee={employee}
                  which="taxId"
                  masked={pay?.maskedTaxId}
                  onFile={employee.onFile.taxId}
                  label="Show tax ID"
                />,
              ],
              [
                'NHF number',
                <Statutory
                  key="nhf"
                  employee={employee}
                  which="nhfNumber"
                  masked={pay?.maskedNhfNumber}
                  onFile={employee.onFile.nhf}
                  label="Show NHF number"
                />,
              ],
            ]}
          />
        </Section>

        <Section
          title="Year to date"
          action={
            active && can.manage && can.payView ? (
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => onDialog('ytd')}
              >
                <CalendarRange className="size-4" aria-hidden="true" />
                Year to date
              </Button>
            ) : undefined
          }
        >
          {!pay ? (
            <Facts rows={[['Pay and tax so far', 'Hidden']]} />
          ) : pay.ytd.length === 0 ? (
            <p className="px-5 py-3 text-sm text-text-2">
              Nothing yet. Add this year's pay and tax from before Vento.
            </p>
          ) : (
            pay.ytd.map((y) => (
              <Facts
                key={y.taxYear}
                rows={[
                  ['Year', `${y.taxYear} · ${y.months} ${y.months === 1 ? 'month' : 'months'}`],
                  ['Gross pay', naira(y.gross)],
                  ['PAYE', naira(y.paye)],
                  ['Employee pension', naira(y.pension)],
                ]}
              />
            ))
          )}
        </Section>
      </div>

      {pay && pay.history.length > 0 ? (
        <Section title="Pay changes">
          <ul className="divide-y divide-border">
            {pay.history.map((h, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: history rows have no id of their own.
                key={index}
                className="num flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 text-sm"
              >
                <span className="grow">
                  {h.name} · {h.amount ? naira(h.amount) : 'Stopped'}
                </span>
                <span className="text-text-2">
                  from {longDate(h.effectiveFrom)} · {h.byName}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {showClockPin ? (
        <ClockPinCard employeeId={employee.id} name={employee.fullName} online={online} />
      ) : null}

      <EmployeeDialogs employee={employee} dialog={dialog} onClose={() => onDialog(undefined)} />
    </div>
  )
}

function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  )
}

function Facts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-5 py-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-text-2">{label}</dt>
          <dd className="num break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Action({
  icon: Icon,
  label,
  off,
  onClick,
}: {
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  label: string
  off: string | undefined
  onClick: () => void
}) {
  return (
    <Button className="max-lg:h-11" disabled={Boolean(off)} title={off} onClick={onClick}>
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </Button>
  )
}
