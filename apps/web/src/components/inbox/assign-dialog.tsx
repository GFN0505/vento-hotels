// Assign a chat to someone who answers chats at its hotel (the API lists only them).
import { useMutation, useQuery } from '@tanstack/react-query'
import type { Conversation } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'

export function AssignDialog({
  chat,
  onClose,
  onAssigned,
}: {
  chat: Conversation
  onClose: () => void
  onAssigned: (next: Conversation, name: string) => void
}) {
  const people = useQuery(orpc.inbox.assignees.queryOptions({ input: { conversationId: chat.id } }))
  const [picked, setPicked] = useState<string | undefined>(chat.handler?.memberId)
  const [problem, setProblem] = useState<string>()
  const assign = useMutation({
    ...orpc.inbox.assign.mutationOptions(),
    onSuccess: (next) =>
      onAssigned(next, people.data?.find((p) => p.memberId === picked)?.name ?? 'them'),
    onError: (error) => setProblem(problemMessage(error)),
  })
  return (
    <Dialog
      open
      onClose={() => {
        if (!assign.isPending) onClose()
      }}
      title="Assign chat"
      description={`Who should answer ${chat.guestName}?`}
      footer={
        <>
          <Button onClick={onClose} disabled={assign.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!picked || picked === chat.handler?.memberId}
            loading={assign.isPending}
            onClick={() => picked && assign.mutate({ conversationId: chat.id, memberId: picked })}
          >
            Assign
          </Button>
        </>
      }
    >
      {problem ? (
        <p role="alert" className="mb-3 rounded-sm bg-ro-bg px-3 py-2 text-ro">
          {problem}
        </p>
      ) : null}
      {people.isPending ? (
        <div className="h-32 animate-pulse rounded-md bg-surface-2" aria-hidden="true" />
      ) : people.isError ? (
        <p role="alert" className="text-text-2">
          Couldn't load the team. Close and try again.
        </p>
      ) : (
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">People who answer chats at {chat.hotelName}</legend>
          {(people.data ?? []).map((person) => (
            <label
              key={person.memberId}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border border-border px-3 py-2 hover:bg-surface-2',
                picked === person.memberId && 'border-pri-line bg-pri-soft',
              )}
            >
              <input
                type="radio"
                name="assignee"
                value={person.memberId}
                checked={picked === person.memberId}
                onChange={() => setPicked(person.memberId)}
                className="accent-pri"
              />
              <span className="grow font-medium">{person.name}</span>
              <span className="text-sm text-text-3">
                {person.memberId === chat.handler?.memberId ? 'Handling now' : person.role}
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </Dialog>
  )
}
