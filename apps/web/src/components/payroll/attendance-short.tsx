// D34 (stage-6 test fixes): Prepare or Recalculate stopped because the days worked cover far fewer
// days than rostered (or than the days so far this month), so service charge would be shared on
// incomplete attendance. The warning says by how much and who is furthest short; the person checks
// Attendance first, or goes on with a reason (recorded on the run's audit trail).

import { ReasonDialog } from '@/components/ui/reason-dialog'
import { errorCode, errorData, problemMessage } from '@/lib/errors'

export type AttendanceShort = {
  message: string
  people: { name: string; days: string; expected: string }[]
}

// The warning from an ATTENDANCE_SHORT error, or null for any other error.
export function attendanceShortOf(error: unknown): AttendanceShort | null {
  if (errorCode(error) !== 'ATTENDANCE_SHORT') return null
  const people = errorData(error).people
  return {
    message: problemMessage(error),
    people: Array.isArray(people)
      ? people.flatMap((p) =>
          p && typeof p === 'object' && 'name' in p && 'days' in p && 'expected' in p
            ? [{ name: String(p.name), days: String(p.days), expected: String(p.expected) }]
            : [],
        )
      : [],
  }
}

type Props = {
  short: AttendanceShort
  // "Prepare December" or "Recalculate".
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
      {short.people.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-md bg-surface-2 px-4 py-3 text-sm">
          {short.people.map((p) => (
            <li key={p.name} className="num flex justify-between gap-3">
              <span className="min-w-0 break-words">{p.name}</span>
              <span className="shrink-0 text-text-2">{`${p.days} of ${p.expected}`}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </ReasonDialog>
  )
}
