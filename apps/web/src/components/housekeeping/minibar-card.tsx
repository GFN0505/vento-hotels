// Minibar used (design #12 HKRoom; spec: stage-2-minibar.md): the hotel's items with − and +
// steppers, the total, and Post ₦7,500.00 to room 502. Three taps: +, +, Post. It always goes through
// the outbox (online too), so a dropped signal changes nothing; the server prices each item again and
// decides where it lands (the folio, or a late charge for the desk). Shown on a room with a guest in
// house or checked out today; offline without one in the saved list it says it needs a connection.
import {
  formatMoney,
  MINIBAR_GUEST_LEFT,
  MINIBAR_MAX_QTY,
  MINIBAR_SAVED_OFFLINE,
  type MyRooms,
  minibarPriceWords,
  minibarTotal,
  newId,
} from '@vento/shared'
import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { isOnline, useOnline } from '@/offline/connection'
import { enqueue, flush, useOutbox } from '@/offline/outbox'
import { toastSavedOffline } from '@/offline/saved-toast'
import type { ShownShiftRoom } from './my-rooms-model'

export type MinibarData = NonNullable<MyRooms['minibar']>

const formatNgn = (amount: string) => formatMoney({ amount, currency: 'NGN' })

type Props = {
  room: ShownShiftRoom
  minibar: MinibarData
  propertyId: string
  memberId: string
}

export function MinibarCard({ room, minibar, propertyId, memberId }: Props) {
  const online = useOnline()
  const outbox = useOutbox()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [sending, setSending] = useState(false)
  const guest = room.guest
  // Online with no guest in the room: nothing to charge, so no card.
  if (!guest && online) return null
  const waiting = outbox.some(
    (item) =>
      item.kind === 'minibar.post' && item.state === 'waiting' && item.input.roomId === room.roomId,
  )
  const total = minibarTotal(counts, minibar.items)
  const add = (id: string, by: number) =>
    setCounts((now) => ({
      ...now,
      [id]: Math.max(0, Math.min(MINIBAR_MAX_QTY, (now[id] ?? 0) + by)),
    }))

  const post = async () => {
    if (!guest || sending || total === '0.00') return
    setSending(true)
    try {
      await enqueue({
        kind: 'minibar.post',
        input: {
          idempotencyKey: newId(),
          propertyId,
          roomId: room.roomId,
          stayId: guest.stayId,
          occurredAt: new Date().toISOString(),
          lines: minibar.items
            .filter((item) => (counts[item.id] ?? 0) > 0)
            .map((item) => ({ itemId: item.id, qty: counts[item.id] ?? 0 })),
        },
        memberId,
        label: `Minibar · ${room.number} · ${formatNgn(total)}`,
      })
    } finally {
      setSending(false)
    }
    setCounts({})
    // Online, the outbox's answer says "Posted ₦7,500.00 to room 502" (the server's total).
    if (!isOnline()) toastSavedOffline(MINIBAR_SAVED_OFFLINE)
    void flush()
  }

  return (
    <section
      aria-labelledby="minibar-title"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 id="minibar-title" className="font-semibold">
          Minibar used
        </h2>
        {waiting ? (
          <span className="rounded-full bg-am-bg px-2 py-0.5 text-[11px] font-semibold text-am">
            Saved on this device
          </span>
        ) : null}
      </div>
      {!guest ? (
        <p className="px-4 py-3 text-text-2">Needs a connection</p>
      ) : minibar.items.length === 0 ? (
        <p className="px-4 py-3 text-text-2">No minibar price list yet. Ask your supervisor.</p>
      ) : (
        <>
          <ul>
            {minibar.items.map((item) => {
              const n = counts[item.id] ?? 0
              return (
                <li
                  key={item.id}
                  className="flex min-h-12 items-center gap-3 border-b border-border px-4 py-2.5"
                >
                  <span className="min-w-0 grow">
                    {item.name}{' '}
                    <span className="num text-sm text-text-3">{minibarPriceWords(item.price)}</span>
                  </span>
                  <Button
                    size="icon"
                    className="size-12 lg:size-12"
                    aria-label={`One less ${item.name}`}
                    disabled={n === 0}
                    onClick={() => add(item.id, -1)}
                  >
                    <Minus className="size-5" aria-hidden="true" />
                  </Button>
                  <span className="num w-6 text-center font-semibold" aria-live="polite">
                    {n}
                  </span>
                  <Button
                    size="icon"
                    className="size-12 lg:size-12"
                    aria-label={`One more ${item.name}`}
                    onClick={() => add(item.id, 1)}
                  >
                    <Plus className="size-5" aria-hidden="true" />
                  </Button>
                </li>
              )
            })}
          </ul>
          <div className="flex flex-col gap-3 px-4 py-3">
            {guest.left ? <p className="text-sm text-text-2">{MINIBAR_GUEST_LEFT}</p> : null}
            <Button
              size="xl"
              variant="primary"
              className="h-14"
              disabled={total === '0.00'}
              loading={sending}
              onClick={() => void post()}
            >
              Post {formatNgn(total)} to room {room.number}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
