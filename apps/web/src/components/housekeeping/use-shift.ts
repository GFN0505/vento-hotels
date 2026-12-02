// Start, Done and Do not disturb from My rooms (spec: stage-2-attendant-rooms.md). Every step goes
// through the outbox, online too: the screen changes at once from the queue (my-rooms-model.ts),
// and the outbox sends it now or when the connection is back, in order, once (decision 0009). A
// refusal stays in the queue for the attendant to read on My rooms, never dropped.
import { newId, type ProgressInput, type ProgressStep } from '@vento/shared'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { enqueue, flush, queuedNow } from '@/offline/outbox'

const LABEL: Record<ProgressStep, string> = {
  start: 'started',
  done: 'done',
  dnd: 'marked do not disturb',
}

// Steps being added right now, so a fast double tap adds one.
const sending = new Set<string>()

export function useShift(propertyId: string, memberId: string | undefined) {
  return useCallback(
    async (
      room: { assignmentId: string; number: string },
      step: ProgressStep,
      extra: Pick<ProgressInput, 'guestMayBeIn' | 'checklist'> = {},
    ) => {
      if (!memberId) return false
      // A second tap before the first has synced: the same step is already on its way.
      const key = `${room.assignmentId}:${step}`
      const waiting = queuedNow().some(
        (item) =>
          item.kind === 'housekeeping.progress' &&
          item.state === 'waiting' &&
          `${item.input.assignmentId}:${item.input.step}` === key,
      )
      if (waiting || sending.has(key)) return false
      sending.add(key)
      try {
        await enqueue({
          kind: 'housekeeping.progress',
          input: {
            idempotencyKey: newId(),
            propertyId,
            assignmentId: room.assignmentId,
            step,
            occurredAt: new Date().toISOString(),
            ...extra,
          },
          memberId,
          label: `${room.number} ${LABEL[step]}`,
        })
      } finally {
        sending.delete(key)
      }
      void flush()
      return true
    },
    [propertyId, memberId],
  )
}

// Done: the room clean and waiting for inspection, with how much of its checklist was ticked.
export async function finish(
  send: ReturnType<typeof useShift>,
  room: { assignmentId: string; number: string; checklist: { items: readonly string[] } },
) {
  const total = room.checklist.items.length
  const ticked = readTicks(room.assignmentId).filter((index) => index < total).length
  if (!(await send(room, 'done', { checklist: { ticked, total } }))) return false
  forgetTicks(room.assignmentId)
  toast.success(`${room.number} clean · waiting for inspection`)
  return true
}

// The checklist items ticked in a room, kept on this phone only (they travel with Done as a count).
const ticksKey = (assignmentId: string) => `vento.checklist.${assignmentId}`

function readTicks(assignmentId: string): number[] {
  try {
    const raw = localStorage.getItem(ticksKey(assignmentId))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number') : []
  } catch {
    return []
  }
}

export function forgetTicks(assignmentId: string) {
  try {
    localStorage.removeItem(ticksKey(assignmentId))
  } catch {
    // Storage blocked: nothing was kept.
  }
}

export function useTicks(assignmentId: string) {
  const [ticked, setTicked] = useState<number[]>(() => readTicks(assignmentId))
  useEffect(() => setTicked(readTicks(assignmentId)), [assignmentId])
  const toggle = useCallback(
    (index: number) => {
      setTicked((now) => {
        const next = now.includes(index) ? now.filter((n) => n !== index) : [...now, index]
        try {
          localStorage.setItem(ticksKey(assignmentId), JSON.stringify(next))
        } catch {
          // Storage blocked: the ticks last while the page is open.
        }
        return next
      })
    },
    [assignmentId],
  )
  return { ticked, toggle }
}
