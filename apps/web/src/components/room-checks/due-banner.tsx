// "Room check due · floor 4" on My rooms (spec flow 1): from the check time, each floor still to
// check, opening it on Room checks.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { dueWords } from '@vento/shared'
import { ClipboardCheck } from 'lucide-react'
import { orpc } from '@/lib/api'
import { useOutbox } from '@/offline/outbox'
import { floorsOf, toDo } from './model'

export function RoomCheckDue({ propertyId }: { propertyId: string }) {
  const query = useQuery({
    ...orpc.roomChecks.due.queryOptions({ input: { propertyId } }),
    refetchInterval: 60_000,
  })
  const outbox = useOutbox()
  if (!query.data) return null
  const due = toDo(floorsOf(query.data, outbox))
  if (!due.length) return null
  return (
    <ul className="flex flex-col gap-2" aria-label="Room checks due">
      {due.map((f) => (
        <li key={f.floor}>
          <Link
            to="/room-checks"
            search={{ floor: f.floor }}
            className="flex min-h-12 items-center gap-3 rounded-md border border-pri-line bg-pri-soft px-3.5 py-3 font-medium text-pri-ink hover:underline"
          >
            <ClipboardCheck className="size-4 flex-none" aria-hidden="true" />
            <span className="grow">{dueWords(f.floor)}</span>
            <span className="num text-sm">{query.data.slot?.time}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
