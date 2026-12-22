// Every outside service sits behind an interface (decision 0011). Resend sends email on servers
// (decision 0039, Stage 4 brick 3); locally emails print to the console or land in a folder, and
// tests capture them. Guest messages name the hotel as sender and its email as reply-to, and read
// back the provider's id so delivery webhooks can find the message. Stage 5 brick 4: a statement or
// invoice PDF rides along as an attachment.
export type EmailAttachment = { filename: string; content: Uint8Array }

export type EmailMessage = {
  to: string
  subject: string
  text: string
  // "Kora Victoria Island" in "Kora Victoria Island <bookings@…>"; the platform's name otherwise.
  fromName?: string
  replyTo?: string
  // Resend drops a second send with the same key within 24 hours (a retried job).
  idempotencyKey?: string
  attachments?: EmailAttachment[]
}

// "statement-CL-0001.pdf (48 KB)": what the console and file providers note instead of the bytes.
export const attachmentNote = (attachments: readonly EmailAttachment[] | undefined) =>
  (attachments ?? []).map((a) => `${a.filename} (${Math.ceil(a.content.byteLength / 1024)} KB)`)

export type SentEmail = { id: string }

export interface EmailProvider {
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

export class ConsoleEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    const attached = attachmentNote(message.attachments)
    const files = attached.length ? `\n📎 ${attached.join(', ')}` : ''
    console.log(`✉ To ${message.to}: ${message.subject}\n${message.text}${files}\n`)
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
    const { attachments, ...rest } = message
    const noted = attachments ? { ...rest, attachments: attachmentNote(attachments) } : rest
    await writeFile(`${file}.tmp`, JSON.stringify(noted, null, 2))
    await rename(`${file}.tmp`, file)
  }
}

export class MemoryEmailProvider implements EmailProvider {
  readonly sent: EmailMessage[] = []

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
        from: `${name} <${this.fromAddress}>`,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.from(a.content).toString('base64'),
              })),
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
