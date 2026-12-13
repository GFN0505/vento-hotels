// Guest messages (Stage 4 brick 3, spec: docs/specs/stage-4-guest-messages.md): the templates and
// channels (Set up guest messages, a personal sign-in), the log and Send again (reservation readers),
// behind guests_sales. Delivery webhooks and the email's opt-out page are outside /rpc.
import { oc } from '@orpc/contract'
import {
  guestMessageLogInputSchema,
  guestMessageLogSchema,
  guestMessageRowSchema,
  guestMessageSettingsSchema,
  guestMessagesHotelSchema,
  resendGuestMessageSchema,
  saveGuestMessageChannelsSchema,
  saveGuestMessageTemplateSchema,
  saveInstagramSchema,
  sendTestMessageSchema,
  sendTestResultSchema,
} from '../guest-messages.ts'

export const guestMessagesContract = {
  guestMessages: {
    settings: oc.input(guestMessagesHotelSchema).output(guestMessageSettingsSchema),
    saveTemplate: oc.input(saveGuestMessageTemplateSchema).output(guestMessageSettingsSchema),
    saveChannels: oc.input(saveGuestMessageChannelsSchema).output(guestMessageSettingsSchema),
    checkWhatsApp: oc.input(guestMessagesHotelSchema).output(guestMessageSettingsSchema),
    useDemoWhatsApp: oc.input(guestMessagesHotelSchema).output(guestMessageSettingsSchema),
    // Stage 4 brick 7: the hotel's Instagram account for the guest inbox.
    saveInstagram: oc.input(saveInstagramSchema).output(guestMessageSettingsSchema),
    checkInstagram: oc.input(guestMessagesHotelSchema).output(guestMessageSettingsSchema),
    useDemoInstagram: oc.input(guestMessagesHotelSchema).output(guestMessageSettingsSchema),
    sendTest: oc.input(sendTestMessageSchema).output(sendTestResultSchema),
    log: oc.input(guestMessageLogInputSchema).output(guestMessageLogSchema),
    resend: oc.input(resendGuestMessageSchema).output(guestMessageRowSchema),
  },
}
