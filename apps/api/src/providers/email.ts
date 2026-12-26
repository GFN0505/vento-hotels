// Every outside service sits behind an interface (decision 0011). ZeptoMail sends email on servers
// (decision 0049), Resend where only its key is set (decision 0039, Stage 4 brick 3); locally emails print to the console or land in a folder, and
// tests capture them. Guest messages name the hotel as sender and its email as reply-to, and read
// back the provider's id so delivery webhooks can find the message. Stage 5 brick 4: a statement or
// invoice PDF rides along as an attachment.
export type EmailAttachment = { filename: string; content: Uint8Array }

// An image shown inside the HTML as cid:<cid> (today only the header logo, decision 0049).
export type InlineImage = { cid: string; contentType: string; content: Uint8Array }

// The logo an email asks for, by id only (the email queue carries no bytes): the Vento mark or a
// hotel's confirmed upload. InlineLogoEmailProvider (email/inline-logo.ts) turns it into an
// inline image before the real provider sends.
export type EmailLogoRef =
  | { kind: 'vento' }
  | { kind: 'upload'; organizationId: string; uploadId: string }

export type EmailMessage = {
  to: string
  subject: string
  // The plain-text version: every email has one, read by clients that show no HTML.
  text: string
  // The branded version (email/html.ts), sent beside the text when there is one.
  html?: string
  logo?: EmailLogoRef
  inlineImages?: InlineImage[]
  // "Kora Victoria Island" in "Kora Victoria Island <bookings@…>"; the platform's name otherwise.
  fromName?: string
  // "kora-victoria-island" sends as kora-victoria-island@<the sending domain>: a hotel's
  // booking-site slug, unique across every group. Missing or malformed, the configured address.
  fromLocalPart?: string
  // White-label: a full address on the hotel's own domain (reservations@korahotels.com), set by
  // the Vento team once ZeptoMail has verified that domain. Wins over fromLocalPart when valid; a
  // domain the provider refuses fails the email with its reason, never falling back silently.
  fromAddress?: string
  replyTo?: string
  // Resend drops a second send with the same key within 24 hours (a retried job). ZeptoMail has no
  // such key: it only carries it as client_reference, so callers guard retries themselves.
  idempotencyKey?: string
  attachments?: EmailAttachment[]
}

// Lowercase letters, digits and inner hyphens, 3 to 60 long: a booking-site slug's shape, and
// nothing that could change the address's domain or break the header.
export const FROM_LOCAL_PART = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/

// A plain address with nothing that could add a header or a second recipient.
export const FROM_ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i

// The address an email goes from: the hotel's own full address when it's valid, else the local
// part on the configured address's domain when that's valid, else the configured address.
export function fromAddressFor(
  configured: string,
  localPart: string | undefined,
  fullAddress?: string,
): string {
  if (fullAddress && FROM_ADDRESS.test(fullAddress)) return fullAddress
  const at = configured.lastIndexOf('@')
  if (!localPart || !FROM_LOCAL_PART.test(localPart) || at < 1) return configured
  return `${localPart}${configured.slice(at)}`
}

// "statement-CL-0001.pdf (48 KB)": what the console and file providers note instead of the bytes.
export const attachmentNote = (attachments: readonly EmailAttachment[] | undefined) =>
  (attachments ?? []).map((a) => `${a.filename} (${Math.ceil(a.content.byteLength / 1024)} KB)`)

export type SentEmail = { id: string }

export interface EmailProvider {
  // True when the provider drops a repeat of message.idempotencyKey (Resend). Without it, a send
  // whose outcome is unknown must not be retried blindly (decision 0049).
  readonly idempotent?: boolean
  // The provider's id for the email, when it gives one.
  // biome-ignore lint/suspicious/noConfusingVoidType: providers with no id (console, file) return nothing.
  send(message: EmailMessage): Promise<SentEmail | undefined | void>
}

// On a real server with no email provider yet (an open question in docs/DOMAIN.md): refuse, with a
// warning naming the subject only. Printing the email would put sign-in links in the logs.
export class NoEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    const { logger } = await import('../observability/log.ts')
    logger.warn({ subject: message.subject }, 'No email provider is set up; email not sent')
  }
}

