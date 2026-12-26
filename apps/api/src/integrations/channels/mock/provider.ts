// Demo channels: the `mock` provider (decision 0010) for tests, local servers and sales demos. No
// network: it reports Booking.com, Expedia and Airbnb, records every push in memory, and can be told
// to fail the next push for a property (tests, and the demo's "what a failure looks like"). Allowed
// on local and test servers only; the push job refuses it elsewhere. Bookings (brick 5) don't wait
// at Demo channels: "Send a demo booking" stores a Channex-shaped revision straight away
// (mock/bookings.ts), so the same reading code works it.
import { parseChannexRevision } from '../channex/bookings.ts'
import type {
  AriBatch,
  BookingRevision,
  ChannelCredentials,
  ChannelProvider,
  FetchedRevision,
  ProviderChannel,
  ProviderRoomsList,
  PushResult,
  WebhookNotice,
} from '../provider.ts'
import { ChannelProviderUnavailable } from '../provider.ts'

export const DEMO_CHANNELS: readonly ProviderChannel[] = [
  { id: 'booking_com', name: 'Booking.com' },
  { id: 'expedia', name: 'Expedia' },
  { id: 'airbnb', name: 'Airbnb' },
]

export const DEMO_FAILURE = 'Demo channels: the provider is down (as asked). Retrying.'

export type RecordedPush = { providerPropertyId: string; at: Date; batch: AriBatch }

export class DemoChannelsProvider implements ChannelProvider {
  readonly kind = 'demo' as const
  readonly pushes: RecordedPush[] = []
  readonly #failNext = new Set<string>()

  async checkConnection(credentials: ChannelCredentials) {
    return { propertyName: `Demo property ${credentials.providerPropertyId.slice(0, 8)}` }
  }

  async listChannels(): Promise<ProviderChannel[]> {
    return [...DEMO_CHANNELS]
  }

  // Demo channels fills the provider's ids in from ours when the mapping is saved.
  async listProviderRooms(): Promise<ProviderRoomsList> {
    return { roomTypes: [], ratePlans: [] }
  }

  failNextPush(providerPropertyId: string): void {
    this.#failNext.add(providerPropertyId)
  }

  async pushAri(
    credentials: ChannelCredentials,
    batch: AriBatch,
    heartbeat?: () => Promise<void>,
  ): Promise<PushResult> {
    await heartbeat?.()
    if (this.#failNext.delete(credentials.providerPropertyId)) {
      throw new ChannelProviderUnavailable(DEMO_FAILURE)
    }
    this.pushes.push({ providerPropertyId: credentials.providerPropertyId, at: new Date(), batch })
    return { values: batch.availability.length + batch.rates.length, taskIds: [] }
  }

  // The last value recorded for a room type or rate plan on a night (tests).
  lastAvailability(providerPropertyId: string, providerRoomTypeId: string, date: string) {
    for (const push of [...this.pushes].reverse()) {
      if (push.providerPropertyId !== providerPropertyId) continue
      const found = push.batch.availability.find(
        (v) => v.providerRoomTypeId === providerRoomTypeId && v.date === date,
      )
      if (found) return found.availability
    }
    return undefined
  }

  lastRate(providerPropertyId: string, providerRatePlanId: string, date: string) {
    for (const push of [...this.pushes].reverse()) {
      if (push.providerPropertyId !== providerPropertyId) continue
      const found = push.batch.rates.find(
        (v) => v.providerRatePlanId === providerRatePlanId && v.date === date,
      )
      if (found) return found
    }
    return undefined
  }

  async fetchRevisions(): Promise<FetchedRevision[]> {
    return []
  }

  // Acknowledgements recorded for tests.
  readonly acked: string[] = []

  async ackRevision(_credentials: ChannelCredentials, providerRevisionId: string): Promise<void> {
    this.acked.push(providerRevisionId)
  }

  parseRevision(raw: unknown): BookingRevision {
    return parseChannexRevision(raw)
  }

  parseWebhook(): WebhookNotice {
    return { kind: 'other' }
  }

  pushesFor(providerPropertyId: string): RecordedPush[] {
    return this.pushes.filter((push) => push.providerPropertyId === providerPropertyId)
  }
}
