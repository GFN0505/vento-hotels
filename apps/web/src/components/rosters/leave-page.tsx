// Leave (spec: stage-5-leave.md, "User flow"): the leave of a hotel's staff, waiting first. A head of
// department or HR enters it for the employee (staff never enter their own), HR or the GM approves
// or declines it (never what they entered), and approving takes the person off the roster on those
// days. Entitlements keeps the company's days a year per type, never below the law's minimums.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  calendarDateIn,
  dayWords,
  enterLeaveSchema,
  LEAVE_READERS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  type LeaveRequest,
  type LeaveShow,
  type LeaveType,
  leaveDays,
  leaveSpanWords,
  newId,
} from '@vento/shared'
import { CalendarCheck, CalendarRange, Hourglass, Plus, Settings2, WifiOff } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { EntitlementsDialog } from './entitlements-dialog'
import './rosters.css'

export type LeaveSearch = { show?: LeaveShow | undefined; page?: number | undefined }

const PAGE_SIZE = 25
const SHOW_OPTIONS: { value: LeaveShow | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'declined', label: 'Declined' },
  { value: 'cancelled', label: 'Cancelled' },
]
const TONES = {
  pending: 'amber',
  approved: 'emerald',
  declined: 'rose',
  cancelled: 'slate',
} as const

type Props = { search: LeaveSearch; onSearch: (next: LeaveSearch) => void }

export function LeavePage({ search, onSearch }: Props) {
  useScopedTitle('Leave')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <RowsSkeleton rows={6} label="Loading leave" />
  if (!LEAVE_READERS.some((p) => me.can(p))) {
    return <NoAccess what="leave" ask="HR, the GM and heads of department enter leave." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="rs-page">
        <PageHeader title="Leave" scope="pick" />
        <PickHotel title="Leave is listed per hotel. Pick a hotel." />
      </div>
    )
  }
  return (
    <HotelLeave
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      hotelName={scope.hotel.name}
      today={calendarDateIn(scope.hotel.timeZone)}
      search={search}
      onSearch={onSearch}
    />
  )
}

type Deciding = { kind: 'decline' | 'cancel'; request: LeaveRequest }

