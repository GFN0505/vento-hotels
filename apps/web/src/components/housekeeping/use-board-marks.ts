// Mark clean / Mark dirty from the board, for one room or many: one rooms.setStatus command per
// room (source `board`), so the board stores nothing of its own. Offline, or when Vento can't be
// reached, each command waits in the outbox and syncs later (decision 0009). Undo puts back what
// each room had (inspected comes back as clean: only inspections set it).
import { useQueryClient } from '@tanstack/react-query'
import { newId, type RoomStatusResult, UNDO_SECONDS } from '@vento/shared'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { isConnectionProblem, problemMessage } from '@/lib/errors'
import { isOnline, markUnreachable } from '@/offline/connection'
import { enqueue } from '@/offline/outbox'

type Target = { id: string; number: string; status: 'clean' | 'inspected' | 'dirty' }
type Mark = 'clean' | 'dirty'

const roomsWord = (count: number) => (count === 1 ? '1 room' : `${count} rooms`)

export function useBoardMarks(propertyId: string, memberId: string | undefined) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })

  // One command for one room: sent now, or queued. Returns the server's answer, or null if queued.
  async function send(room: Target, status: Mark, source: 'board' | 'undo') {
    if (!memberId) return null
    const input = {
      idempotencyKey: newId(),
      propertyId,
      roomId: room.id,
      status,
      occurredAt: new Date().toISOString(),
      source,
    }
    const label = `${room.number} marked ${status}`
    if (!isOnline()) {
      await enqueue({ kind: 'rooms.setStatus', input, memberId, label })
      return null
    }
    try {
      return await api.rooms.setStatus(input)
    } catch (error) {
      if (!isConnectionProblem(error as { status?: number })) throw error
      markUnreachable()
      await enqueue({ kind: 'rooms.setStatus', input, memberId, label })
      return null
    }
  }

  async function mark(rooms: readonly Target[], status: Mark, source: 'board' | 'undo' = 'board') {
    if (!rooms.length) return
    const answers: (RoomStatusResult | null)[] = []
    const failed: string[] = []
    let problem = ''
    // In order, so a queue built offline keeps the same order the rooms were marked in.
    for (const room of rooms) {
      try {
        answers.push(await send(room, status, source))
      } catch (error) {
        failed.push(room.number)
        problem = problemMessage(error)
      }
    }
    // Not awaited: offline, a refetch waits for the connection.
    void refresh()
    const queued = answers.filter((a) => a === null).length
    const kept = answers.filter((a): a is RoomStatusResult => a?.outcome === 'superseded')
    const applied = rooms.length - failed.length - queued - kept.length
    const what = rooms.length === 1 ? `${rooms[0]?.number}` : roomsWord(rooms.length)
    if (failed.length) {
      toast.error(
        rooms.length === 1 ? problem : `${failed.join(', ')} not marked ${status}: ${problem}`,
      )
    }
    if (kept.length === 1 && rooms.length === 1) {
      toast.message(kept[0]?.message ?? `${what} kept as it was`)
      return
    }
    if (kept.length)
      toast.message(`${kept.map((k) => k.number).join(', ')} kept: a later change won`)
    if (queued)
      toast.success(`${rooms.length === 1 ? what : roomsWord(queued)} marked ${status} · Will sync`)
    if (applied <= 0 || queued) return
    // Undo the rooms this mark changed, back to what each had.
    const changed = rooms.filter(
      (room) => !failed.includes(room.number) && !kept.some((k) => k.roomId === room.id),
    )
    toast.success(
      `${applied === 1 && rooms.length === 1 ? what : roomsWord(applied)} marked ${status}`,
      {
        duration: UNDO_SECONDS * 1000,
        action:
          source === 'undo'
            ? undefined
            : {
                label: 'Undo',
                onClick: () => void undo(changed, status),
              },
      },
    )
  }

  async function undo(rooms: readonly Target[], was: Mark) {
    const back = (room: Target): Mark => (room.status === 'dirty' ? 'dirty' : 'clean')
    const groups: Record<Mark, Target[]> = { clean: [], dirty: [] }
    for (const room of rooms) {
      const to = back(room)
      if (to !== was) groups[to].push({ ...room, status: was })
    }
    await mark(groups.clean, 'clean', 'undo')
    await mark(groups.dirty, 'dirty', 'undo')
  }

  return { mark, refresh }
}
