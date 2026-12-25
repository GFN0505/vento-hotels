// Send details list (Stage 6): the hotel's list of what a booking needs, sent at once with no
// editing step, for a guest who wants to book without opening a link. Shown only where a reply can
// go now; the server checks the window again. One key per click, so a double click sends once.
import { useMutation } from '@tanstack/react-query'
import { type Conversation, newId } from '@vento/shared'
import { ListChecks } from 'lucide-react'
import { useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

export function SendDetailsList({
  chat,
  settle,
  onProblem,
}: {
  chat: Conversation
  settle: (next: Conversation) => void
  onProblem: (problem: string | undefined) => void
}) {
  const key = useRef(newId())
  const send = useMutation({
    ...orpc.inbox.sendDetailsList.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      key.current = newId()
      toast.success('Details list sent')
    },
    onError: (error) => onProblem(problemMessage(error)),
  })
  return (
    <Button
      variant="ghost"
      className="max-lg:h-11"
      title="Sends the hotel's details list now"
      loading={send.isPending}
      onClick={() => {
        onProblem(undefined)
        send.mutate({ conversationId: chat.id, idempotencyKey: key.current })
      }}
    >
      <ListChecks className="size-4" aria-hidden="true" />
      Send details list
    </Button>
  )
}
