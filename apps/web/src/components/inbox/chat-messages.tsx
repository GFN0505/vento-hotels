// The messages, oldest at the top, with a day line between days. The guest's on the left, the
// hotel's on the right with who sent it and how far it got (Sent, Delivered, Read, Failed with Try
// again), and Vento's own lines ("Booked VI-2612-0041") in the middle.

import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ChatMessage, Conversation } from '@vento/shared'
import { Bot } from 'lucide-react'
import { Fragment, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { clockOf, dayWords, statusWords } from './format'

export function ChatMessages({
  chat,
  settle,
}: {
  chat: Conversation
  settle: (next: Conversation) => void
}) {
  const end = useRef<HTMLDivElement>(null)
  const last = chat.messages.at(-1)?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a message is added.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [last])
  return (
    <div
      role="log"
      aria-label="Messages"
      // Scrolls with the keyboard too.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs focus for keys.
      tabIndex={0}
      className="flex min-h-0 grow flex-col gap-2 overflow-y-auto bg-bg px-3 py-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset sm:px-4"
    >
      {chat.earlier > 0 ? (
        <p className="text-center text-xs text-text-3">
          {chat.earlier} earlier {chat.earlier === 1 ? 'message' : 'messages'} not shown
        </p>
      ) : null}
      {chat.messages.map((message, index) => {
        const day = dayWords(message.at)
        const newDay = index === 0 || dayWords(chat.messages[index - 1]?.at ?? '') !== day
        return (
          <Fragment key={message.id}>
            {newDay ? (
              <p className="py-1 text-center text-xs font-medium text-text-3">{day}</p>
            ) : null}
            <Bubble message={message} settle={settle} />
          </Fragment>
        )
      })}
      <div ref={end} />
    </div>
  )
}

function Bubble({
  message,
  settle,
}: {
  message: ChatMessage
  settle: (next: Conversation) => void
}) {
  if (message.direction === 'system') {
    return (
      <p className="mx-auto rounded-full bg-surface-2 px-3 py-1 text-center text-sm text-text-2">
        {message.reservation ? (
          <Link
            to="/reservations/$reservationId"
            params={{ reservationId: message.reservation.id }}
            className="font-medium text-pri-ink hover:underline"
          >
            {message.text}
          </Link>
        ) : (
          message.text
        )}
        <span className="num ml-1.5 text-xs text-text-3">{clockOf(message.at)}</span>
      </p>
    )
  }
  const mine = message.direction === 'out'
  return (
    <div
      className={cn(
        'flex max-w-[85%] flex-col gap-0.5',
        mine ? 'self-end items-end' : 'self-start',
      )}
    >
      <div
        className={cn(
          'rounded-lg px-3 py-2 break-words whitespace-pre-wrap shadow-card',
          mine ? 'rounded-br-sm bg-pri-soft text-text' : 'rounded-bl-sm bg-surface text-text',
          message.kind === 'media' && 'text-text-2 italic',
        )}
      >
        {message.kind === 'template' ? (
          <span className="mb-0.5 block text-xs font-medium text-text-2">Follow-up template</span>
        ) : null}
        {message.assistant ? (
          <span className="mb-0.5 flex items-center gap-1 text-xs font-medium text-pri-ink">
            <Bot className="size-3.5" aria-hidden="true" />
            Assistant
          </span>
        ) : null}
        {message.text}
      </div>
      <p className="num flex flex-wrap items-center gap-x-1.5 text-xs text-text-3">
        {mine && message.by && !message.assistant ? <span>{message.by} ·</span> : null}
        <span>{clockOf(message.at)}</span>
        {mine ? (
          <span className={cn(message.status === 'failed' && 'text-ro')}>
            · {statusWords(message)}
          </span>
        ) : null}
        {mine && message.status === 'failed' ? (
          <RetryButton messageId={message.id} settle={settle} />
        ) : null}
      </p>
    </div>
  )
}

function RetryButton({
  messageId,
  settle,
}: {
  messageId: string
  settle: (next: Conversation) => void
}) {
  const online = useOnline()
  const retry = useMutation({
    ...orpc.inbox.retry.mutationOptions(),
    onSuccess: settle,
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-pri-ink max-lg:h-11"
      disabled={!online}
      loading={retry.isPending}
      onClick={() => retry.mutate({ messageId })}
    >
      Try again
    </Button>
  )
}
