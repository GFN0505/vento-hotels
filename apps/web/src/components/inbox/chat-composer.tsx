// Where a reply is written. Inside WhatsApp's 24 hours: free text, a quick reply to start from, and
// Send (⌘/Ctrl+Enter). After it: only the hotel's approved follow-up template. On Instagram (brick
// 7): free text for 24 hours, then a person's reply (said above the box) up to 7 days, then
// nothing, and 1,000 characters at most. Offline or with the channel disconnected, nothing sends (a
// reply hours late would confuse the guest). What's typed stays when a send fails; one key per
// text, so a double click or a retry sends once. Stage 6: Send details list sends the hotel's list
// in one click, under the same rules.
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type Conversation, newId, utf8Bytes } from '@vento/shared'
import { type FormEvent, type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { CHANNEL_NAMES } from './channel'
import { firstWord } from './format'
import { QuickRepliesButton, QuickReplyList } from './quick-replies'
import { SendDetailsList } from './send-details-list'

// Meta's limits for a text: WhatsApp's in characters, Instagram's in UTF-8 bytes (an emoji or a
// "₦" takes more than one), counted the same way here as on the server.
const MAX = { whatsapp: 4096, instagram: 1000 } as const
const sizeOf = (chat: Conversation, text: string) =>
  chat.channel === 'instagram' ? utf8Bytes(text) : text.length

export function ChatComposer({
  chat,
  settle,
}: {
  chat: Conversation
  settle: (next: Conversation) => void
}) {
  const online = useOnline()
  if (!online) return <Note>You're offline. Reconnect to send.</Note>
  if (!chat.connected) {
    return (
      <Note>
        {CHANNEL_NAMES[chat.channel]} isn't connected at {chat.hotelName}. Replies can't go out.
      </Note>
    )
  }
  if (chat.window.state === 'template') return <FollowUp chat={chat} settle={settle} />
  if (!chat.window.open) {
    return (
      <Note>
        Instagram doesn't allow replies 7 days after the guest's last message. Ask them to message
        again.
      </Note>
    )
  }
  return <Reply chat={chat} settle={settle} />
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="border-t border-border bg-surface-2 px-4 py-3 text-text-2">
      {children}
    </p>
  )
}

function Reply({ chat, settle }: { chat: Conversation; settle: (next: Conversation) => void }) {
  const id = useId()
  const listId = useId()
  const [picking, setPicking] = useState(false)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string>()
  const field = useRef<HTMLTextAreaElement>(null)
  const max = MAX[chat.channel]
  // Kept until the text changes or goes: sending the same text again reuses it.
  const key = useRef<string>(undefined)
  const send = useMutation({
    ...orpc.inbox.send.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      setText('')
      key.current = undefined
      field.current?.focus()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!text.trim() || send.isPending) return
    key.current ??= newId()
    setProblem(undefined)
    send.mutate({ conversationId: chat.id, idempotencyKey: key.current, text: text.trim() })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit()
  }
  const change = (next: string) => {
    setText(next)
    key.current = undefined
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border p-3">
      {chat.window.state === 'human_agent' ? (
        <p role="status" className="text-sm text-text-2">
          Over 24 hours · Instagram allows a reply from a person for 7 days
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          {problem}
        </p>
      ) : null}
      {picking ? (
        <QuickReplyList
          chat={chat}
          listId={listId}
          onClose={() => setPicking(false)}
          onPick={(filled) => {
            change(filled)
            setPicking(false)
            field.current?.focus()
          }}
        />
      ) : null}
      <label htmlFor={id} className="sr-only">
        Reply to {chat.guestName}
      </label>
      <textarea
        id={id}
        ref={field}
        rows={3}
        value={text}
        maxLength={max}
        onChange={(event) => change(event.target.value)}
        onKeyDown={onKeyDown}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        placeholder={`Reply to ${firstWord(chat.guestName)}`}
        className="w-full resize-none rounded-sm border border-input bg-surface px-3 py-2 text-base outline-none placeholder:text-text-3 focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <QuickRepliesButton
            open={picking}
            listId={listId}
            onToggle={() => setPicking((was) => !was)}
          />
          <SendDetailsList chat={chat} settle={settle} onProblem={setProblem} />
        </div>
        <div className="flex items-center gap-3">
          {sizeOf(chat, text) > max ? (
            <span className="text-xs text-ro">Too long for {CHANNEL_NAMES[chat.channel]}</span>
          ) : sizeOf(chat, text) > max - 200 ? (
            <span className="num text-xs text-text-3">{max - sizeOf(chat, text)} left</span>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            className="max-lg:h-11"
            disabled={!text.trim() || sizeOf(chat, text) > max}
            loading={send.isPending}
          >
            Send
            <kbd className="ml-1 hidden text-xs opacity-80 lg:inline">⌘↵</kbd>
          </Button>
        </div>
      </div>
    </form>
  )
}

function FollowUp({ chat, settle }: { chat: Conversation; settle: (next: Conversation) => void }) {
  const key = useRef(newId())
  const [problem, setProblem] = useState<string>()
  const send = useMutation({
    ...orpc.inbox.sendFollowUp.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      key.current = newId()
    },
    onError: (error) => setProblem(problemMessage(error)),
  })
  const approved = chat.followUp.status === 'approved'
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-surface-2 px-4 py-3">
      <p role="status" className="text-text-2">
        Over 24 hours since {firstWord(chat.guestName)}'s last message. WhatsApp only allows an
        approved template now.
      </p>
      {problem ? (
        <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-sm text-ro">
          {problem}
        </p>
      ) : null}
      {approved ? (
        <Button
          variant="primary"
          className="w-fit max-lg:h-11"
          loading={send.isPending}
          onClick={() => send.mutate({ conversationId: chat.id, idempotencyKey: key.current })}
        >
          Send follow-up template
        </Button>
      ) : chat.canDelete ? (
        <Link
          to="/guests/messages"
          className="inline-flex min-h-11 w-fit items-center font-medium text-pri-ink hover:underline lg:min-h-0"
        >
          Set up the follow-up template in Guest messages
        </Link>
      ) : (
        <p className="text-sm text-text-3">
          Ask your GM to set up the follow-up template in Guest messages.
        </p>
      )}
    </div>
  )
}
