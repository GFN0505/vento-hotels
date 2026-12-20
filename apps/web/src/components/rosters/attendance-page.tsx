// Attendance (design #44 Attendance; spec: stage-5-rosters.md, "User flow" 6–7): one day at one
// hotel, everyone rostered or who clocked in, with their shift, clock-in and out and whether they
// were on time, late, absent, not rostered or still to come. Late and absent first. HR and the GM
// correct a day with a reason (never their own), which shows on the owner's report.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ATTENDANCE_REASON_MIN,
  type AttendanceRow,
  type AttendanceShow,
  addDays,
  attendanceWords,
  calendarDateIn,
  formatRateDate,
  LEAVE_TYPE_LABELS,
  ROSTER_READERS,
  rosterDepartmentLabel,
} from '@vento/shared'
import { CalendarRange, Clock, TriangleAlert, UserCheck, UserX, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { Pagination } from '@/components/ui/pagination'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { Segmented } from '@/components/ui/segmented'
import { StatTile } from '@/components/ui/stat-tile'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import './rosters.css'

export type AttendanceSearch = {
  date?: string | undefined
  show?: AttendanceShow | undefined
  page?: number | undefined
}

const PAGE_SIZE = 50
const SHOW_OPTIONS: { value: AttendanceShow | 'all'; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'late', label: 'Late' },
  { value: 'absent', label: 'Absent' },
  { value: 'on_duty', label: 'On duty' },
  { value: 'not_rostered', label: 'Not rostered' },
  { value: 'on_leave', label: 'On leave' },
]

const TONES = {
  on_time: 'emerald',
  late: 'amber',
  absent: 'rose',
  not_rostered: 'blue',
  due: 'slate',
  on_leave: 'blue',
} as const

type Props = { search: AttendanceSearch; onSearch: (next: AttendanceSearch) => void }

export function AttendancePage({ search, onSearch }: Props) {
  useScopedTitle('Attendance')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <RowsSkeleton rows={6} label="Loading attendance" />
  if (!ROSTER_READERS.some((p) => me.can(p))) {
    return <NoAccess what="attendance" ask="HR, the GM and heads of department see attendance." />
  }
  if (scope.kind === 'all') {
    return (
      <div className="rs-page">
        <PageHeader title="Attendance" scope="pick" />
        <PickHotel title="Attendance is per hotel. Pick a hotel." />
      </div>
    )
  }
  const today = calendarDateIn(scope.hotel.timeZone)
  const date = search.date && search.date <= today ? search.date : today
  return (
    <HotelAttendance
      key={scope.hotel.id}
      propertyId={scope.hotel.id}
      hotelName={scope.hotel.name}
      today={today}
      date={date}
      search={search}
      onSearch={onSearch}
    />
  )
}