// Gmail delivers every variation of an address to one inbox: dots, "+anything" and googlemail.com
// (owner, 26 Dec 2026: allow them all). Anything else, or a malformed address, stays exact.
const GMAIL = /^([a-z0-9.]+)(?:\+[a-z0-9._+-]*)?@(?:gmail|googlemail)\.com$/

function inboxOf(address: string): string {
  const exact = address.trim().toLowerCase()
  const name = GMAIL.exec(exact)?.[1]
  return name ? `${name.replaceAll('.', '')}@gmail.com` : exact
}

// "a@x.com, B@y.com" → a set of inboxes, lowercased; blank → empty.
export function allowListOf(value: string | undefined): ReadonlySet<string> {
  return new Set((value ?? '').split(',').map(inboxOf).filter(Boolean))
}

// On a local server with a real provider's key in .env (owner, 23 Dec 2026): only the addresses
// in EMAIL_LOCAL_ALLOW get a real email; every other one goes where it would without a key (the
// outbox folder or the console). Logs only that it was held, with the subject.
export class LocalAllowListEmailProvider implements EmailProvider {
  readonly real: EmailProvider
  readonly fallback: EmailProvider
  readonly allowed: ReadonlySet<string>

  constructor(real: EmailProvider, fallback: EmailProvider, allowed: ReadonlySet<string>) {
    this.real = real
    this.fallback = fallback
    this.allowed = allowed
  }

  // Retry rules follow the real provider: it is the one whose outcome can be unknown.
  get idempotent(): boolean {
    return this.real.idempotent === true
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: the same return as EmailProvider.send.
  async send(message: EmailMessage): Promise<SentEmail | undefined | void> {
    if (this.allowed.has(inboxOf(message.to))) return this.real.send(message)
    const { logger } = await import('../observability/log.ts')
    logger.info({ subject: message.subject }, 'Email held locally')
    return this.fallback.send(message)
  }
}

export class ConsoleEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    const attached = attachmentNote(message.attachments)
    const files = attached.length ? `\n📎 ${attached.join(', ')}` : ''
    const from = message.fromAddress
      ? ` from ${message.fromAddress}`
      : message.fromLocalPart
        ? ` from ${message.fromLocalPart}@…`
        : ''
    console.log(`✉ To ${message.to}${from}: ${message.subject}\n${message.text}${files}\n`)
  }
}

// Writes each email as a JSON file in a folder, for local development and browser tests: open the
// newest file to find a confirmation link. Never used in production.
export class FileEmailProvider implements EmailProvider {
  readonly folder: string

  constructor(folder: string) {
    this.folder = folder
  }

  async send(message: EmailMessage): Promise<void> {
    const { mkdir, rename, writeFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    await mkdir(this.folder, { recursive: true })
    const safe = message.to.replace(/[^a-z0-9@.-]/gi, '_')
    // A random part too: two emails to one person in the same millisecond once shared a name, and
    // their writes mixed into one broken file.
    const { randomUUID } = await import('node:crypto')
    const file = join(this.folder, `${Date.now()}-${randomUUID().slice(0, 8)}-${safe}.json`)
    // Written under a temporary name, then renamed: a reader never sees a half-written email.
    const { attachments, inlineImages, ...rest } = message
    const images = inlineImages?.map((image) => `${image.cid} (${image.contentType})`)
    const noted = {
      ...rest,
      ...(attachments ? { attachments: attachmentNote(attachments) } : {}),
      ...(images ? { inlineImages: images } : {}),
    }
    await writeFile(`${file}.tmp`, JSON.stringify(noted, null, 2))
    await rename(`${file}.tmp`, file)
  }
}

export class MemoryEmailProvider implements EmailProvider {
  readonly sent: EmailMessage[] = []
  // Stands in for Resend by default; a test sets false to play ZeptoMail.
  idempotent = true

  async send(message: EmailMessage): Promise<SentEmail> {
    this.sent.push(message)
    return { id: `mem-email-${this.sent.length}-${Date.now()}` }
  }

