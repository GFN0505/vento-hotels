// Instagram behind an interface (decision 0011): Meta's Instagram messaging for the hotel's own
// Instagram professional account (decision 0039, Stage 4 brick 7), through the Instagram API with
// Instagram Login on graph.instagram.com: each hotel its account id and access token; in memory for
// Demo Instagram on local servers and for tests. Plain text only (no media, no templates: Instagram
// has none). The guest inbox decides whether a reply may go at all and whether it needs Meta's
// HUMAN_AGENT tag (24 hours to 7 days after the guest's last message) before calling sendText.
import { ProviderRejected } from './messaging.ts'

export type InstagramCredentials = {
  // The hotel's Instagram professional account id (IG_ID).
  accountId: string
  token: string
}

export type InstagramTextMessage = {
  // The guest's Instagram-scoped id (IGSID).
  to: string
  text: string
  // Over 24 hours since the guest last wrote: sent as a person's reply with the HUMAN_AGENT tag.
  humanAgent: boolean
}

export type InstagramProfile = { name: string | null; username: string | null }

export interface InstagramProvider {
  sendText(
    credentials: InstagramCredentials,
    message: InstagramTextMessage,
  ): Promise<{ id: string }>
  // The account's @username, or ProviderRejected with what's wrong.
  check(credentials: InstagramCredentials): Promise<{ username: string }>
  // A guest's name and @username (Meta's User Profile API); throws if Meta won't say.
  profile(credentials: InstagramCredentials, guestId: string): Promise<InstagramProfile>
}

export const TOKEN_REFUSED = 'The access token was refused. Paste a new one.'
export const INSTAGRAM_CLOSED =
  "Instagram doesn't allow replies 7 days after the guest's last message. Ask them to message again."

// Meta's subcode for a message outside the allowed window.
const OUTSIDE_WINDOW = new Set([2534022, 2018278])

export class MetaInstagramProvider implements InstagramProvider {
  readonly graphBase: string

  constructor(options: { graphBase?: string; version?: string } = {}) {
    this.graphBase = `${options.graphBase ?? 'https://graph.instagram.com'}/${options.version ?? 'v23.0'}`
  }

  private async call<T>(token: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.graphBase}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // The webhook waits on the profile call: never long.
      signal: AbortSignal.timeout(body === undefined ? 5_000 : 15_000),
    })
    const json = (await response.json().catch(() => ({}))) as T & {
      error?: { code?: number; error_subcode?: number; message?: string }
    }
    if (response.ok) return json
    const code = json.error?.code ?? 0
    if (response.status === 401 || code === 190) throw new ProviderRejected(TOKEN_REFUSED)
    if (OUTSIDE_WINDOW.has(json.error?.error_subcode ?? 0)) {
      throw new ProviderRejected(INSTAGRAM_CLOSED)
    }
    // A guest who blocked the account, or one Meta won't deliver to: Meta's own words.
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProviderRejected(json.error?.message ?? 'Instagram refused the message')
    }
    throw new Error(`Meta answered ${response.status}`)
  }

  async sendText(credentials: InstagramCredentials, message: InstagramTextMessage) {
    const answer = await this.call<{ message_id?: string }>(
      credentials.token,
      `${credentials.accountId}/messages`,
      {
        recipient: { id: message.to },
        message: { text: message.text },
        ...(message.humanAgent ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : {}),
      },
    )
    if (!answer.message_id) throw new Error('Meta gave no message id')
    return { id: answer.message_id }
  }

  async check(credentials: InstagramCredentials) {
    const answer = await this.call<{ user_id?: string | number; username?: string }>(
      credentials.token,
      'me?fields=user_id,username',
    )
    // A token for another account would answer, but for the wrong hotel; an answer that doesn't
    // say whose account it is proves nothing.
    if (answer.user_id === undefined || String(answer.user_id) !== credentials.accountId) {
      throw new ProviderRejected(
        'This token is for another Instagram account. Check the account id.',
      )
    }
    return { username: answer.username ?? '' }
  }

  async profile(credentials: InstagramCredentials, guestId: string) {
    const answer = await this.call<{ name?: string; username?: string }>(
      credentials.token,
      `${encodeURIComponent(guestId)}?fields=name,username`,
    )
    return { name: answer.name?.trim() || null, username: answer.username?.trim() || null }
  }
}

// Made-up Instagram guests (never real accounts) for Demo Instagram: the demo seed's two chats and
// the guests Send a demo message picks from. Their ids are what Meta's IGSIDs look like.
export const DEMO_INSTAGRAM_GUESTS = [
  { id: '9100000000000001', name: 'Tolu Adeyemi', username: 'tolu.travels' },
  { id: '9100000000000002', name: 'Ngozi Eze', username: 'ngozi.eats' },
  { id: '9100000000000003', name: 'Kemi Bankole', username: 'kemi.weekends' },
  { id: '9100000000000004', name: 'Femi Johnson', username: 'femi.in.lagos' },
  { id: '9100000000000005', name: 'Amaka Nwosu', username: 'amaka.and.co' },
] as const

// Demo Instagram and tests: sends kept, profiles from DEMO_INSTAGRAM_GUESTS plus any a test adds.
export class MemoryInstagramProvider implements InstagramProvider {
  readonly texts: (InstagramTextMessage & { id: string; accountId: string })[] = []
  readonly profiles = new Map<string, InstagramProfile>(
    DEMO_INSTAGRAM_GUESTS.map((g) => [g.id, { name: g.name, username: g.username }]),
  )
  // Tests: the connection check refuses this token; profile calls fail; the next text is refused
  // with this reason (as Meta refuses one), or fails as a hiccup.
  refuseToken: string | null = null
  failProfiles = false
  refuseNextText: string | null = null
  failNextText = false
  username = 'korahotels_vi'

  async sendText(credentials: InstagramCredentials, message: InstagramTextMessage) {
    if (this.refuseNextText) {
      const reason = this.refuseNextText
      this.refuseNextText = null
      throw new ProviderRejected(reason)
    }
    if (this.failNextText) {
      this.failNextText = false
      throw new Error('Meta answered 503')
    }
    const id = `aWdfZAG1-mem-${this.texts.length + 1}-${Date.now()}`
    this.texts.push({ ...message, id, accountId: credentials.accountId })
    return { id }
  }

  async check(credentials: InstagramCredentials) {
    if (credentials.token === this.refuseToken) throw new ProviderRejected(TOKEN_REFUSED)
    return { username: this.username }
  }

  async profile(_credentials: InstagramCredentials, guestId: string) {
    const found = this.profiles.get(guestId)
    if (this.failProfiles || !found) throw new Error('Meta answered 500')
    return found
  }
}
