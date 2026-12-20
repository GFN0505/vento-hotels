// Roster (design #16; spec: stage-5-rosters.md, "User flow" 1–3): a department's week at one hotel,
// staff down the side and Monday to Sunday across, each day Off or a shift picked in place. Save
// keeps a draft; Publish to staff makes it the week clock-ins are checked against. Changes after
// publishing save the same way and are recorded, each one, in the audit trail. Copy last week fills
// an empty week. Shift times and the late grace sit behind Shift times, for HR and the GM.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addDays,
  calendarDateIn,
  dayLabel,
  formatRateDate,
  LEAVE_TYPE_LABELS,
  LEDGER_DEPARTMENTS,
  type LedgerDepartment,
  ROSTER_READERS,
  type RosterCell,
  type RosterView,
  rosterCoverOf,
  rosterDepartmentLabel,
  SHIFT_KINDS,
  SHIFT_LABELS,
  type ShiftKind,
  shiftShort,
  weekStartOf,
} from '@vento/shared'
import { ChevronLeft, ChevronRight, CircleCheck, Clock3, Copy, Info, WifiOff } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { initials } from '@/lib/team'
import { useOnline } from '@/offline/connection'
import { ShiftTimesDialog } from './shift-times-dialog'
import './rosters.css'

export type RosterSearch = { week?: string | undefined; department?: string | undefined }

// Utilities is a cost line, not a team.
const DEPARTMENTS = LEDGER_DEPARTMENTS.filter((d) => d !== 'utilities')
const asDepartment = (value: string | undefined): LedgerDepartment =>
  DEPARTMENTS.find((d) => d === value) ?? 'rooms'

type Props = { search: RosterSearch; onSearch: (next: RosterSearch) => void }

export function RosterPage({ search, onSearch }: Props) {
  useScopedTitle('Roster')
  const me = useMe()
  const { scope } = useProperty()
  if (me.isPending || !scope) return <RowsSkeleton rows={6} label="Loading the roster" />
  if (!ROSTER_READERS.some((p) => me.can(p))) {
    return (
      <NoAccess
        what="rosters"
        ask="Heads of department, HR and the GM draft rosters. Ask them for this week's."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="rs-page">
        <PageHeader title="Roster" scope="pick" />
        <PickHotel title="Rosters are per hotel. Pick a hotel." />
      </div>
    )
  }
  const hotel = scope.hotel
  const week =
    search.week && weekStartOf(search.week) === search.week
      ? search.week
      : weekStartOf(calendarDateIn(hotel.timeZone))
  return (
    <HotelRoster
      key={hotel.id}
      propertyId={hotel.id}
      hotelName={hotel.name}
      today={calendarDateIn(hotel.timeZone)}
      week={week}
      department={asDepartment(search.department)}
      onSearch={(next) => onSearch({ ...search, ...next })}
    />
  )
}

type HotelProps = {
  propertyId: string
  hotelName: string
  today: string
  week: string
  department: LedgerDepartment
  onSearch: (next: RosterSearch) => void
}

