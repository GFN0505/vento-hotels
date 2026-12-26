// The channel-manager provider (decision 0010): every call to Channex, or to Demo channels, goes
// through this interface. Domain code (apps/api/src/channels) never imports a concrete provider, and
// no provider type leaks past it, so the provider can be swapped with a new adapter. Brick 5 adds
// bookings coming in: the revisions waiting at the provider, reading one, acknowledging it, and what
// a webhook call says.

// What a connection needs for one call: the provider's property and its API key (opened from the
// sealed copy for this call only, never logged).
export type ChannelCredentials = { providerPropertyId: string; apiKey: string }

export type ProviderChannel = { id: string; name: string }

export type ProviderRoomsList = {
  roomTypes: { id: string; title: string }[]
  ratePlans: { id: string; title: string; roomTypeId: string }[]
}

// One night of a provider room type: rooms to sell (never negative).
export type AvailabilityValue = { providerRoomTypeId: string; date: string; availability: number }

// One night of a provider rate plan: the all-in price (decimal naira, "165000.00") and the three
// restrictions Vento sends (decision 0039): stop sell, closed to arrival, minimum stay on arrival.
// A rate plan Vento stops sending (mapping turned off, archived) goes once with stop sell and no
// price (`rate: null`).
export type RateValue = {
  providerRatePlanId: string
  date: string
  rate: string | null
  stopSell: boolean
  closedToArrival: boolean
  minStayArrival: number
}

export type AriBatch = {
  availability: AvailabilityValue[]
  rates: RateValue[]
  // The hotel's calendar day: providers that refuse past dates get nothing before it.
  today: string
}

export type PushResult = { values: number; taskIds: string[] }

// The provider refused the call for a reason a person can act on (wrong key or property, a value it
// won't take): its message, in its words. Not retried at Connect; a push retries anyway, since the
// values are read again each time.
export class ChannelProviderRejected extends Error {
  // The provider's HTTP status, when it answered with one.
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'ChannelProviderRejected'
    this.status = status
  }
}

// The provider didn't answer, answered 5xx or rate-limited us (429): try again later.
// `retryAfterSeconds` is the provider's own wait, when it gave one.
export class ChannelProviderUnavailable extends Error {
  readonly retryAfterSeconds: number | null

  constructor(message: string, retryAfterSeconds: number | null = null) {
    super(message)
    this.name = 'ChannelProviderUnavailable'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

// What Vento keeps of a booking revision when it arrives, read from the payload: enough to list it
// and order it even when the rest can't be worked. Any field the payload lacks is null.
export type RevisionSummary = {
  providerRevisionId: string
  providerBookingId: string | null
  kind: 'new' | 'modified' | 'cancelled' | null
  channelName: string | null
  channelReference: string | null
  // The provider's time for the revision as sortable text with microseconds.
  revisionAt: string | null
}

// A revision as fetched: its summary and the payload to store, card data already removed.
export type FetchedRevision = { summary: RevisionSummary; raw: Record<string, unknown> }

// One room of a booking, as the channel sold it: the provider's room type and rate plan (null when
// the provider couldn't map them), the nights with their prices (decimal, the channel's currency)
// and the party.
export type RevisionRoom = {
  providerRoomTypeId: string | null
  providerRatePlanId: string | null
  arrival: string
  departure: string
  adults: number
  children: number
  nights: { date: string; price: string }[]
}

// A booking revision in Vento's terms (parsed from the stored payload).
export type BookingRevision = RevisionSummary & {
  kind: 'new' | 'modified' | 'cancelled'
  channelName: string
  channelReference: string
  revisionAt: string
  arrival: string
  departure: string
  currency: string
  total: string | null
  // Who collects the money: the OTA, the hotel, or not said.
  paidBy: 'ota' | 'hotel' | null
  guest: { firstName: string; lastName: string; email: string | null; phone: string | null }
  notes: string | null
  rooms: RevisionRoom[]
}

// The payload can't be worked: why, in words a GM can act on.
export class RevisionUnreadable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RevisionUnreadable'
  }
}

// What a webhook call says: a booking revision to fetch (its id when the call names one), or
// something Vento doesn't act on.
export type WebhookNotice =
  | { kind: 'booking'; providerRevisionId: string | null }
  | { kind: 'other' }

export interface ChannelProvider {
  readonly kind: 'channex' | 'demo'
  // The property answers to this key; its name. Throws ChannelProviderRejected or ...Unavailable.
  checkConnection(credentials: ChannelCredentials): Promise<{ propertyName: string }>
  // The OTA connections the provider reports for the property (Booking.com, Expedia, Airbnb…).
  listChannels(credentials: ChannelCredentials): Promise<ProviderChannel[]>
  // The provider's room types and rate plans, to map ours to.
  listProviderRooms(credentials: ChannelCredentials): Promise<ProviderRoomsList>
  // Sends one batch, split by the provider's own size and rate limits. Returns how many values went
  // and the provider's reference for each call. A refused value doesn't hold back the rest: every
  // call is made, then the first refusal is thrown.
  // `heartbeat` is called before each call to the provider, so a long resync keeps its claim.
  pushAri(
    credentials: ChannelCredentials,
    batch: AriBatch,
    heartbeat?: () => Promise<void>,
  ): Promise<PushResult>
  // Booking revisions not yet acknowledged, oldest first (card data removed).
  fetchRevisions(credentials: ChannelCredentials): Promise<FetchedRevision[]>
  // Tells the provider a revision is stored and worked: it stops sending it.
  ackRevision(credentials: ChannelCredentials, providerRevisionId: string): Promise<void>
  // Reads a stored payload; throws RevisionUnreadable with the reason.
  parseRevision(raw: unknown): BookingRevision
  // Reads a webhook call's body (already authenticated by the URL's secret).
  parseWebhook(body: unknown): WebhookNotice
}
