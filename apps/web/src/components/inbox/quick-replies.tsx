// Quick replies from the composer: pick one and it fills the reply with the guest's first name and
// the hotel's name, ready to edit before sending. The list opens above the reply box, in its flow
// (nothing covers what's being typed). People who set up guest messages edit the list.
import { useQuery } from '@tanstack/react-query'
import { type Conversation, fillQuickReply } from '@vento/shared'
import { MessageSquareText } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'

const QuickRepliesSheet = lazy(() =>
  import('./quick-replies-sheet').then((m) => ({ default: m.QuickRepliesSheet })),
)

export function QuickRepliesButton({
  open,
  listId,
  onToggle,
}: {
  open: boolean
  listId: string
  onToggle: () => void
}) {
  return (
    <Button
      variant="ghost"
      className="max-lg:h-11"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      onClick={onToggle}
    >
      <MessageSquareText className="size-4" aria-hidden="true" />
      Quick replies
    </Button>
  )
}

export function QuickReplyList({
  chat,
  listId,
  onPick,
  onClose,
}: {
  chat: Conversation
  listId: string
  onPick: (text: string) => void
  onClose: () => void
}) {
  const [editing, setEditing] = useState(false)
  const replies = useQuery(
    orpc.inbox.quickReplies.queryOptions({ input: { propertyId: chat.propertyId } }),
  )
  const firstName = chat.guest?.firstName ?? chat.whatsappName?.split(/\s+/)[0] ?? ''
  const items = replies.data?.items ?? []
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc anywhere in the list closes it.
    <div
      id={listId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      className="flex max-h-56 flex-col overflow-hidden rounded-md border border-border bg-surface"
    >
      <ul aria-label="Quick replies" className="min-h-0 grow overflow-y-auto py-1">
        {replies.isPending ? (
          <li className="px-3 py-2 text-text-2">Loading…</li>
        ) : items.length === 0 ? (
          <li className="px-3 py-2 text-text-2">No quick replies yet.</li>
        ) : (
          items.map((reply) => (
            <li key={reply.id}>
              <button
                type="button"
                onClick={() =>
                  onPick(
                    fillQuickReply(reply.text, {
                      guest_first_name: firstName,
                      hotel_name: chat.hotelName,
                    }),
                  )
                }
                className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
              >
                <span className="font-medium">{reply.title}</span>
                <span className="line-clamp-1 text-sm text-text-2">{reply.text}</span>
              </button>
            </li>
          ))
        )}
      </ul>
      {replies.data?.canEdit ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="min-h-11 border-t border-border px-3 text-left font-medium text-pri-ink hover:bg-surface-2"
        >
          Edit quick replies
        </button>
      ) : null}
      {editing ? (
        <Suspense fallback={null}>
          <QuickRepliesSheet
            propertyId={chat.propertyId}
            hotelName={chat.hotelName}
            onClose={() => setEditing(false)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