function HotelRoster({ propertyId, hotelName, today, week, department, onSearch }: HotelProps) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const input = { propertyId, department, weekStart: week }
  const roster = useQuery({
    ...orpc.rosters.get.queryOptions({ input }),
    placeholderData: keepPreviousData,
  })
  const settings = useQuery(orpc.rosters.settings.queryOptions({ input: { propertyId } }))
  const [timesOpen, setTimesOpen] = useState(false)
  const data = roster.data
  // The week as it's being edited; reset whenever Vento sends the roster.
  const [cells, setCells] = useState<RosterCell[]>([])
  useEffect(() => {
    if (data) setCells(data.cells)
  }, [data])
  const dirty = useMemo(() => (data ? !sameCells(cells, data.cells) : false), [cells, data])

  const show = (view: RosterView) =>
    queryClient.setQueryData(orpc.rosters.get.queryKey({ input }), view)
  const onError = (error: unknown) => {
    if (errorCode(error) === 'ROSTER_CHANGED') void roster.refetch()
    toast.error(problemMessage(error))
  }
  const save = useMutation({
    mutationFn: () => api.rosters.save({ ...input, version: data?.roster?.version ?? null, cells }),
    onSuccess: (view) => {
      show(view)
      toast.success(
        view.roster?.status === 'published'
          ? 'Changes saved. Staff see the new shifts.'
          : 'Draft saved',
      )
    },
    onError,
  })
  const publish = useMutation({
    mutationFn: async () => {
      // Unsaved changes go first, then the week is published as saved.
      const saved = dirty
        ? await api.rosters.save({ ...input, version: data?.roster?.version ?? null, cells })
        : data
      if (!saved?.roster) throw new Error('Add at least one shift before publishing.')
      return api.rosters.publish({ rosterId: saved.roster.id, version: saved.roster.version })
    },
    onSuccess: (view) => {
      show(view)
      toast.success(`Published. Clock-ins are checked against this week.`)
    },
    onError,
  })
  const copy = useMutation({
    mutationFn: () => api.rosters.copyLastWeek(input),
    onSuccess: (view) => {
      show(view)
      toast.success("Last week's shifts copied. Check them, then publish.")
    },
    onError,
  })
  const busy = save.isPending || publish.isPending || copy.isPending
  const editable = Boolean(data?.canEdit) && online && !busy
  const status = data?.roster?.status
  const shifts = data?.shifts ?? settings.data?.shifts

  return (
    <div className="rs-page">
      <PageHeader
        title={`Roster · ${rosterDepartmentLabel(department)}`}
        badge={
          status === 'published' ? (
            <StatusBadge tone="emerald">Published</StatusBadge>
          ) : status === 'draft' ? (
            <StatusBadge tone="amber">Draft</StatusBadge>
          ) : null
        }
        description={[
          hotelName,
          `week of ${formatRateDate(week, true)}`,
          shifts
            ? SHIFT_KINDS.map((k) => `${SHIFT_LABELS[k]} ${shiftShort(shifts[k])}`).join(' · ')
            : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {settings.data?.canEdit ? (
              <Button size="lg" onClick={() => setTimesOpen(true)} disabled={!online}>
                <Clock3 aria-hidden="true" />
                Shift times
              </Button>
            ) : null}
            {data?.canEdit && data.cells.length === 0 && data.lastWeekHasShifts ? (
              <Button
                size="lg"
                onClick={() => copy.mutate()}
                loading={copy.isPending}
                disabled={!editable || cells.length > 0}
              >
                <Copy aria-hidden="true" />
                Copy last week
              </Button>
            ) : null}
            {data?.canEdit && (status !== 'published' || dirty) ? (
              <Button
                variant="primary"
                size="lg"
                onClick={() => publish.mutate()}
                loading={publish.isPending}
                disabled={!editable || cells.length === 0}
              >
                <CircleCheck aria-hidden="true" />
                {status === 'published' ? 'Publish changes' : 'Publish to staff'}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="rs-tools">
        <SelectField
          label="Department"
          value={department}
          options={DEPARTMENTS.map((d) => ({ value: d, label: rosterDepartmentLabel(d) }))}
          onChange={(event) => onSearch({ department: event.target.value })}
        />
        <fieldset className="rs-week">
          <legend className="rs-visually-hidden">Week</legend>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Previous week"
            onClick={() => onSearch({ week: addDays(week, -7) })}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="rs-week-label rs-num" aria-live="polite">
            {dayLabel(week)} – {dayLabel(addDays(week, 6))}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Next week"
            onClick={() => onSearch({ week: addDays(week, 7) })}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          {week !== weekStartOf(today) ? (
            <Button onClick={() => onSearch({ week: weekStartOf(today) })}>This week</Button>
          ) : null}
        </fieldset>
      </div>
      {!online ? (
        <p className="rs-note is-amber">
          <WifiOff aria-hidden="true" />
          <span>Offline. The roster shows as last loaded; changes need a connection.</span>
        </p>
      ) : null}
      {data?.roster?.status === 'published' ? (
        <p className="rs-note">
          <Info aria-hidden="true" />
          <span>
            Published
            {data.roster.publishedByName ? ` by ${data.roster.publishedByName}` : ''}
            {data.roster.publishedAt
              ? ` on ${formatRateDate(data.roster.publishedAt.slice(0, 10), false)}`
              : ''}
            .{' '}
            {data.roster.changesAfterPublish > 0
              ? `Changed ${data.roster.changesAfterPublish} ${data.roster.changesAfterPublish === 1 ? 'time' : 'times'} since; each change is in the audit trail.`
              : 'Changes from now on are recorded in the audit trail.'}
          </span>
        </p>
      ) : null}
      {roster.isPending ? (
        <RowsSkeleton rows={6} label="Loading the roster" />
      ) : !data ? (
        <div className="rs-note is-rose">
          <span className="rs-grow">Couldn't load the roster.</span>
          <LoadError onRetry={() => roster.refetch()} retrying={roster.isFetching} />
        </div>
      ) : data.employees.length === 0 ? (
        <div className="rs-note">
          <Info aria-hidden="true" />
          <span>
            No active staff in {rosterDepartmentLabel(department)} at {hotelName}. HR adds them on
            Employees, with this hotel and department.
          </span>
        </div>
      ) : (
        <WeekGrid
          view={data}
          cells={cells}
          today={today}
          editable={editable}
          onChange={(employeeId, date, shift) =>
            setCells((current) => setCell(current, employeeId, date, shift))
          }
        />
      )}
      {dirty ? (
        <section className="rs-bar" aria-label="Unsaved changes">
          <span className="rs-grow">
            {status === 'published'
              ? 'Unsaved changes to a published week. Saving records each one.'
              : 'Unsaved changes'}
          </span>
          <Button onClick={() => data && setCells(data.cells)} disabled={busy}>
            Undo changes
          </Button>
          <Button
            variant={status === 'published' ? 'primary' : 'default'}
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={!editable}
          >
            {status === 'published' ? 'Save changes' : 'Save draft'}
          </Button>
        </section>
      ) : null}
      {settings.data ? (
        <ShiftTimesDialog
          open={timesOpen}
          settings={settings.data}
          onClose={() => setTimesOpen(false)}
          onSaved={() => void roster.refetch()}
        />
      ) : null}
    </div>
  )
}

function WeekGrid({
  view,
  cells,
  today,
  editable,
  onChange,
}: {
  view: RosterView
  cells: readonly RosterCell[]
  today: string
  editable: boolean
  onChange: (employeeId: string, date: string, shift: ShiftKind | '') => void
}) {
  const at = useMemo(() => {
    const map = new Map<string, ShiftKind>()
    for (const cell of cells) map.set(`${cell.employeeId}|${cell.date}`, cell.shift)
    return map
  }, [cells])
  const saved = useMemo(() => {
    const map = new Map<string, ShiftKind>()
    for (const cell of view.cells) map.set(`${cell.employeeId}|${cell.date}`, cell.shift)
    return map
  }, [view.cells])
  const leave = useMemo(
    () => new Map(view.leave.map((l) => [`${l.employeeId}|${l.date}`, l.type])),
    [view.leave],
  )
  const cover = rosterCoverOf(cells, view.dates)
  return (
    <div className="rs-grid-wrap">
      <table className="rs-grid">
        <caption className="rs-visually-hidden">
          Shifts for the week of {formatRateDate(view.weekStart, true)}
        </caption>
        <thead>
          <tr>
            <th scope="col">Staff</th>
            {view.dates.map((date) => (
              <th
                key={date}
                scope="col"
                className={date === today ? 'is-today' : undefined}
                aria-current={date === today ? 'date' : undefined}
              >
                {dayLabel(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.employees.map((person) => (
            <tr key={person.id}>
              <th scope="row">
                <span className="rs-person">
                  <span className="rs-avatar" aria-hidden="true">
                    {initials(person.fullName)}
                  </span>
                  <span>
                    <span className="rs-person-name">{person.fullName}</span>
                    <span className="rs-person-job">{person.jobTitle}</span>
                  </span>
                </span>
              </th>
              {view.dates.map((date) => {
                const key = `${person.id}|${date}`
                const shift = at.get(key)
                const changed = shift !== saved.get(key)
                const away = leave.get(key)
                if (away) {
                  return (
                    <td key={date}>
                      <span className="rs-cell is-leave" title={LEAVE_TYPE_LABELS[away]}>
                        On leave
                        <span className="rs-visually-hidden"> ({LEAVE_TYPE_LABELS[away]})</span>
                      </span>
                    </td>
                  )
                }
                return (
                  <td key={date}>
                    <select
                      className={[
                        'rs-cell',
                        shift ? `is-${shift}` : '',
                        changed ? 'is-changed' : '',
                      ].join(' ')}
                      aria-label={`${person.fullName}, ${dayLabel(date)}`}
                      value={shift ?? ''}
                      disabled={!editable}
                      onChange={(event) =>
                        onChange(person.id, date, event.target.value as ShiftKind | '')
                      }
                    >
                      <option value="">Off</option>
                      {SHIFT_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {shiftShort(view.shifts[kind])}
                        </option>
                      ))}
                    </select>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              <span className="rs-cover">
                {SHIFT_KINDS.map((kind) => (
                  <span key={kind} className="rs-chip">
                    <i className={`rs-dot is-${kind}`} aria-hidden="true" />
                    {SHIFT_LABELS[kind]}
                  </span>
                ))}
              </span>
            </th>
            {cover.map((day) => (
              <td key={day.date}>
                <span className="rs-cover">
                  {SHIFT_KINDS.map((kind) => (
                    <span key={kind}>
                      <span className="rs-visually-hidden">{SHIFT_LABELS[kind]} </span>
                      {day[kind]}
                    </span>
                  ))}
                </span>
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function setCell(
  cells: readonly RosterCell[],
  employeeId: string,
  date: string,
  shift: ShiftKind | '',
): RosterCell[] {
  const rest = cells.filter((c) => !(c.employeeId === employeeId && c.date === date))
  return shift ? [...rest, { employeeId, date, shift }] : rest
}

function sameCells(a: readonly RosterCell[], b: readonly RosterCell[]): boolean {
  if (a.length !== b.length) return false
  const key = (c: RosterCell) => `${c.employeeId}|${c.date}|${c.shift}`
  const set = new Set(b.map(key))
  return a.every((c) => set.has(key(c)))
}
