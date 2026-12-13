// WhatsApp behind an interface (decision 0011): Meta's WhatsApp Business Cloud API (decision 0039),
// each hotel with its own number, business account and access token; in memory for Demo WhatsApp
// on local servers and for tests. Business-initiated messages must be approved templates (a name
// and its body parameters); free text (sendText) only answers a guest inside WhatsApp's 24-hour
// window, which the guest inbox checks before calling it (Stage 4 brick 6).
import type { WhatsAppTemplateStatus } from '@vento/shared'
import { ProviderRejected } from './messaging.ts'

export type WhatsAppCredentials = {
  phoneNumberId: string
  businessAccountId: string
  token: string
}
export type WhatsAppTemplateMessage = {
  // E.164.
  to: string
  template: string
  language: string
  parameters: string[]
}

export type WhatsAppTextMessage = {
  // E.164.
  to: string
  text: string
}

export interface WhatsAppProvider {
  // A plain text reply (no link preview), for a guest who wrote in the last 24 hours.
  sendText(credentials: WhatsAppCredentials, message: WhatsAppTextMessage): Promise<{ id: string }>
  sendTemplate(
    credentials: WhatsAppCredentials,
    message: WhatsAppTemplateMessage,
  ): Promise<{ id: string }>
  // The number's display phone, or ProviderRejected with what's wrong.
  check(credentials: WhatsAppCredentials): Promise<{ displayPhone: string }>
  templateStatuses(
    credentials: WhatsAppCredentials,
    names: readonly string[],
  ): Promise<Record<string, WhatsAppTemplateStatus>>
}

// Meta's codes for a number that can't get the message on WhatsApp (not on WhatsApp, or Meta
// chose not to deliver), and for a template that isn't there or isn't approved: SMS instead.
const UNDELIVERABLE = new Set([131026, 131047, 131049, 132000, 132001, 132005, 132007, 132015])

export class MetaWhatsAppProvider implements WhatsAppProvider {
  readonly graphBase: string

  constructor(options: { graphBase?: string; version?: string } = {}) {
    this.graphBase = `${options.graphBase ?? 'https://graph.facebook.com'}/${options.version ?? 'v23.0'}`
  }

  private async call<T>(token: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.graphBase}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    })
    const json = (await response.json().catch(() => ({}))) as T & {
      error?: { code?: number; message?: string; error_data?: { details?: string } }
    }
    if (response.ok) return json
    const code = json.error?.code ?? 0
    if (response.status === 401 || code === 190) {
      throw new ProviderRejected('The access token was refused. Paste a new one.')
    }
    // A free-text reply outside the 24-hour window (templates never get this).
    if (code === 131047) {
      throw new ProviderRejected(
        'Over 24 hours since the guest last wrote. Send the follow-up template.',
        { undeliverable: true },
      )
    }
    if (UNDELIVERABLE.has(code)) {
      throw new ProviderRejected('Not on WhatsApp', { undeliverable: true })
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProviderRejected(json.error?.message ?? 'WhatsApp refused the message')
    }
    throw new Error(`Meta answered ${response.status}`)
  }

  async sendText(credentials: WhatsAppCredentials, message: WhatsAppTextMessage) {
    const answer = await this.call<{ messages?: { id: string }[] }>(
      credentials.token,
      `${credentials.phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: message.to.replace(/^\+/, ''),
        type: 'text',
        text: { preview_url: false, body: message.text },
      },
    )
    const id = answer.messages?.[0]?.id
    if (!id) throw new Error('Meta gave no message id')
    return { id }
  }

  async sendTemplate(credentials: WhatsAppCredentials, message: WhatsAppTemplateMessage) {
    const answer = await this.call<{ messages?: { id: string }[] }>(
      credentials.token,
      `${credentials.phoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: message.to.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: message.template,
          language: { code: message.language },
          components: [
            {
              type: 'body',
              parameters: message.parameters.map((text) => ({ type: 'text', text })),
            },
          ],
        },
      },
    )
    const id = answer.messages?.[0]?.id
    if (!id) throw new Error('Meta gave no message id')
    return { id }
  }

  async check(credentials: WhatsAppCredentials) {
    const answer = await this.call<{ display_phone_number?: string }>(
      credentials.token,
      `${credentials.phoneNumberId}?fields=display_phone_number,verified_name`,
    )
    return { displayPhone: answer.display_phone_number ?? '' }
  }

  async templateStatuses(credentials: WhatsAppCredentials, names: readonly string[]) {
    const answer = await this.call<{ data?: { name: string; status: string }[] }>(
      credentials.token,
      `${credentials.businessAccountId}/message_templates?fields=name,status&limit=200`,
    )
    const found = new Map((answer.data ?? []).map((t) => [t.name, t.status.toUpperCase()]))
    return Object.fromEntries(
      names.map((name) => {
        const status = found.get(name)
        const mapped: WhatsAppTemplateStatus =
          status === 'APPROVED'
            ? 'approved'
            : status === 'REJECTED' || status === 'DISABLED' || status === 'PAUSED'
              ? 'rejected'
              : status
                ? 'pending'
                : 'not_set_up'
        return [name, mapped]
      }),
    )
  }
}

// Demo WhatsApp and tests: every template approved, sends kept; numbers in `notOnWhatsApp` are
// refused as undeliverable, like Meta's 131026.
export class MemoryWhatsAppProvider implements WhatsAppProvider {
  readonly sent: (WhatsAppTemplateMessage & { id: string; phoneNumberId: string })[] = []
  readonly texts: (WhatsAppTextMessage & { id: string; phoneNumberId: string })[] = []
  readonly notOnWhatsApp = new Set<string>()
  // Tests set this to make the connection check fail.
  refuseToken: string | null = null
  // Tests: the next text is refused with this reason (as Meta refuses one), or fails as a hiccup.
  refuseNextText: string | null = null
  failNextText = false

  async sendText(credentials: WhatsAppCredentials, message: WhatsAppTextMessage) {
    if (this.refuseNextText) {
      const reason = this.refuseNextText
      this.refuseNextText = null
      throw new ProviderRejected(reason)
    }
    if (this.failNextText) {
      this.failNextText = false
      throw new Error('Meta answered 503')
    }
    if (this.notOnWhatsApp.has(message.to)) {
      throw new ProviderRejected('Not on WhatsApp', { undeliverable: true })
    }
    const id = `wamid.mem-text-${this.texts.length + 1}-${Date.now()}`
    this.texts.push({ ...message, id, phoneNumberId: credentials.phoneNumberId })
    return { id }
  }

  async sendTemplate(credentials: WhatsAppCredentials, message: WhatsAppTemplateMessage) {
    if (this.notOnWhatsApp.has(message.to)) {
      throw new ProviderRejected('Not on WhatsApp', { undeliverable: true })
    }
    const id = `wamid.mem-${this.sent.length + 1}-${Date.now()}`
    this.sent.push({ ...message, id, phoneNumberId: credentials.phoneNumberId })
    return { id }
  }

  async check(credentials: WhatsAppCredentials) {
    if (credentials.token === this.refuseToken) {
      throw new ProviderRejected('The access token was refused. Paste a new one.')
    }
    return { displayPhone: '+234 800 000 0000' }
  }

  async templateStatuses(_credentials: WhatsAppCredentials, names: readonly string[]) {
    return Object.fromEntries(names.map((name) => [name, 'approved' as const]))
  }
}