function HotelLeave({
  propertyId,
  hotelName,
  today,
  search,
  onSearch,
}: {
  propertyId: string
  hotelName: string
  today: string
  search: LeaveSearch
  onSearch: (next: LeaveSearch) => void
}) {
  const online = useOnline()
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.leave.list.queryOptions({
      input: {
        propertyId,
        page,
        pageSize: PAGE_SIZE,
        ...(search.show ? { show: search.show } : {}),
      },
    }),
    placeholderData: keepPreviousData,
  })
  const [entering, setEntering] = useState(false)
  const [rules, setRules] = useState(false)
  const [deciding, setDeciding] = useState<Deciding>()
  const data = list.data
  const refresh = () => void list.refetch()
  const approve = useMutation({
    mutationFn: (r: LeaveRequest) => api.leave.approve({ requestId: r.id, version: r.version }),
    onSuccess: (r) => {
      toast.success(`${r.fullName}'s ${LEAVE_TYPE_LABELS[r.type].toLowerCase()} approved`)
      refresh()
    },
    onError: (error) => {
      toast.error(problemMessage(error))
      refresh()
    },
  })

  return (
    <div className="rs-page">
      <PageHeader
        title="Leave"
        description={`${hotelName} · entered by heads of department and HR, approved by HR or the GM`}
        actions={
          <>
            <Link to="/roster" className="rs-link">
              <CalendarRange aria-hidden="true" />
              Open roster
            </Link>
            <Button size="lg" onClick={() => setRules(true)} disabled={!online}>
              <Settings2 aria-hidden="true" />
              Entitlements
            </Button>
            {data?.canEnter ? (
              <Button
                variant="primary"
                size="lg"
                onClick={() => setEntering(true)}
                disabled={!online}
              >
                <Plus aria-hidden="true" />
                Enter leave
              </Button>
            ) : null}
          </>
        }
      />
      {!online ? (
        <p className="rs-note is-amber">
          <WifiOff aria-hidden="true" />
          <span>
            Offline. Leave shows as last loaded; entering and approving need a connection.
          </span>
        </p>
      ) : null}
      <div className="rs-tiles">
        <StatTile
          icon={Hourglass}
          tone="amber"
          label="Waiting for approval"
          value={data?.pending}
          context="at this hotel"
        />
        <StatTile
          icon={CalendarCheck}
          tone="emerald"
          label="Shown"
          value={data?.total}
          context={search.show ? LEAVE_STATUS_LABELS[search.show] : 'all leave'}
        />
      </div>
      <Segmented
        label="Show"
        hideLabel
        value={search.show ?? 'all'}
        options={SHOW_OPTIONS}
        onChange={(value) =>
          onSearch({ show: value === 'all' ? undefined : value, page: undefined })
        }
      />
      <Card>
        {list.isPending ? (
          <RowsSkeleton rows={5} label="Loading leave" />
        ) : !data ? (
          <div className="rs-section">
            <p className="rs-strong">Couldn't load leave.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={CalendarCheck} tone="brand">
            {search.show
              ? 'No leave here for this filter.'
              : 'No leave yet. Enter it for a member of staff with Enter leave.'}
          </EmptyState>
        ) : (
          <ul className="rs-list">
            {data.items.map((r) => (
              <li key={r.id} className="rs-leave">
                <span>
                  <span className="rs-person-name">{r.fullName}</span>
                  <span className="rs-person-job">
                    {r.jobTitle} · {r.staffNumber}
                  </span>
                </span>
                <span className="rs-leave-what">
                  <span className="rs-strong">{LEAVE_TYPE_LABELS[r.type]}</span>
                  <span className="rs-num">{leaveSpanWords(r.firstDay, r.lastDay)}</span>
                  <span className="rs-corrected">{whoWords(r)}</span>
                </span>
                <span className="rs-att-status">
                  <StatusBadge tone={TONES[r.status]}>{LEAVE_STATUS_LABELS[r.status]}</StatusBadge>
                  {r.firstDay <= today && r.lastDay >= today && r.status === 'approved' ? (
                    <StatusBadge tone="blue">On leave today</StatusBadge>
                  ) : null}
                </span>
                <span className="rs-leave-actions">
                  {r.canApprove ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => approve.mutate(r)}
                      loading={approve.isPending && approve.variables?.id === r.id}
                      disabled={!online || approve.isPending}
                      aria-label={`Approve ${r.fullName}'s leave`}
                    >
                      Approve
                    </Button>
                  ) : null}
                  {r.canApprove ? (
                    <Button
                      size="sm"
                      onClick={() => setDeciding({ kind: 'decline', request: r })}
                      disabled={!online}
                      aria-label={`Decline ${r.fullName}'s leave`}
                    >
                      Decline
                    </Button>
                  ) : null}
                  {r.canCancel ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeciding({ kind: 'cancel', request: r })}
                      disabled={!online}
                      aria-label={`Cancel leave for ${r.fullName}`}
                    >
                      Cancel leave
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {data ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={data.total}
          onPage={(next) => onSearch({ ...search, page: next })}
        />
      ) : null}
      {entering ? (
        <EnterDialog
          propertyId={propertyId}
          today={today}
          onClose={() => setEntering(false)}
          onSaved={refresh}
        />
      ) : null}
      {rules ? (
        <EntitlementsDialog propertyId={propertyId} onClose={() => setRules(false)} />
      ) : null}
      <DecideDialog deciding={deciding} onClose={() => setDeciding(undefined)} onSaved={refresh} />
    </div>
  )
}

// "Entered by Grace Akpan · approved by Yetunde Ogunleye", "… · declined by Tunde Bello: no cover"
function whoWords(r: LeaveRequest): string {
  const entered = `Entered by ${r.enteredByName}`
  if (r.status === 'pending' || !r.decidedByName) return entered
  const how = r.selfApproved ? 'self-approved by' : `${r.status} by`
  const why = r.decisionReason ? `: ${r.decisionReason}` : ''
  return `${entered} · ${how} ${r.decidedByName}${why}`
}

function EnterDialog({
  propertyId,
  today,
  onClose,
  onSaved,
}: {
  propertyId: string
  today: string
  onClose: () => void
  onSaved: () => void
}) {
  const formId = useId()
  const staff = useQuery(orpc.leave.staff.queryOptions({ input: { propertyId } }))
  const [employeeId, setEmployeeId] = useState('')
  const [type, setType] = useState<LeaveType>('annual')
  const [firstDay, setFirstDay] = useState(today)
  const [lastDay, setLastDay] = useState(today)
  const [note, setNote] = useState('')
  const [key] = useState(() => newId())
  const [problems, setProblems] = useState<Record<string, string>>({})
  const year = Number(firstDay.slice(0, 4))
  const balances = useQuery({
    ...orpc.leave.balances.queryOptions({ input: { employeeId, year } }),
    enabled: Boolean(employeeId) && year > 2000,
  })
  const balance = balances.data?.balances.find((b) => b.type === type)
  const enter = useMutation({
    mutationFn: (input: Parameters<typeof api.leave.enter>[0]) => api.leave.enter(input),
    onSuccess: (r) => {
      toast.success(
        r.status === 'approved'
          ? `${r.fullName}'s leave entered and approved`
          : `${r.fullName}'s leave entered. It waits for HR or the GM.`,
      )
      onSaved()
      onClose()
    },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = { propertyId, employeeId, type, firstDay, lastDay, note, idempotencyKey: key }
    const parsed = enterLeaveSchema.safeParse(input)
    if (!parsed.success || !employeeId) {
      const found: Record<string, string> = {}
      if (!employeeId) found.employeeId = 'Pick who the leave is for.'
      for (const issue of parsed.error?.issues ?? []) found[issue.path.join('.')] ??= issue.message
      setProblems(found)
      return
    }
    setProblems({})
    enter.mutate(parsed.data)
  }
  const days = lastDay >= firstDay ? leaveDays(firstDay, lastDay) : 0
  return (
    <Dialog
      open
      onClose={() => {
        if (!enter.isPending) onClose()
      }}
      title="Enter leave"
      description="For a member of staff; HR or the GM approves it."
      footer={
        <>
          <Button onClick={onClose} disabled={enter.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={enter.isPending}>
            Enter leave
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="rs-page">
        <SelectField
          label="Staff"
          value={employeeId}
          placeholder={staff.isPending ? 'Loading staff…' : 'Pick a person'}
          options={(staff.data?.items ?? []).map((p) => ({
            value: p.id,
            label: `${p.fullName} · ${p.jobTitle}`,
          }))}
          error={problems.employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
        />
        <SelectField
          label="Type"
          value={type}
          options={LEAVE_TYPES.map((t) => ({ value: t, label: LEAVE_TYPE_LABELS[t] }))}
          onChange={(event) => setType(event.target.value as LeaveType)}
        />
        <div className="rs-times">
          <Field
            label="First day"
            type="date"
            value={firstDay}
            error={problems.firstDay}
            onChange={(event) => {
              const next = event.target.value
              if (!next) return
              setFirstDay(next)
              if (lastDay < next) setLastDay(next)
            }}
          />
          <Field
            label="Last day"
            type="date"
            value={lastDay}
            min={firstDay}
            error={problems.lastDay}
            onChange={(event) => {
              if (event.target.value) setLastDay(event.target.value)
            }}
          />
        </div>
        <p className="rs-note" aria-live="polite">
          <CalendarCheck aria-hidden="true" />
          <span>
            {days > 0 ? `${dayWords(days)}, every day from the first to the last. ` : ''}
            {type === 'unpaid'
              ? "Unpaid: the days' pay comes off the next payroll run."
              : balance
                ? `${dayWords(Math.max(0, balance.left))} of ${LEAVE_TYPE_LABELS[type].toLowerCase()} left in ${year}${balance.pending ? `, ${balance.pending} waiting` : ''}.`
                : employeeId
                  ? 'Checking what is left…'
                  : 'Pick a person to see what they have left.'}
          </span>
        </p>
        <Field
          label="Note (optional)"
          value={note}
          maxLength={200}
          hint="For HR, e.g. a doctor's note seen."
          error={problems.note}
          onChange={(event) => setNote(event.target.value)}
        />
        {enter.error ? <p className="rs-note is-rose">{problemMessage(enter.error)}</p> : null}
      </form>
    </Dialog>
  )
}

function DecideDialog({
  deciding,
  onClose,
  onSaved,
}: {
  deciding: Deciding | undefined
  onClose: () => void
  onSaved: () => void
}) {
  const decide = useMutation({
    mutationFn: (reason: string) => {
      const r = deciding?.request
      const input = { requestId: r?.id ?? '', version: r?.version ?? 0, reason }
      return deciding?.kind === 'decline' ? api.leave.decline(input) : api.leave.cancel(input)
    },
    onSuccess: (r) => {
      toast.success(
        `${r.fullName}'s leave ${deciding?.kind === 'decline' ? 'declined' : 'cancelled'}`,
      )
      onSaved()
      close()
    },
  })
  function close() {
    decide.reset()
    onClose()
  }
  const r = deciding?.request
  const declining = deciding?.kind === 'decline'
  return (
    <ReasonDialog
      open={Boolean(deciding)}
      title={r ? `${declining ? 'Decline' : 'Cancel'} ${r.fullName}'s leave` : 'Leave'}
      description={
        r ? `${LEAVE_TYPE_LABELS[r.type]} · ${leaveSpanWords(r.firstDay, r.lastDay)}` : ''
      }
      label="Reason"
      hint={
        declining
          ? 'Recorded with your name; the person who entered it sees it.'
          : 'Recorded with your name. Shifts taken off the roster stay off; roster them again if needed.'
      }
      maxLength={200}
      confirmLabel={declining ? 'Decline leave' : 'Cancel leave'}
      destructive
      pending={decide.isPending}
      error={decide.error ? problemMessage(decide.error) : undefined}
      onConfirm={(reason) => decide.mutate(reason)}
      onClose={close}
    />
  )
}
