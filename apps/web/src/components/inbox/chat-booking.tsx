// New reservation from a chat: the existing booking sheet with the chat's hotel, its guest (the
// profile the number matched, or the name and number from WhatsApp, or the name from Instagram,
// which gives no number) and the chat's channel as the source. Booked, the chat stays open and
// shows "Booked VI-2612-0041".
import { useQueryClient } from '@tanstack/react-query'
import type { Conversation } from '@vento/shared'
import { useMemo } from 'react'
import { BookingSheet, type ChatPreset } from '@/components/reservations/new/booking-sheet'
import { useProperty } from '@/components/shell/property-context'
import { orpc } from '@/lib/api'
import { splitName } from './format'

export function ChatBooking({ chat, onClose }: { chat: Conversation; onClose: () => void }) {
  const { properties } = useProperty()
  const queryClient = useQueryClient()
  const hotel = properties.find((p) => p.id === chat.propertyId)
  const preset: ChatPreset = useMemo(
    () => ({
      conversationId: chat.id,
      source: chat.channel,
      hotelId: chat.propertyId,
      businessDate: hotel?.businessDate ?? new Date().toISOString().slice(0, 10),
      guest: chat.guest ?? undefined,
      ...splitName(chat.whatsappName),
      maskedPhone: chat.maskedPhone,
    }),
    [
      chat.id,
      chat.channel,
      chat.propertyId,
      chat.guest,
      chat.whatsappName,
      chat.maskedPhone,
      hotel?.businessDate,
    ],
  )
  return (
    <BookingSheet
      chat={preset}
      onClose={onClose}
      // The sheet says "Booked …" itself; the chat reloads to show its line.
      onBooked={() => void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() })}
    />
  )
}
