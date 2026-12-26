// Channel manager: connect and send (Stage 4 brick 4, spec: docs/specs/stage-4-channel-send.md),
// behind booking_engine. Connect, refresh, mapping, full resync and disconnect need rates.edit at the hotel;
// the status line and the sync log need rate calendar read access there. demoFailNext makes Demo
// channels fail the next push (local and test servers only). Brick 5 adds Incoming, Try again and
// Send a demo booking.
import { oc } from '@orpc/contract'
import {
  channelEventRetrySchema,
  channelIncomingInputSchema,
  channelIncomingSchema,
  demoBookingInputSchema,
  demoBookingResultSchema,
} from '../channel-bookings.ts'
import {
  channelLogInputSchema,
  channelLogSchema,
  channelOkSchema,
  channelSettingsSchema,
  channelStatusSchema,
  channelsHotelSchema,
  connectChannelsSchema,
  disconnectChannelsSchema,
  saveChannelMappingSchema,
} from '../channels.ts'

export const channelsContract = {
  channels: {
    settings: oc.input(channelsHotelSchema).output(channelSettingsSchema),
    connect: oc.input(connectChannelsSchema).output(channelSettingsSchema),
    // Asks the provider again for its channels, room types and rate plans, on the saved key.
    refresh: oc.input(channelsHotelSchema).output(channelSettingsSchema),
    saveMapping: oc.input(saveChannelMappingSchema).output(channelSettingsSchema),
    resync: oc.input(channelsHotelSchema).output(channelOkSchema),
    disconnect: oc.input(disconnectChannelsSchema).output(channelSettingsSchema),
    status: oc.input(channelsHotelSchema).output(channelStatusSchema),
    log: oc.input(channelLogInputSchema).output(channelLogSchema),
    demoFailNext: oc.input(channelsHotelSchema).output(channelOkSchema),
    // Stage 4 brick 5: bookings from channels. Incoming and Try again need rates.edit at the hotel;
    // demoBooking sends one through Demo channels (local and test servers only).
    incoming: oc.input(channelIncomingInputSchema).output(channelIncomingSchema),
    retry: oc.input(channelEventRetrySchema).output(channelOkSchema),
    demoBooking: oc.input(demoBookingInputSchema).output(demoBookingResultSchema),
  },
}
