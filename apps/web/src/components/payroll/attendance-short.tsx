// D34 (stage-6 test fixes): Prepare or Recalculate stopped because the days worked cover far fewer
// days than rostered (or than the days so far this month), so service charge would be shared on
// incomplete attendance. The warning says by how much and who is furthest short; the person checks
// Attendance first, or goes on with a reason (recorded on the run's audit trail).
// Round 2 D34: the same warning sits in the run's Checks whenever its figures are short (a draft
// prepared before the check too), names the people, links to Attendance, and Send for approval
// waits until it is acknowledged with a reason (the server refuses it otherwise).

import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { PayrollAttendanceWarning, PayrollRunDetail } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { api } from '@/lib/api'
import { errorCode, errorData, problemMessage } from '@/lib/errors'
import { useRunSaved } from './use-run-saved'

export type AttendanceShort = {
  message: string
  fromAttendance: boolean
  peopleShort: number
  people: { name: string; days: string; expected: string }[]
}

// The warning from an ATTENDANCE_SHORT (or ATTENDANCE_NOT_ACKNOWLEDGED) error, or null for any
// other error.
export function attendanceShortOf(error: unknown): AttendanceShort | null {
  const code = errorCode(error)
  if (code !== 'ATTENDANCE_SHORT' && code !== 'ATTENDANCE_NOT_ACKNOWLEDGED') return null
  const data = errorData(error)
  const people = data.people
  const listed = Array.isArray(people)
    ? people.flatMap((p) =>
        p && typeof p === 'object' && 'name' in p && 'days' in p && 'expected' in p
          ? [{ name: String(p.name), days: String(p.days), expected: String(p.expected) }]
          : [],
      )
    : []
  return {
    message: problemMessage(error),
    fromAttendance: data.fromAttendance === true,
    peopleShort: typeof data.peopleShort === 'number' ? data.peopleShort : listed.length,
    people: listed,
  }
}

// "Chiamaka Eze · 1 day of 8 days", the first ten, then "and 3 more".
export function PeopleShort({ short }: { short: Pick<AttendanceShort, 'people' | 'peopleShort'> }) {
  if (short.people.length === 0) return null
  const more = short.peopleShort - short.people.length
  return (
    <ul className="flex flex-col gap-1 rounded-md bg-surface-2 px-4 py-3 text-sm">
      {short.people.map((p) => (
        <li key={p.name} className="num flex justify-between gap-3">
          <span className="min-w-0 break-words">{p.name}</span>
          <span className="shrink-0 text-text-2">{`${p.days} of ${p.expected}`}</span>
        </li>
      ))}
      {more > 0 ? <li className="text-text-2">and {more} more</li> : null}
    </ul>
  )
}

const AttendanceLink = () => (
  <Link to="/attendance" className="inline-flex min-h-11 items-center text-pri-ink hover:underline">
    Open Attendance
  </Link>
)

type Props = {
  short: AttendanceShort
  // "Prepare December" or "Acknowledge and recalculate".
  confirmLabel: string
  pending: boolean
  error?: string | undefined
  onConfirm: (reason: string) => void
  onClose: () => void
}

export function AttendanceShortDialog({
  short,
  confirmLabel,
  pending,
  error,
  onConfirm,
  onClose,
}: Props) {
  return (
    <ReasonDialog
      open
      title="Attendance looks incomplete"
      description={short.message}
      label="Why share service charge on these days?"
      hint="Recorded with your name on the run's history."
      confirmLabel={confirmLabel}
      pending={pending}
      error={error}
      maxLength={200}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <PeopleShort short={short} />
      {short.fromAttendance ? <AttendanceLink /> : null}
    </ReasonDialog>
  )
}

// The run's Checks line for the warning: who is short, a link to Attendance, and Acknowledge
// (which recalculates with the reason, so the shares and the acknowledgement are of one moment).
export function AttendanceCheck({
  run,
  warning,
}: {
  run: PayrollRunDetail
  warning: PayrollAttendanceWarning
}) {
  const saved = useRunSaved()
  const [open, setOpen] = useState(false)
  const acknowledge = useMutation({
    mutationFn: (attendanceReason: string) =>
      api.payrollRuns.recalculate({ runId: run.id, version: run.version, attendanceReason }),
    onSuccess: () => {
      setOpen(false)
      saved()
      toast.success('Attendance warning acknowledged')
    },
  })
  const ack = warning.acknowledged
  return (
    <li className="flex flex-col gap-2 px-5 py-3">
      <span className={ack ? 'text-text-2' : 'text-am'}>
        {ack
          ? `Attendance looks incomplete: ${warning.counted} of ${warning.expected} days. Acknowledged by ${ack.byName}: “${ack.reason}”`
          : `${warning.message} Sending for approval waits until this is acknowledged.`}
      </span>
      {ack ? null : <PeopleShort short={warning} />}
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {warning.fromAttendance ? <AttendanceLink /> : null}
        {!ack && run.can.change ? (
          <Button className="max-lg:h-11" onClick={() => setOpen(true)}>
            Acknowledge
          </Button>
        ) : null}
      </span>
      {open ? (
        <AttendanceShortDialog
          short={warning}
          confirmLabel="Acknowledge and recalculate"
          pending={acknowledge.isPending}
          error={acknowledge.error ? problemMessage(acknowledge.error) : undefined}
          onConfirm={(reason) => acknowledge.mutate(reason)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </li>
  )
}
