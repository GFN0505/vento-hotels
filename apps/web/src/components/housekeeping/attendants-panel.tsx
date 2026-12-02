// "Attendants on shift" beside the board (design #12 HKBoard; spec: stage-2-assign-rooms.md): each
// attendant at the hotel with their rooms, credits, floors and how many are done this shift. Tapping
// one shows only their rooms; tapping again shows everyone's.

import { Link } from '@tanstack/react-router'
import type { Board } from '@vento/shared'
import { cn } from '@/lib/cn'
import { attendantLine } from './board-model'

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((part) => part.slice(0, 1))
    .slice(0, 2)
    .join('')
    .toUpperCase()

export function AttendantsPanel({
  board,
  active,
  canManagePeople,
  onPick,
}: {
  board: Board
  active: string | undefined
  canManagePeople: boolean
  onPick: (attendantId: string | undefined) => void
}) {
  const people = board.attendants
  const withRooms = people.filter((person) => person.rooms > 0).length
  return (
    <section
      aria-labelledby="attendants-title"
      className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface p-3.5 shadow-card"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="attendants-title" className="font-semibold">
          Attendants on shift
        </h2>
        {people.length ? (
          <span className="num text-sm text-text-3">
            {withRooms} of {people.length} with rooms
          </span>
        ) : null}
      </div>
      {people.length === 0 ? (
        <p className="text-sm text-text-2">
          No room attendants at {board.hotel.name} yet.{' '}
          {canManagePeople ? (
            <Link to="/settings/members" className="font-medium text-pri-ink underline">
              Add one in Members and roles.
            </Link>
          ) : (
            'Ask your GM to add one.'
          )}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {people.map((person) => {
            const picked = active === person.id
            const share = person.rooms ? Math.round((person.done / person.rooms) * 100) : 0
            return (
              <li key={person.id}>
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onPick(picked ? undefined : person.id)}
                  className={cn(
                    'flex min-h-12 w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand',
                    picked && 'bg-pri-soft hover:bg-pri-soft',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-9 flex-none place-items-center rounded-full text-[13px] font-semibold',
                      person.rooms ? 'bg-pri-soft text-pri-ink' : 'bg-surface-2 text-text-3',
                    )}
                  >
                    {initials(person.name)}
                  </span>
                  <span className="flex min-w-0 grow flex-col">
                    <span className="truncate font-medium">
                      {person.name}
                      {person.works ? '' : ' (no longer here)'}
                    </span>
                    <span className="num text-sm text-text-2">{attendantLine(person)}</span>
                    {person.rooms ? (
                      <span
                        aria-hidden="true"
                        className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2"
                      >
                        <span
                          className="block h-full rounded-full bg-em-dot"
                          style={{ width: `${share}%` }}
                        />
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