  lastTo(email: string): EmailMessage | undefined {
    return this.sent.findLast((m) => m.to === email)
  }
}

// Resend (https://resend.com/docs/api-reference/emails/send-email): POST /emails with a bearer key,
// answered with { id }. A 4xx is the email's own problem (refused, not retried by the caller);
// anything else is thrown to be tried again.
export class ResendEmailProvider implements EmailProvider {
  readonly idempotent = true
  readonly apiKey: string
  readonly fromAddress: string
  readonly fromName: string
  readonly apiBase: string

  constructor(options: {
    apiKey: string
    fromAddress: string
    fromName?: string
    apiBase?: string
  }) {
    this.apiKey = options.apiKey
    this.fromAddress = options.fromAddress
    this.fromName = options.fromName ?? 'Vento Hotels'
    this.apiBase = options.apiBase ?? 'https://api.resend.com'
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const { ProviderRejected } = await import('./messaging.ts')
    // Quotes and angle brackets would break the From header.
    const name = (message.fromName ?? this.fromName).replace(/["<>\r\n]/g, '')
    const response = await fetch(`${this.apiBase}/emails`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
        ...(message.idempotencyKey ? { 'idempotency-key': message.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: `${name} <${fromAddressFor(this.fromAddress, message.fromLocalPart, message.fromAddress)}>`,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.attachments?.length || message.inlineImages?.length
          ? {
              attachments: [
                ...(message.attachments ?? []).map((a) => ({
                  filename: a.filename,
                  content: Buffer.from(a.content).toString('base64'),
                })),
                // Resend's inline images: an attachment with a content_id the HTML names.
                ...(message.inlineImages ?? []).map((image) => ({
                  filename: `${image.cid}.${image.contentType === 'image/jpeg' ? 'jpg' : 'png'}`,
                  content: Buffer.from(image.content).toString('base64'),
                  content_id: image.cid,
                })),
              ],
            }
          : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
    if (response.ok && body.id) return { id: body.id }
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProviderRejected(body.message ?? 'Email refused')
    }
    throw new Error(`Resend answered ${response.status}`)
  }
}

// The provider took the request but we can't tell whether the email went (a timeout, a dropped
// connection, a success with no id). Retrying could send it twice, so senders whose provider isn't
// idempotent mark the message "Check before sending again" instead.
export const CHECK_BEFORE_RESENDING = 'Check before sending again'

// Whether an error from send() means "don't retry: it may have gone" for this provider.
export const mayHaveGone = (error: unknown, provider: EmailProvider): boolean =>
  error instanceof DeliveryUnknown && !provider.idempotent

// A job retried over a row that an earlier attempt marked "sending" (just before the provider
// call): the earlier worker died mid-send or is still running. An idempotent provider sends again
// safely; otherwise a fresh mark is a worker still sending (try later) and a stale one may have
// gone (fail it, a person decides). The send itself times out after 15 seconds.
export const SENDING_MARK_STALE_MS = 2 * 60_000

export function afterEarlierMark(
  sendingAt: Date | null,
  provider: EmailProvider,
  options: { final?: boolean | undefined; now?: number } = {},
): 'send' | 'busy' | 'may_have_gone' {
  if (!sendingAt || provider.idempotent) return 'send'
  const age = (options.now ?? Date.now()) - sendingAt.getTime()
  return age < SENDING_MARK_STALE_MS && !options.final ? 'busy' : 'may_have_gone'
}

export class DeliveryUnknown extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'DeliveryUnknown'
  }
}

// ZeptoMail (Zoho CPaaS, https://www.zoho.com/zeptomail/help/api/email-sending.html, checked
// 23 Dec 2026): POST https://cpaas.zoho.com/v1.1/email with "Authorization: Zoho-enczapikey {key}",
// answered 201 with { request_id }, which the delivery webhooks carry back. Errors come as
// { data: { error_code, message } } (or the older { error: { details: [{ message }] } }).
export const ZEPTOMAIL_API_URL = 'https://cpaas.zoho.com/v1.1/email'

// The key as ZeptoMail shows it already starts with "Zoho-enczapikey "; a bare key gets the prefix.
export function zeptoAuthorization(apiKey: string): string {
  const key = apiKey.trim()
  return /^zoho-enczapikey\s/i.test(key) ? key : `Zoho-enczapikey ${key}`
}

// ZeptoMail requires a MIME type for inline attachments; today's are PDFs.
function mimeTypeOf(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const types: Record<string, string> = {
    pdf: 'application/pdf',
    csv: 'text/csv',
    txt: 'text/plain',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
  }
  return types[ext] ?? 'application/octet-stream'
}

type ZeptoAnswer = {
  request_id?: string
  message?: string
  data?: { message?: string } | unknown[]
  error?: { message?: string; details?: { message?: string }[] }
}

function zeptoReason(body: ZeptoAnswer): string {
  const data = Array.isArray(body.data) ? undefined : body.data
  return (
    body.error?.details?.[0]?.message ?? body.error?.message ?? data?.message ?? 'Email refused'
  )
}

const GATEWAY_ERRORS = new Set([502, 503, 504])

export class ZeptoMailEmailProvider implements EmailProvider {
  readonly idempotent = false
  readonly apiKey: string
  readonly fromAddress: string
  readonly fromName: string
  readonly apiUrl: string
  readonly fetch: typeof fetch

  constructor(options: {
    apiKey: string
    fromAddress: string
    fromName?: string | undefined
    apiUrl?: string | undefined
    fetch?: typeof fetch
  }) {
    this.apiKey = options.apiKey
    this.fromAddress = options.fromAddress
    this.fromName = options.fromName ?? 'Vento Hotels'
    this.apiUrl = options.apiUrl ?? ZEPTOMAIL_API_URL
    this.fetch = options.fetch ?? globalThis.fetch
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    const { ProviderRejected } = await import('./messaging.ts')
    const name = (message.fromName ?? this.fromName).replace(/["<>\r\n]/g, '')
    let response: Response
    try {
      response = await this.fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          authorization: zeptoAuthorization(this.apiKey),
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          from: {
            address: fromAddressFor(this.fromAddress, message.fromLocalPart, message.fromAddress),
            name,
          },
          to: [{ email_address: { address: message.to } }],
          subject: message.subject,
          textbody: message.text,
          ...(message.html ? { htmlbody: message.html } : {}),
          ...(message.replyTo ? { reply_to: [{ address: message.replyTo }] } : {}),
          // No length limit in ZeptoMail's docs; ours are a UUID with at most ":resend-n".
          ...(message.idempotencyKey ? { client_reference: message.idempotencyKey } : {}),
          ...(message.attachments?.length
            ? {
                attachments: message.attachments.map((a) => ({
                  name: a.filename,
                  mime_type: mimeTypeOf(a.filename),
                  content: Buffer.from(a.content).toString('base64'),
                })),
              }
            : {}),
          // ZeptoMail's inline images: the HTML shows each as cid:<cid>.
          ...(message.inlineImages?.length
            ? {
                inline_images: message.inlineImages.map((image) => ({
                  mime_type: image.contentType,
                  content: Buffer.from(image.content).toString('base64'),
                  cid: image.cid,
                })),
              }
            : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch (error) {
      // No answer: the request may or may not have reached ZeptoMail.
      throw new DeliveryUnknown(
        `ZeptoMail did not answer (${error instanceof Error ? error.name : 'unknown'})`,
      )
    }
    const body = (await response.json().catch(() => ({}))) as ZeptoAnswer
    if (response.ok && body.request_id) return { id: body.request_id }
    if (response.ok) throw new DeliveryUnknown('ZeptoMail accepted the email without an id')
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProviderRejected(zeptoReason(body))
    }
    // A gateway answering for ZeptoMail: the request may have reached it all the same.
    if (GATEWAY_ERRORS.has(response.status)) {
      throw new DeliveryUnknown(`ZeptoMail's gateway answered ${response.status}`)
    }
    throw new Error(`ZeptoMail answered ${response.status}`)
  }
}
