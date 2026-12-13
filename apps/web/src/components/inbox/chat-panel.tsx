// One chat: who the guest is (their profile, or "New guest"), who's handling it, the actions (Take
// over or Hand back, Assign, New reservation, Delete chat), the messages and the composer.
import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { LoadError } from '@/components/settings/load-states'
import { isConnectionProblem } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { ChatActions } from './chat-actions'
import { ChatComposer } from './chat-composer'
import { ChatMessages } from './chat-messages'
import { useChat } from './use-chat'

export function ChatPanel({
  conversationId,
  onBack,
  onGone,
}: {
  conversationId: string
  // Phones: back to the list.
  onBack: (() => void) | undefined
  // Deleted: close it.
  onGone: () => void
}) {
  const { chat, settle } = useChat(conversationId)
  const me = useMe()
  const [announce, setAnnounce] = useState('')
  const data = chat.data
  return (
    <section
      aria-label={data ? `Chat with ${data.guestName}` : 'Chat'}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-card max-lg:min-h-[calc(100dvh-200px)] lg:h-[calc(100dvh-210px)] lg:min-h-[480px]"
    >
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 w-fit items-center gap-1.5 px-4 font-medium text-pri-ink"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          All chats
        </button>
      ) : null}
      {data ? (
        <>
          <header className="flex flex-col gap-3 border-b border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-md font-semibold">{data.guestName}</h2>
                <p className="num text-sm text-text-2">
                  {data.phone}
                  {data.guest
                    ? ` · ${data.guest.stays === 0 ? 'No stays yet' : `${data.guest.stays} ${data.guest.stays === 1 ? 'stay' : 'stays'}`}${data.guest.lastStay ? `, last ${data.guest.lastStay}` : ''}`
                    : ' · New guest'}
                  {' · '}
                  {data.hotelName}
                </p>
              </div>
              <p className="text-sm font-medium text-text-2">
                {data.handler
                  ? data.handler.memberId === me.data?.member.id
                    ? 'You are handling this'
                    : `${data.handler.name} is handling this`
                  : 'Unassigned'}
              </p>
            </div>
            <ChatActions
              chat={data}
              meId={me.data?.member.id}
              settle={settle}
              onDone={setAnnounce}
              onDeleted={onGone}
            />
          </header>
          <ChatMessages chat={data} settle={settle} />
          <ChatComposer chat={data} settle={settle} />
        </>
      ) : chat.isError ? (
        <div className="flex flex-col gap-2 p-5">
          {isConnectionProblem(chat.error as { status?: number }) ? (
            <>
              <p className="font-medium">Couldn't load this chat.</p>
              <LoadError onRetry={() => chat.refetch()} retrying={chat.isFetching} />
            </>
          ) : (
            <p role="alert" className="text-text-2">
              We couldn't find that chat. It may have been deleted.
            </p>
          )}
        </div>
      ) : (
        <div className="m-4 grow animate-pulse rounded-md bg-surface-2" aria-hidden="true" />
      )}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </section>
  )
}
