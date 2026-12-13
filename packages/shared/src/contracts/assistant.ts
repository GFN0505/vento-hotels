// Booking assistant settings (Stage 4 brick 8, spec: docs/specs/stage-4-booking-assistant.md): Set
// up booking assistant (assistant.setup) at the hotel, a personal sign-in and a connection, behind
// booking_engine. The assistant itself runs in the assistant.reply job after a guest's message
// arrives; "Let the assistant answer" is on the inbox (inbox.answer).
import { oc } from '@orpc/contract'
import {
  assistantHotelInputSchema,
  assistantRecentSchema,
  assistantSettingsSchema,
  saveAssistantInputSchema,
} from '../assistant.ts'

export const assistantContract = {
  assistant: {
    get: oc.input(assistantHotelInputSchema).output(assistantSettingsSchema),
    save: oc.input(saveAssistantInputSchema).output(assistantSettingsSchema),
    // The last 50 turns at the hotel: what it was asked, what it said, the tools and the outcome.
    recent: oc.input(assistantHotelInputSchema).output(assistantRecentSchema),
  },
}
