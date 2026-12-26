// ChannexProvider: a typed fetch wrapper over Channex's API v1 (docs.channex.io), authenticated with
// the `user-api-key` header (the hotel's key, never logged). Base URL from CHANNEX_BASE_URL
// (https://staging.channex.io/api/v1 for the sandbox, https://app.channex.io/api/v1 in production).
// Rate limits as Channex documents them: 10 POST /availability and 10 POST /restrictions per minute
// per property (separate counters), so this keeps its own sliding window per property and endpoint
// and waits for a slot; a 429 is ChannelProviderUnavailable with Channex's Retry-After. Lists page
// 100 at a time (Channex's maximum). Values go in batches of BATCH_SIZE (far under the 10 MB limit).

import {
  type AriBatch,
  type BookingRevision,
  type ChannelCredentials,
  type ChannelProvider,
  ChannelProviderRejected,
  ChannelProviderUnavailable,
  type FetchedRevision,
  type ProviderChannel,
  type ProviderRoomsList,
  type PushResult,
  type WebhookNotice,
} from '../provider.ts'
import { parseChannexRevision, parseChannexWebhook, revisionsOf } from './bookings.ts'
import {
  ariResultSchema,
  availabilityItems,
  channelsOf,
  channelsSchema,
  errorText,
  propertySchema,
  ratePlanOptionsSchema,
  restrictionItems,
  roomsOf,
  roomTypeOptionsSchema,
  taskIdsSchema,
  warningMessage,
} from './mapping.ts'

export const CHANNEX_STAGING_URL = 'https://staging.channex.io/api/v1'
// Big enough that a full resync is one call per endpoint for nearly every hotel (certification
// expects 2 calls); about 2 MB at most.
export const BATCH_SIZE = 10_000
// Channex: 10 ARI updates per minute per property, per endpoint.
export const ARI_CALLS_PER_MINUTE = 10
const TIMEOUT_MS = 15_000
const PAGE_LIMIT = 100
// The feed pages at most this many revisions per pull; the rest come on the next.
const FEED_PAGES = 10

export const WRONG_CREDENTIALS = "Channex didn't accept that property id and key."
export const NOT_ANSWERING = "Channex isn't answering. Try again in a minute."

