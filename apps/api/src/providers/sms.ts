// SMS behind an interface (decision 0011): Termii on servers (decision 0039), in memory locally and
// in tests. Numbers are E.164 here; Termii takes them without the "+".
import { normalizePhone } from '@vento/shared'
import { ProviderRejected } from './messaging.ts'

export type SmsMessage = { to: string; from: string; text: string }

export interface SmsProvider {
  // False when no SMS provider is set up: messages that need SMS fail with "SMS isn't set up".
  readonly ready: boolean
  send(message: SmsMessage): Promise<{ id: string }>
}

export class NoSmsProvider implements SmsProvider {
  readonly ready = false

  async send(): Promise<{ id: string }> {
    throw new ProviderRejected("SMS isn't set up")
  }
}

// Termii (https://developers.termii.com/messaging-api): POST {base}/api/sms/send with the key in the
// body, answered with a message_id. `channel` is "dnd" for transactional messages to numbers on Do
// Not Disturb (needs a registered sender ID), "generic" otherwise.
export class TermiiSmsProvider implements SmsProvider {
  readonly ready = true
  readonly apiKey: string
  readonly baseUrl: string
  readonly channel: string

  constructor(options: { apiKey: string; baseUrl: string; channel?: string }) {
    this.apiKey = options.apiKey
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.channel = options.channel ?? 'generic'
  }

  async send(message: SmsMessage): Promise<{ id: string }> {
    const response = await fetch(`${this.baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: this.apiKey,
        to: message.to.replace(/^\+/, ''),
        from: message.from,
        sms: message.text,
        type: 'plain',
        channel: this.channel,
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await response.json().catch(() => ({}))) as {
      message_id?: string | number
      message_id_str?: string
      message?: string
    }
    const id = body.message_id_str ?? (body.message_id ? String(body.message_id) : undefined)
    if (response.ok && id) return { id }
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProviderRejected(body.message ?? 'SMS refused')
    }
    throw new Error(`Termii answered ${response.status}`)
  }
}

// Local servers (Demo) and tests: keeps what was sent; a number in `unreachable` is refused.
export class MemorySmsProvider implements SmsProvider {
  readonly ready = true
  readonly sent: (SmsMessage & { id: string })[] = []
  readonly unreachable = new Set<string>()

  async send(message: SmsMessage): Promise<{ id: string }> {
    if (this.unreachable.has(message.to)) throw new ProviderRejected('Number not reachable')
    const id = `mem-sms-${this.sent.length + 1}-${Date.now()}`
    this.sent.push({ ...message, id })
    return { id }
  }
}

// "0803 456 4567, +44 7700 900123" → their E.164 forms; blank or unreadable entries are left out.
export function smsAllowListOf(value: string | undefined): ReadonlySet<string> {
  const numbers = (value ?? '').split(',').map((entry) => normalizePhone(entry))
  return new Set(numbers.filter((n): n is string => n !== null))
}

// On a local server with a Termii key in .env (owner, 23 Dec 2026): only the numbers in
// SMS_LOCAL_ALLOW get a real SMS, compared as E.164; every other one goes where it would without a
// key (memory). Logs only that it was held, never the number or the text.
export class LocalAllowListSmsProvider implements SmsProvider {
  readonly ready = true
  readonly real: SmsProvider
  readonly fallback: SmsProvider
  readonly allowed: ReadonlySet<string>

  constructor(real: SmsProvider, fallback: SmsProvider, allowed: ReadonlySet<string>) {
    this.real = real
    this.fallback = fallback
    this.allowed = allowed
  }

  async send(message: SmsMessage): Promise<{ id: string }> {
    const to = normalizePhone(message.to)
    if (to && this.allowed.has(to)) return this.real.send(message)
    const { logger } = await import('../observability/log.ts')
    logger.info('SMS held locally')
    return this.fallback.send(message)
  }
}
