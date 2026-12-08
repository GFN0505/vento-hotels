// The channel-manager provider (decision 0010): every call to Channex, or to Demo channels, goes
// through this interface. Domain code (apps/api/src/channels) never imports a concrete provider, and
// no provider type leaks past it, so the provider can be swapped with a new adapter. Bookings coming
// in (fetch, acknowledge, webhooks) join in brick 5.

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

// The provider refused the call for a reason a person can act on (wrong key or property, a value it
// won't take): its message, in its words. Not retried at Connect; a push retries anyway, since the
// values are read again each time.
export class ChannelProviderRejected extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChannelProviderRejected'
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

export interface ChannelProvider {
  readonly kind: 'channex' | 'demo'
  // The property answers to this key; its name. Throws ChannelProviderRejected or ...Unavailable.
  checkConnection(credentials: ChannelCredentials): Promise<{ propertyName: string }>
  // The OTA connections the provider reports for the property (Booking.com, Expedia, Airbnb…).
  listChannels(credentials: ChannelCredentials): Promise<ProviderChannel[]>
  // The provider's room types and rate plans, to map ours to.
  listProviderRooms(credentials: ChannelCredentials): Promise<ProviderRoomsList>
  // Sends one batch, split by the provider's own size and rate limits. Returns how many values went.
  // `heartbeat` is called before each call to the provider, so a long resync keeps its claim.
  pushAri(
    credentials: ChannelCredentials,
    batch: AriBatch,
    heartbeat?: () => Promise<void>,
  ): Promise<{ values: number }>
}
