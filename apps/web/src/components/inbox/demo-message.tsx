// Local and test servers only: a made-up guest writes to the hotel, through the same path as Meta,
// on the channel picked (only those connected at the hotel are offered). Type what the guest says to
// try the booking assistant with it, or leave it empty for one of Vento's own questions.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ConversationChannel, INBOX_RULES, type InboxHotel } from '@vento/shared'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { CHANNEL_NAMES } from './channel'

type Props = { hotel: InboxHotel; onOpenChat: (id: string) => void }

export function DemoMessage(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button className="max-lg:h-11" onClick={() => setOpen(true)}>
        Send a demo message
      </Button>
      {open ? <DemoDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function DemoDialog({ hotel, onOpenChat, onClose }: Props & { onClose: () => void }) {
  const queryClient = useQueryClient()
  const id = useId()
  const channels = (['whatsapp', 'instagram'] as const).filter((c) => hotel[c])
  const [channel, setChannel] = useState<ConversationChannel>(channels[0] ?? 'whatsapp')
  const [text, setText] = useState('')
  const demo = useMutation({
    ...orpc.inbox.demoMessage.mutationOptions(),
    onSuccess: ({ conversationId }) => {
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() })
      toast.success('A demo guest wrote to the hotel', {
        action: { label: 'Open chat', onClick: () => onOpenChat(conversationId) },
      })
      onClose()
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    demo.mutate({ propertyId: hotel.id, channel, text: text.trim() || undefined })
  }
  const field =
    'w-full rounded-sm border border-input bg-surface px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring lg:text-sm'
  return (
    <Dialog
      open
      onClose={() => {
        if (!demo.isPending) onClose()
      }}
      title="Send a demo message"
      description={`A made-up guest writes to ${hotel.name}.`}
      footer={
        <>
          <Button onClick={onClose} disabled={demo.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={id} variant="primary" loading={demo.isPending}>
            Send message
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={submit} className="flex flex-col gap-4">
        {demo.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(demo.error)}
          </p>
        ) : null}
        {channels.length > 1 ? (
          <label className="flex flex-col gap-1.5 font-medium">
            Channel
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value as ConversationChannel)}
              className={`${field} h-11 lg:h-9`}
            >
              {channels.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_NAMES[c]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="font-medium">
            What the guest writes
          </label>
          <textarea
            id={`${id}-text`}
            data-autofocus
            rows={3}
            maxLength={INBOX_RULES.demoTextMax}
            value={text}
            aria-describedby={`${id}-hint`}
            onChange={(event) => setText(event.target.value)}
            className={`${field} py-2`}
          />
          <p id={`${id}-hint`} className="text-sm text-text-2">
            Leave it empty to send one of Vento's own questions.
          </p>
        </div>
      </form>
    </Dialog>
  )
}
