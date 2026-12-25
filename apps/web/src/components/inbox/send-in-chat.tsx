// Send in the chat (Stage 6), at the booking sheet's Review when booking from a chat: the
// confirmation goes back into the chat with a Paystack link for the deposit or the full amount, or
// on its own. The links need the hotel's company on Paystack. With the chat's window closed nothing
// can be posted, so the guest gets the hotel's usual confirmation instead.
import {
  CHAT_PAY_ASK_LABELS,
  CHAT_PAY_ASKS,
  type ChatPayAsk,
  type Conversation,
} from '@vento/shared'
import { cn } from '@/lib/cn'
import { CHANNEL_NAMES } from './channel'

const HINTS: Record<ChatPayAsk, string> = {
  deposit: 'The confirmation, with a Paystack link for the deposit',
  full: 'The confirmation, with a Paystack link for the whole stay',
  none: 'The confirmation only',
}

export function SendInChat({
  chat,
  value,
  onChange,
}: {
  chat: Conversation
  value: ChatPayAsk
  onChange: (ask: ChatPayAsk) => void
}) {
  if (!chat.window.open) {
    return (
      <p role="status" className="rounded-md bg-surface-2 px-3 py-2.5 text-sm text-text-2">
        The chat's reply window is closed, so nothing is posted in {CHANNEL_NAMES[chat.channel]}.
        The guest gets the hotel's usual confirmation.
      </p>
    )
  }
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[15px] font-semibold">Send in the chat</legend>
      {CHAT_PAY_ASKS.map((ask) => {
        const off = ask !== 'none' && !chat.payLinks
        return (
          <label
            key={ask}
            className={cn(
              'flex items-start gap-3 rounded-md border px-3 py-2.5',
              off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
              value === ask
                ? 'border-pri bg-pri-soft'
                : 'border-border bg-surface hover:bg-surface-2',
            )}
          >
            <input
              type="radio"
              name="send-in-chat"
              checked={value === ask}
              disabled={off}
              onChange={() => onChange(ask)}
              className="mt-1 size-4 flex-none accent-pri"
            />
            <span className="flex flex-col">
              <span className="font-medium">{CHAT_PAY_ASK_LABELS[ask]}</span>
              <span className="text-sm text-text-2">
                {off ? 'Needs Paystack for your company' : HINTS[ask]}
              </span>
            </span>
          </label>
        )
      })}
      {chat.payLinks ? (
        <p className="text-sm text-text-3">
          The hotel's transfer account is added when the hotel takes transfers. The message always
          asks guests not to send card or ID numbers.
        </p>
      ) : (
        <p className="text-sm text-text-3">
          Connect Paystack in Settings › Payments to send a payment link.
        </p>
      )}
    </fieldset>
  )
}
