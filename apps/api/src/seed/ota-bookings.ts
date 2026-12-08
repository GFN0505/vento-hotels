// The demo's OTA bookings (spec: docs/specs/stage-4-ota-bookings.md, "Demo seed"): at Kora Victoria
// Island, through the same path as a real channel booking (a Channex-shaped revision from Demo
// channels, stored raw with its test card dropped, then worked by the desk's booking, modify and
// cancel services): one new booking, one booked then changed, one booked then cancelled, and one
// arrival for a room type with nothing left, overbooked under Needs attention. Needs the hotel on
// Demo channels (seed/channels.ts) first.
import { eq } from 'drizzle-orm'
import type { ChannelDeps } from '../channels/context.ts'
import { sendDemoBooking } from '../channels/ingest/demo.ts'
import type { Database } from '../db/client.ts'
import { channelEvents } from '../db/schema/channels.ts'
import { DemoChannelsProvider } from '../integrations/channels/mock/provider.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

const MINUTE = 60_000

export async function seedOtaBookings(
  tx: Tx,
  context: { vi: string; access: Access },
  now = new Date(),
): Promise<string[]> {
  const demo = new DemoChannelsProvider()
  // Inside the seed's transaction: each revision is worked in a savepoint of it.
  const deps: ChannelDeps = {
    db: tx as unknown as Database,
    channels: { channex: demo, demo, demoAllowed: true, allFeatures: true },
  }
  const send = (kind: 'new' | 'modify' | 'cancel' | 'overbooked', minutesAgo: number) =>
    sendDemoBooking(
      deps,
      context.access,
      { propertyId: context.vi, kind },
      new Date(now.getTime() - minutesAgo * MINUTE),
    )
  // Oldest first, a few minutes apart, so each change follows its own booking.
  await send('new', 95)
  await send('cancel', 90)
  await send('new', 70)
  await send('modify', 65)
  await send('new', 40)
  await send('overbooked', 8)
  const results = await tx
    .select({ result: channelEvents.result, message: channelEvents.message })
    .from(channelEvents)
    .where(eq(channelEvents.propertyId, context.vi))
  const wrong = results.find((r) => r.result !== 'taken' && r.result !== 'overbooked')
  if (wrong) throw new Error(`A demo OTA booking wasn't taken: ${wrong.result} ${wrong.message}`)
  if (!results.some((r) => r.result === 'overbooked')) {
    throw new Error('The demo overbooked OTA booking was taken without overbooking')
  }
  return [
    'Victoria Island has OTA bookings from Demo channels: a new one, one changed and one cancelled (Rates & channels › Channels › Incoming)',
    'One OTA arrival is overbooked (a channel sold a room the hotel no longer had): it is under Needs attention for the GM and front desk',
  ]
}
