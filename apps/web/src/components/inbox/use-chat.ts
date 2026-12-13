// The open chat and what can be done to it. Every action answers with the chat as it now stands,
// which replaces the cached one; the list and the nav badge are read again after.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Conversation } from '@vento/shared'
import { useEffect } from 'react'
import { orpc } from '@/lib/api'
import { useOnline } from '@/offline/connection'

export function useChat(conversationId: string | undefined) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const options = orpc.inbox.open.queryOptions({ input: { conversationId: conversationId ?? '' } })
  const chat = useQuery({
    ...options,
    enabled: Boolean(conversationId),
    retry: false,
    // Read again while open, as the list is: new messages and delivery ticks.
    refetchInterval: online ? 15_000 : false,
  })
  // Opening clears unread for everyone: the list and the badge follow.
  const openedId = chat.data?.id
  useEffect(() => {
    if (!openedId) return
    void queryClient.invalidateQueries({ queryKey: orpc.inbox.list.key() })
    void queryClient.invalidateQueries({ queryKey: orpc.inbox.unread.key() })
  }, [openedId, queryClient])

  const settle = (next: Conversation) => {
    queryClient.setQueryData(options.queryKey, next)
    void queryClient.invalidateQueries({ queryKey: orpc.inbox.list.key() })
  }
  return { chat, settle }
}
