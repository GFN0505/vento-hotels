// Lost & found on the attendant's room page (design #12 HKRoom; spec: stage-2-lost-and-found.md):
// what was found in this room on the business date, "Phone charger, black · Under bedside table ·
// 403 · Found 13:52 · LF-0012", and what this phone still holds ("Saved on this device"). Shown only
// when there is something.
import { useQuery } from '@tanstack/react-query'
import { clockAt } from '@vento/shared'
import { orpc } from '@/lib/api'
import { type LostItemCommand, useOutbox } from '@/offline/outbox'

type Props = {
  propertyId: string
  room: { id: string; number: string }
  memberId: string
  timeZone: string
}

export function FoundHere({ propertyId, room, memberId, timeZone }: Props) {
  const outbox = useOutbox()
  const query = useQuery({
    ...orpc.lostItems.room.queryOptions({ input: { propertyId, roomId: room.id } }),
    staleTime: 30_000,
  })
  const saved = outbox.filter(
    (q): q is LostItemCommand & { state: 'waiting' } =>
      q.kind === 'lostItems.log' &&
      q.state === 'waiting' &&
      q.memberId === memberId &&
      q.roomId === room.id,
  )
  const items = query.data ?? []
  if (!saved.length && !items.length) return null
  return (
    <section
      aria-labelledby={`found-${room.id}`}
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 id={`found-${room.id}`} className="font-semibold">
          Lost &amp; found
        </h2>
        {saved.length ? (
          <span className="rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold text-am">
            Saved on this device
          </span>
        ) : null}
      </div>
      <ul>
        {saved.map((q) => (
          <li
            key={q.input.idempotencyKey}
            className="flex flex-col gap-0.5 border-b border-border px-4 py-3 last:border-0"
          >
            <span className="font-medium">{q.input.description}</span>
            <span className="text-sm text-text-2">
              {q.input.storage} · {room.number}
            </span>
            <span className="num text-sm text-text-3">
              Found {clockAt(q.input.occurredAt, timeZone)} · Saved on this device
            </span>
          </li>
        ))}
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-0.5 border-b border-border px-4 py-3 last:border-0"
          >
            <span className="font-medium">{item.description}</span>
            <span className="text-sm text-text-2">
              {item.storage} · {room.number}
            </span>
            <span className="num text-sm text-text-3">
              Found {clockAt(item.foundAt, timeZone)} · {item.number}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
