// Assign from the board (spec: stage-2-assign-rooms.md): one housekeeping.assign for the selected
// rooms, online only. Undo gives each room back to whoever had it, grouped by that person.
import { useQueryClient } from '@tanstack/react-query'
import { type AssignRoomsResult, UNDO_SECONDS } from '@vento/shared'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { roomsWord } from './board-model'

export function useAssign(propertyId: string) {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })

  async function undo(previous: AssignRoomsResult['previous']) {
    const back = new Map<string | null, string[]>()
    for (const { roomId, attendantId } of previous) {
      back.set(attendantId, [...(back.get(attendantId) ?? []), roomId])
    }
    try {
      for (const [attendantId, roomIds] of back) {
        await api.housekeeping.assign({ propertyId, roomIds, attendantId })
      }
      toast.success(`${roomsWord(previous.length)} back as they were`)
    } catch (error) {
      toast.error(problemMessage(error))
    } finally {
      void refresh()
    }
  }

  // True when saved, so the board can clear the selection.
  async function assign(roomIds: string[], attendantId: string | null): Promise<boolean> {
    try {
      const done = await api.housekeeping.assign({ propertyId, roomIds, attendantId })
      void refresh()
      const what = roomsWord(done.changed)
      toast.success(
        done.attendantName ? `${what} assigned to ${done.attendantName}` : `${what} unassigned`,
        {
          duration: UNDO_SECONDS * 1000,
          action: done.previous.length
            ? { label: 'Undo', onClick: () => void undo(done.previous) }
            : undefined,
        },
      )
      return true
    } catch (error) {
      toast.error(problemMessage(error))
      void refresh()
      return false
    }
  }

  return { assign }
}
