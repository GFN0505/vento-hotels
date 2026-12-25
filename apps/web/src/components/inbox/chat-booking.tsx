// New reservation from a chat: the existing booking sheet with the chat's hotel, its guest (the
// profile the number matched, or the name and number from WhatsApp, or the name from Instagram,
// which gives no number) and the chat's channel as the source. Booked, the chat stays open and
// shows "Booked VI-2612-0041". Stage 6: Review asks what goes back into the chat (the
// confirmation with a deposit or full-amount Paystack link, or the confirmation only); once
// booked it's sent through the inbox. The booking is kept even if the chat message isn't sent,
// and the toast offers Send again.
import { useQueryClient } from '@tanstack/react-query'
import { type ChatPayAsk, type Conversation, newId } from '@vento/shared'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { BookingSheet, type ChatPreset } from '@/components/reservations/new/booking-sheet'
import { useProperty } from '@/components/shell/property-context'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { firstWord, splitName } from './format'
import { SendInChat } from './send-in-chat'

export function ChatBooking({ chat, onClose }: { chat: Conversation; onClose: () => void }) {
  const { properties } = useProperty()
  const queryClient = useQueryClient()
  const hotel = properties.find((p) => p.id === chat.propertyId)
  const [ask, setAsk] = useState<ChatPayAsk>(chat.payLinks ? 'deposit' : 'none')
  // Read when booked: the sheet closes first, so the choice is kept outside React's render.
  const asked = useRef(ask)
  asked.current = ask
  const sendBack = useMemo(
    () => <SendInChat chat={chat} value={ask} onChange={setAsk} />,
    [chat, ask],
  )
  const preset: ChatPreset = useMemo(
    () => ({
      conversationId: chat.id,
      source: chat.channel,
      hotelId: chat.propertyId,
      businessDate: hotel?.businessDate ?? new Date().toISOString().slice(0, 10),
      guest: chat.guest ?? undefined,
      ...splitName(chat.whatsappName),
      maskedPhone: chat.maskedPhone,
      sendBack,
    }),
    [
      chat.id,
      chat.channel,
      chat.propertyId,
      chat.guest,
      chat.whatsappName,
      chat.maskedPhone,
      hotel?.businessDate,
      sendBack,
    ],
  )
  const refresh = () => void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() })
  // Outside the sheet's life (it has closed by now): a plain call, its own toasts.
  const sendToChat = (booked: { id: string; number: string }, key: string) => {
    const who = firstWord(chat.guestName)
    api.inbox
      .sendBooking({
        conversationId: chat.id,
        reservationId: booked.id,
        ask: asked.current,
        idempotencyKey: key,
      })
      .then(() => {
        toast.success(`Sent to ${who} in the chat`)
        refresh()
      })
      .catch((error: unknown) => {
        toast.error(
          `Booked ${booked.number}. Couldn't send it in the chat: ${problemMessage(error)}`,
          {
            duration: 20_000,
            // The same key: a send that did land is found again, never posted twice.
            action: { label: 'Send again', onClick: () => sendToChat(booked, key) },
          },
        )
        refresh()
      })
  }
  return (
    <BookingSheet
      chat={preset}
      onClose={onClose}
      // The sheet says "Booked …" itself; the chat reloads to show its line.
      onBooked={(booked) => {
        refresh()
        if (chat.window.open) sendToChat(booked, newId())
      }}
    />
  )
}
