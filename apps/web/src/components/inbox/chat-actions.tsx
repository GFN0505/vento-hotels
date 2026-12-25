// What can be done to a chat: Take over (asking first when someone else is handling it) or Hand
// back, Assign, New reservation and Delete chat (and, on local servers, Demo: guest pays the link). The API checks each one; these buttons only show
// what the person may use.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Conversation } from '@vento/shared'
import { lazy, Suspense, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { orpc } from '@/lib/api'
import { errorCode, problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { AssignDialog } from './assign-dialog'

const ChatBooking = lazy(() => import('./chat-booking').then((m) => ({ default: m.ChatBooking })))

type Props = {
  chat: Conversation
  meId: string | undefined
  settle: (next: Conversation) => void
  onDone: (words: string) => void
  onDeleted: () => void
}

export function ChatActions({ chat, meId, settle, onDone, onDeleted }: Props) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState<'confirm' | 'assign' | 'book' | 'delete'>()
  const [deleteError, setDeleteError] = useState<string>()
  const failed = (error: unknown) => toast.error(problemMessage(error))
  const takeOver = useMutation({
    ...orpc.inbox.takeOver.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      setOpen(undefined)
      onDone('You are handling this chat')
    },
    onError: (error) => {
      // Someone took it in the meantime: the refreshed chat names them and asks again.
      if (errorCode(error) === 'HANDLED_BY_OTHER') {
        void queryClient.invalidateQueries({ queryKey: orpc.inbox.open.key() })
        setOpen('confirm')
        return
      }
      failed(error)
    },
  })
  const handBack = useMutation({
    ...orpc.inbox.handBack.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      onDone('Chat handed back: unassigned')
    },
    onError: failed,
  })
  // Stage 6, local and test servers: Demo Paystack pays the chat's waiting link.
  const demoPay = useMutation({
    ...orpc.inbox.demoChatPay.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      onDone('Demo payment received')
    },
    onError: failed,
  })
  // Brick 8: give the chat back to the booking assistant.
  const letAssistant = useMutation({
    ...orpc.inbox.letAssistantAnswer.mutationOptions(),
    onSuccess: (next) => {
      settle(next)
      onDone('The assistant answers this chat again')
    },
    onError: failed,
  })
  const remove = useMutation({
    ...orpc.inbox.delete.mutationOptions(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() })
      toast.success('Chat deleted')
      onDeleted()
    },
    onError: (error) => setDeleteError(problemMessage(error)),
  })
  const mine = chat.handler?.memberId === meId
  const other = chat.handler && !mine ? chat.handler : undefined
  const busy = takeOver.isPending || handBack.isPending || letAssistant.isPending

  return (
    <div className="flex flex-wrap gap-2">
      {mine ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          loading={handBack.isPending}
          onClick={() => handBack.mutate({ conversationId: chat.id })}
        >
          Hand back
        </Button>
      ) : (
        <Button
          variant={other ? 'default' : 'primary'}
          className="max-lg:h-11"
          disabled={!online || busy}
          loading={takeOver.isPending && !open}
          onClick={() =>
            other ? setOpen('confirm') : takeOver.mutate({ conversationId: chat.id })
          }
        >
          Take over
        </Button>
      )}
      {chat.assistant.on && !chat.assistant.answering && chat.window.state === 'open' ? (
        <Button
          className="max-lg:h-11"
          disabled={!online || busy}
          loading={letAssistant.isPending}
          onClick={() => letAssistant.mutate({ conversationId: chat.id })}
        >
          Let the assistant answer
        </Button>
      ) : null}
      <Button className="max-lg:h-11" disabled={!online} onClick={() => setOpen('assign')}>
        Assign
      </Button>
      {chat.canBook ? (
        <Button className="max-lg:h-11" disabled={!online} onClick={() => setOpen('book')}>
          New reservation
        </Button>
      ) : null}
      {chat.demoPayLink ? (
        <Button
          variant="ghost"
          className="max-lg:h-11"
          disabled={!online}
          loading={demoPay.isPending}
          onClick={() => demoPay.mutate({ conversationId: chat.id })}
        >
          Demo: guest pays the link
        </Button>
      ) : null}
      {chat.canDelete ? (
        <Button
          variant="ghost"
          className="text-ro max-lg:h-11 sm:ml-auto"
          disabled={!online}
          onClick={() => {
            setDeleteError(undefined)
            setOpen('delete')
          }}
        >
          Delete chat
        </Button>
      ) : null}

      <Dialog
        open={open === 'confirm'}
        onClose={() => setOpen(undefined)}
        title={`${other?.name ?? 'Someone'} is handling this. Take over?`}
        description={`${other?.name ?? 'They'} will see that you took it.`}
        footer={
          <>
            <Button onClick={() => setOpen(undefined)} disabled={takeOver.isPending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={takeOver.isPending}
              onClick={() => takeOver.mutate({ conversationId: chat.id, from: other?.memberId })}
            >
              Take over
            </Button>
          </>
        }
      >
        <p className="text-text-2">The chat moves to your Mine list.</p>
      </Dialog>
      {open === 'assign' ? (
        <AssignDialog
          chat={chat}
          onClose={() => setOpen(undefined)}
          onAssigned={(next, name) => {
            settle(next)
            setOpen(undefined)
            toast.success(`Assigned to ${name}`)
          }}
        />
      ) : null}
      {open === 'book' ? (
        <Suspense fallback={null}>
          <ChatBooking chat={chat} onClose={() => setOpen(undefined)} />
        </Suspense>
      ) : null}
      <ReasonDialog
        open={open === 'delete'}
        title={`Delete the chat with ${chat.guestName}?`}
        description="For a guest who asked to be forgotten. Every message goes now and can't be brought back."
        label="Reason"
        hint="Recorded with your name. The messages aren't kept."
        confirmLabel="Delete chat"
        destructive
        maxLength={300}
        pending={remove.isPending}
        error={deleteError}
        onConfirm={(reason) => remove.mutate({ conversationId: chat.id, reason })}
        onClose={() => setOpen(undefined)}
      />
    </div>
  )
}
