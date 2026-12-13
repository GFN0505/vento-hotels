// Edit a hotel's quick replies (up to 30): title and text, with {guest_first_name} and
// {hotel_name} filled in when picked. For people who set up guest messages; each change is audited.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QuickReplies, QuickReply } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'

type Editing = { id?: string; title: string; text: string }

export function QuickRepliesSheet({
  propertyId,
  hotelName,
  onClose,
}: {
  propertyId: string
  hotelName: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const options = orpc.inbox.quickReplies.queryOptions({ input: { propertyId } })
  const replies = useQuery(options)
  const [editing, setEditing] = useState<Editing>()
  const [problem, setProblem] = useState<string>()
  const settle = (next: QuickReplies) => queryClient.setQueryData(options.queryKey, next)
  const save = useMutation({
    ...orpc.inbox.saveQuickReply.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      setEditing(undefined)
      toast.success('Quick reply saved')
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  const remove = useMutation({
    ...orpc.inbox.deleteQuickReply.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      toast.success('Quick reply deleted')
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  const items = replies.data?.items ?? []
  const full = items.length >= (replies.data?.max ?? 30)
  const start = (reply?: QuickReply) => {
    setProblem(undefined)
    setEditing(reply ? { ...reply } : { title: '', text: '' })
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title="Quick replies"
      description={`${hotelName} · ${items.length} of ${replies.data?.max ?? 30}. {guest_first_name} and {hotel_name} are filled in when picked.`}
      footer={
        editing ? (
          <div className="flex w-full justify-end gap-2">
            <Button onClick={() => setEditing(undefined)} disabled={save.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={save.isPending}
              disabled={!editing.title.trim() || !editing.text.trim()}
              onClick={() => save.mutate({ propertyId, ...editing })}
            >
              Save quick reply
            </Button>
          </div>
        ) : (
          <Button variant="primary" disabled={full} onClick={() => start()}>
            {full ? 'A hotel can have 30 quick replies' : 'Add quick reply'}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3 p-5">
        {editing ? (
          <>
            {problem ? (
              <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
                {problem}
              </p>
            ) : null}
            <Field
              label="Title"
              value={editing.title}
              maxLength={60}
              onChange={(event) => setEditing({ ...editing, title: event.target.value })}
              data-autofocus
            />
            <label className="flex flex-col gap-1.5">
              <span className="font-medium">Text</span>
              <textarea
                rows={7}
                value={editing.text}
                maxLength={1000}
                onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                className="w-full rounded-sm border border-input bg-surface px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span className="num text-sm text-text-3">{editing.text.length} of 1,000</span>
            </label>
          </>
        ) : replies.isPending ? (
          <div className="h-48 animate-pulse rounded-md bg-surface-2" aria-hidden="true" />
        ) : items.length === 0 ? (
          <p className="text-text-2">No quick replies yet. Add the answers you type most.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((reply) => (
              <li key={reply.id} className="rounded-md border border-border p-3">
                <p className="font-medium">{reply.title}</p>
                <p className="mt-0.5 line-clamp-3 text-sm text-text-2">{reply.text}</p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" className="max-lg:h-11" onClick={() => start(reply)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-ro max-lg:h-11"
                    loading={remove.isPending && remove.variables?.id === reply.id}
                    onClick={() => remove.mutate({ id: reply.id })}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  )
}