export type ChannexSettings = {
  baseUrl: string
  // Tests stand in for the network and the clock.
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

type Endpoint = 'availability' | 'restrictions'

export class ChannexProvider implements ChannelProvider {
  readonly kind = 'channex' as const
  readonly #settings: ChannexSettings
  // property:endpoint → times of the calls made in the last minute.
  readonly #calls = new Map<string, number[]>()

  constructor(settings: ChannexSettings) {
    this.#settings = settings
  }

  async #request(
    credentials: ChannelCredentials,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const fetcher = this.#settings.fetch ?? fetch
    let response: Response
    try {
      response = await fetcher(`${this.#settings.baseUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers: {
          'user-api-key': credentials.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new ChannelProviderUnavailable(NOT_ANSWERING)
    }
    const parsed: unknown = await response.json().catch(() => null)
    if (response.ok) return parsed
    const text = errorText(parsed)
    if (response.status === 401 || response.status === 403) {
      throw new ChannelProviderRejected(WRONG_CREDENTIALS)
    }
    if (response.status === 429) {
      const wait = Number(response.headers.get('retry-after'))
      throw new ChannelProviderUnavailable(
        'Channex asked us to slow down (too many updates this minute).',
        Number.isFinite(wait) && wait > 0 ? wait : null,
      )
    }
    if (response.status >= 500) throw new ChannelProviderUnavailable(NOT_ANSWERING)
    if (response.status === 404 && path.startsWith('/properties/')) {
      throw new ChannelProviderRejected(WRONG_CREDENTIALS)
    }
    throw new ChannelProviderRejected(
      text ?? `Channex refused the request (${response.status}).`,
      response.status,
    )
  }

  async #page<T>(
    credentials: ChannelCredentials,
    path: string,
    parse: (body: unknown) => { items: T[]; total: number | undefined },
  ): Promise<T[]> {
    const items: T[] = []
    for (let page = 1; page <= 50; page++) {
      const glue = path.includes('?') ? '&' : '?'
      const body = await this.#request(
        credentials,
        'GET',
        `${path}${glue}pagination[page]=${page}&pagination[limit]=${PAGE_LIMIT}`,
      )
      const { items: found, total } = parse(body)
      items.push(...found)
      // Channex's meta.total says when the list ends; without it, a short page does.
      if (found.length === 0) break
      if (total !== undefined ? items.length >= total : found.length < PAGE_LIMIT) break
    }
    return items
  }

  async checkConnection(credentials: ChannelCredentials) {
    const body = await this.#request(
      credentials,
      'GET',
      `/properties/${encodeURIComponent(credentials.providerPropertyId)}`,
    )
    const parsed = propertySchema.safeParse(body)
    if (!parsed.success) throw new ChannelProviderUnavailable(NOT_ANSWERING)
    return { propertyName: parsed.data.data.attributes.title }
  }

  async listChannels(credentials: ChannelCredentials): Promise<ProviderChannel[]> {
    const id = encodeURIComponent(credentials.providerPropertyId)
    return this.#page(credentials, `/channels?filter[property_id]=${id}`, (body) => {
      const parsed = channelsSchema.parse(body)
      return { items: channelsOf(parsed), total: parsed.meta?.total }
    })
  }

  async listProviderRooms(credentials: ChannelCredentials): Promise<ProviderRoomsList> {
    const id = encodeURIComponent(credentials.providerPropertyId)
    // The options lists come without pagination limits (Channex docs).
    const [rooms, plans] = await Promise.all([
      this.#request(credentials, 'GET', `/room_types/options?filter[property_id]=${id}`),
      this.#request(credentials, 'GET', `/rate_plans/options?filter[property_id]=${id}`),
    ])
    return roomsOf(
      credentials.providerPropertyId,
      roomTypeOptionsSchema.parse(rooms),
      ratePlanOptionsSchema.parse(plans),
    )
  }

  // Waits until this property has a free call on this endpoint within Channex's per-minute limit.
  async #slot(propertyId: string, endpoint: Endpoint) {
    const now = this.#settings.now ?? Date.now
    const sleep = this.#settings.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    const key = `${propertyId}:${endpoint}`
    for (;;) {
      const recent = (this.#calls.get(key) ?? []).filter((at) => now() - at < 60_000)
      if (recent.length < ARI_CALLS_PER_MINUTE) {
        recent.push(now())
        this.#calls.set(key, recent)
        return
      }
      await sleep(60_000 - (now() - (recent[0] ?? now())) + 50)
    }
  }

  // Every call is made even when Channex refuses one (its other values still count, and a refused
  // price must not stop the rest); refusals are collected. No answer, a 429 or a wrong key stops it.
  async #send(
    credentials: ChannelCredentials,
    endpoint: Endpoint,
    values: readonly unknown[],
    heartbeat: (() => Promise<void>) | undefined,
    outcome: { taskIds: string[]; refusals: ChannelProviderRejected[] },
  ) {
    for (let start = 0; start < values.length; start += BATCH_SIZE) {
      await this.#slot(credentials.providerPropertyId, endpoint)
      await heartbeat?.()
      let body: unknown
      try {
        body = await this.#request(credentials, 'POST', `/${endpoint}`, {
          values: values.slice(start, start + BATCH_SIZE),
        })
      } catch (error) {
        if (!(error instanceof ChannelProviderRejected) || error.message === WRONG_CREDENTIALS) {
          throw error
        }
        outcome.refusals.push(error)
        continue
      }
      const tasks = taskIdsSchema.safeParse(body).data?.data ?? []
      outcome.taskIds.push(...tasks.map((task) => task.id))
      const warnings = ariResultSchema.safeParse(body).data?.meta?.warnings ?? []
      const message = warningMessage(warnings)
      if (message) outcome.refusals.push(new ChannelProviderRejected(message))
    }
  }

  async pushAri(
    credentials: ChannelCredentials,
    batch: AriBatch,
    heartbeat?: () => Promise<void>,
  ): Promise<PushResult> {
    const availability = availabilityItems(
      credentials.providerPropertyId,
      batch.availability,
      batch.today,
    )
    const restrictions = restrictionItems(credentials.providerPropertyId, batch.rates, batch.today)
    const outcome = { taskIds: [] as string[], refusals: [] as ChannelProviderRejected[] }
    // Availability first: a sold-out night closes before its price moves.
    if (availability.length) {
      await this.#send(credentials, 'availability', availability, heartbeat, outcome)
    }
    if (restrictions.length) {
      await this.#send(credentials, 'restrictions', restrictions, heartbeat, outcome)
    }
    const [refused] = outcome.refusals
    if (refused) throw refused
    return { values: availability.length + restrictions.length, taskIds: outcome.taskIds }
  }

  // The revisions not yet acknowledged, oldest first. Acknowledged ones leave the feed, so the first
  // page is read again until it is empty or FEED_PAGES pages were read.
  async fetchRevisions(credentials: ChannelCredentials): Promise<FetchedRevision[]> {
    const id = encodeURIComponent(credentials.providerPropertyId)
    const out: FetchedRevision[] = []
    const seen = new Set<string>()
    for (let page = 1; page <= FEED_PAGES; page++) {
      const body = await this.#request(
        credentials,
        'GET',
        `/booking_revisions/feed?filter[property_id]=${id}&order[inserted_at]=asc&pagination[page]=${page}&pagination[limit]=${PAGE_LIMIT}`,
      )
      let found: FetchedRevision[]
      try {
        found = revisionsOf(body)
      } catch {
        throw new ChannelProviderUnavailable(NOT_ANSWERING)
      }
      const fresh = found.filter((r) => !seen.has(r.summary.providerRevisionId))
      for (const r of fresh) seen.add(r.summary.providerRevisionId)
      out.push(...fresh)
      if (found.length < PAGE_LIMIT || fresh.length === 0) break
    }
    return out
  }

  async ackRevision(credentials: ChannelCredentials, providerRevisionId: string): Promise<void> {
    try {
      await this.#request(
        credentials,
        'POST',
        `/booking_revisions/${encodeURIComponent(providerRevisionId)}/ack`,
      )
    } catch (error) {
      // Already gone from Channex (acknowledged before, or removed): nothing more to tell it.
      if (error instanceof ChannelProviderRejected && error.status === 404) return
      throw error
    }
  }

  parseRevision(raw: unknown): BookingRevision {
    return parseChannexRevision(raw)
  }

  parseWebhook(body: unknown): WebhookNotice {
    return parseChannexWebhook(body)
  }
}
