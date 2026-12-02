// "Assign to" in the board's selection bar (design #12 HKBoard; spec: stage-2-assign-rooms.md): pick
// an attendant (or Nobody) and assign the selected rooms in one go. Needs a connection.
import type { Board } from '@vento/shared'
import { UserRoundCheck } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useOnline } from '@/offline/connection'
import { assignTargets, roomsWord, type ShownRoom } from './board-model'

const NOBODY = 'nobody'

export function AssignControls({
  board,
  rooms,
  selected,
  onAssign,
}: {
  board: Board
  rooms: readonly ShownRoom[]
  selected: ReadonlySet<string>
  onAssign: (roomIds: string[], attendantId: string | null) => Promise<boolean>
}) {
  const online = useOnline()
  const id = useId()
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const offered = board.attendants.filter((person) => person.works)
  const attendantId = choice === NOBODY ? null : choice || undefined
  const { change, started } =
    attendantId === undefined
      ? { change: [], started: [] }
      : assignTargets(rooms, selected, attendantId)
  const verb = attendantId === null ? 'Unassign' : 'Assign'
  const hint = !online
    ? 'Assigning needs a connection.'
    : started.length
      ? `${started.map((r) => r.number).join(', ')} already started: left as they are.`
      : null

  if (!offered.length) {
    return (
      <span className="text-sm text-text-2 max-sm:basis-full">
        No room attendants at {board.hotel.name} yet.
      </span>
    )
  }
  return (
    <span className="flex flex-wrap items-center gap-2 max-sm:basis-full">
      <label htmlFor={id} className="text-sm font-medium text-text-2">
        Assign to
      </label>
      <select
        id={id}
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
        className="h-11 min-w-0 max-w-full rounded-sm border border-input bg-surface px-2 text-[16px] text-text focus:border-ring focus-visible:outline-none focus:ring-3 focus:ring-pri-line lg:h-8 lg:text-sm max-sm:grow"
      >
        <option value="">Choose an attendant</option>
        {offered.map((person) => (
          <option key={person.id} value={person.id}>
            {`${person.name} · ${person.rooms ? `${roomsWord(person.rooms)}, ${person.credits} credits` : 'no rooms yet'}`}
          </option>
        ))}
        <option value={NOBODY}>Nobody (unassign)</option>
      </select>
      <Button
        size="sm"
        variant="primary"
        className="max-lg:h-11"
        disabled={!online || busy || !change.length}
        loading={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onAssign(
              change.map((r) => r.id),
              attendantId ?? null,
            )
          } finally {
            setBusy(false)
          }
        }}
      >
        <UserRoundCheck className="size-4" aria-hidden="true" />
        {verb} {change.length ? roomsWord(change.length) : 'rooms'}
      </Button>
      {hint ? (
        <span role="status" className="text-sm text-text-2 max-sm:basis-full">
          {hint}
        </span>
      ) : null}
    </span>
  )
}
