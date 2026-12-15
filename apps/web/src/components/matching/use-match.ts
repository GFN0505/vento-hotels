// Match (or accept a suggestion) with the 8-second Undo in the toast, as brick 10's posting undo.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MATCH_UNDO_SECONDS, newId } from '@vento/shared'
import { useRef } from 'react'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export function useRefreshMatching() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: orpc.matching.key() }),
      client.invalidateQueries({ queryKey: orpc.imports.key() }),
      client.invalidateQueries({ queryKey: orpc.folios.key() }),
      client.invalidateQueries({ queryKey: orpc.deposits.key() }),
      // Stage 5 brick 7: money out and the bank reconciliation move with it.
      client.invalidateQueries({ queryKey: orpc.bank.key() }),
    ])
}

export function useMatch(propertyId: string) {
  const refresh = useRefreshMatching()
  const key = useRef(newId())
  const mutation = useMutation(orpc.matching.match.mutationOptions())
  const match = async (input: {
    paymentId: string
    lineIds: string[]
    how: 'accepted' | 'manual'
    reason?: string | undefined
  }) => {
    const made = await mutation.mutateAsync({
      idempotencyKey: key.current,
      propertyId,
      ...input,
    })
    key.current = newId()
    void refresh()
    toast.success(
      made.lines.length > 1
        ? `${made.lines.length} lines matched to ${made.guestName}`
        : `Matched to ${made.guestName}`,
      {
        duration: MATCH_UNDO_SECONDS * 1000,
        action: {
          label: 'Undo',
          onClick: () => {
            void api.matching
              .undo({ idempotencyKey: newId(), matchId: made.id })
              .then(() => {
                toast('Match undone')
                void refresh()
              })
              .catch((error: unknown) => toast.error(problemMessage(error)))
          },
        },
      },
    )
    return made
  }
  return { match, pending: mutation.isPending }
}