function HotelAttendance({
  propertyId,
  hotelName,
  today,
  date,
  search,
  onSearch,
}: {
  propertyId: string
  hotelName: string
  today: string
  date: string
  search: AttendanceSearch
  onSearch: (next: AttendanceSearch) => void
}) {
  const online = useOnline()
  const page = search.page ?? 1
  const list = useQuery({
    ...orpc.attendance.day.queryOptions({
      input: {
        propertyId,
        date,
        page,
        pageSize: PAGE_SIZE,
        ...(search.show ? { show: search.show } : {}),
      },
    }),
    placeholderData: keepPreviousData,
    refetchInterval: date === today ? 60_000 : false,
  })
  const [correcting, setCorrecting] = useState<AttendanceRow>()
  const data = list.data
  const summary = data?.summary
  const setDate = (next: string) => onSearch({ ...search, date: next, page: undefined })

  return (
    <div className="rs-page">
      <PageHeader
        title="Attendance"
        description={`${hotelName} · ${formatRateDate(date, true)}${data ? ` · late after ${data.graceMinutes} minutes` : ''}`}
        actions={
          <Link to="/roster" className="rs-link">
            <CalendarRange aria-hidden="true" />
            Open roster
          </Link>
        }
      />
      <div className="rs-tools">
        <Field
          label="Day"
          type="date"
          value={date}
          max={today}
          onChange={(event) => {
            if (event.target.value) setDate(event.target.value)
          }}
        />
        <Button onClick={() => setDate(addDays(date, -1))}>Previous day</Button>
        {date !== today ? <Button onClick={() => setDate(today)}>Today</Button> : null}
      </div>
      {!online ? (
        <p className="rs-note is-amber">
          <WifiOff aria-hidden="true" />
          <span>Offline. Clock-ins from devices arrive when they sync.</span>
        </p>
      ) : null}
      <div className="rs-tiles">
        <StatTile
          icon={CalendarRange}
          label="Rostered"
          value={summary?.rostered}
          context={summary ? `${summary.clockedIn} clocked in` : undefined}
        />
        <StatTile
          icon={Clock}
          tone="amber"
          label="Late"
          value={summary?.late}
          context={data ? `over ${data.graceMinutes} minutes` : undefined}
        />
        <StatTile
          icon={UserX}
          tone="slate"
          label="Absent"
          value={summary?.absent}
          context={summary?.onLeave ? `${summary.onLeave} on leave` : 'not clocked in'}
        />
        <StatTile
          icon={UserCheck}
          tone="emerald"
          label="On duty"
          value={summary?.onDuty}
          context={summary?.notRostered ? `${summary.notRostered} not rostered` : 'now'}
        />
      </div>
      <Segmented
        label="Show"
        hideLabel
        value={search.show ?? 'all'}
        options={SHOW_OPTIONS}
        onChange={(value) =>
          onSearch({ ...search, show: value === 'all' ? undefined : value, page: undefined })
        }
      />
      <Card>
        {list.isPending ? (
          <RowsSkeleton rows={6} label="Loading attendance" />
        ) : !data ? (
          <div className="rs-section">
            <p className="rs-strong">Couldn't load attendance.</p>
            <LoadError onRetry={() => list.refetch()} retrying={list.isFetching} />
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={CalendarRange} tone="brand">
            {search.show
              ? 'No one here for this filter.'
              : 'No one rostered or clocked in this day. Publish a roster and clock-ins are checked against it.'}
          </EmptyState>
        ) : (
          <ul className="rs-list">
            <li className="rs-att rs-att-head" aria-hidden="true">
              <span>Staff</span>
              <span>Rostered</span>
              <span>In</span>
              <span>Out</span>
              <span>Status</span>
              <span />
            </li>
            {data.items.map((row) => (
              <Row key={row.employeeId} row={row} onCorrect={() => setCorrecting(row)} />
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
      <CorrectDialog
        row={correcting}
        propertyId={propertyId}
        date={date}
        onClose={() => setCorrecting(undefined)}
        onSaved={() => void list.refetch()}
      />
    </div>
  )
}

function Row({ row, onCorrect }: { row: AttendanceRow; onCorrect: () => void }) {
  return (
    <li className="rs-att">
      <span>
        <span className="rs-person-name">{row.fullName}</span>
        <span className="rs-person-job">
          {rosterDepartmentLabel(row.department)} · {row.staffNumber}
        </span>
        {row.corrected ? (
          <span className="rs-corrected">
            Corrected by {row.corrected.byName}: {row.corrected.reason}
          </span>
        ) : null}
      </span>
      <span className="rs-att-times">
        <span>
          <span className="rs-visually-hidden">Rostered </span>
          {row.rostered ?? (row.leaveType ? 'On leave' : 'Not rostered')}
        </span>
        <span>
          <span className="rs-visually-hidden">Clocked in </span>
          {row.clockIn ?? '–'}
        </span>
        <span>
          <span className="rs-visually-hidden">Clocked out </span>
          {row.clockOut ?? (row.onDuty ? 'on duty' : '–')}
        </span>
      </span>
      <span className="rs-att-status">
        <StatusBadge tone={TONES[row.status]}>
          {row.leaveType ? LEAVE_TYPE_LABELS[row.leaveType] : attendanceWords(row)}
        </StatusBadge>
        {row.leaveType && row.clockIn ? (
          // Clocked in on a day of approved leave: HR cancels the leave or corrects the day.
          <StatusBadge tone="amber">On leave · clocked in</StatusBadge>
        ) : null}
        {row.offline ? <StatusBadge tone="slate">Offline</StatusBadge> : null}
        {row.syncedLate ? <StatusBadge tone="amber">Synced late</StatusBadge> : null}
      </span>
      <span className="rs-att-actions">
        {row.canCorrect ? (
          <Button size="sm" onClick={onCorrect} aria-label={`Correct ${row.fullName}'s day`}>
            Correct
          </Button>
        ) : null}
      </span>
    </li>
  )
}

function CorrectDialog({
  row,
  propertyId,
  date,
  onClose,
  onSaved,
}: {
  row: AttendanceRow | undefined
  propertyId: string
  date: string
  onClose: () => void
  onSaved: () => void
}) {
  const [clockIn, setClockIn] = useState('')
  const [clockOut, setClockOut] = useState('')
  const [opened, setOpened] = useState<string>()
  // Fill the times from the row each time a new one opens.
  if (row && opened !== row.employeeId) {
    setOpened(row.employeeId)
    setClockIn(row.clockIn ?? '')
    setClockOut(row.clockOut ?? '')
  }
  const correct = useMutation({
    mutationFn: (reason: string) =>
      api.attendance.correct({
        propertyId,
        employeeId: row?.employeeId ?? '',
        date,
        clockIn,
        clockOut,
        reason,
      }),
    onSuccess: () => {
      toast.success(`${row?.fullName ?? 'Attendance'} corrected`)
      onSaved()
      close()
    },
  })
  function close() {
    correct.reset()
    setOpened(undefined)
    onClose()
  }
  const needsIn = clockOut !== '' && clockIn === ''
  return (
    <ReasonDialog
      open={Boolean(row)}
      title={row ? `Correct ${row.fullName}` : 'Correct attendance'}
      description={`${formatRateDate(date, true)}${row?.rostered ? ` · rostered ${row.rostered}` : ''}`}
      label="Reason"
      hint={`At least ${ATTENDANCE_REASON_MIN} characters. Recorded with your name and shown on the owner's report.`}
      maxLength={200}
      confirmLabel="Save correction"
      pending={correct.isPending}
      error={correct.error ? problemMessage(correct.error) : undefined}
      onConfirm={(reason) => {
        if (!needsIn) correct.mutate(reason)
      }}
      onClose={close}
    >
      <div className="rs-times">
        <Field
          label="Clocked in"
          type="time"
          value={clockIn}
          error={needsIn ? 'Add the clock-in time too.' : undefined}
          onChange={(event) => setClockIn(event.target.value)}
        />
        <Field
          label="Clocked out"
          type="time"
          value={clockOut}
          hint="Leave empty if still on duty."
          onChange={(event) => setClockOut(event.target.value)}
        />
      </div>
      <p className="rs-note">
        <TriangleAlert aria-hidden="true" />
        <span>
          The clock times stay in the history; this correction is what attendance and pay use.
        </span>
      </p>
    </ReasonDialog>
  )
}
