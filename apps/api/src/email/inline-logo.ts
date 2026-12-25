// Attaches the logo an email asks for (message.logo) as cid:logo, just before the real provider
// sends: the Vento mark, or the hotel's confirmed logo read from our own storage. Wraps the
// provider once (server.ts), so queued jobs and direct sends alike get it. A logo that can't be
// attached (no storage, missing, too big for email, WebP which Outlook can't show) is taken out
// of the HTML; the hotel's name stays in the header, so the email never shows a broken image.
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { fileUploads } from '../db/schema/tenancy.ts'
import { logger } from '../observability/log.ts'
import type {
  EmailLogoRef,
  EmailMessage,
  EmailProvider,
  InlineImage,
  SentEmail,
} from '../providers/email.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { withoutLogo } from './html.ts'
import { ventoMark } from './vento-mark.ts'

// Big logos would make every email heavy; past this the header shows the name only.
export const EMAIL_LOGO_MAX_BYTES = 400 * 1024
const EMAIL_IMAGE_TYPES = new Set(['image/png', 'image/jpeg'])

type Deps = { db: Pick<Database, 'select'>; storage?: StorageProvider | undefined }

export async function logoImage(deps: Deps, logo: EmailLogoRef): Promise<InlineImage | null> {
  if (logo.kind === 'vento') return { cid: 'logo', contentType: 'image/png', content: ventoMark() }
  if (!deps.storage) return null
  const [file] = await deps.db
    .select({
      storageKey: fileUploads.storageKey,
      contentType: fileUploads.contentType,
      byteSize: fileUploads.byteSize,
    })
    .from(fileUploads)
    .where(
      and(
        eq(fileUploads.organizationId, logo.organizationId),
        eq(fileUploads.id, logo.uploadId),
        eq(fileUploads.purpose, 'property_logo'),
        eq(fileUploads.status, 'confirmed'),
      ),
    )
  if (!file || !EMAIL_IMAGE_TYPES.has(file.contentType)) return null
  if (file.byteSize > EMAIL_LOGO_MAX_BYTES) return null
  const stored = await deps.storage.read(file.storageKey, EMAIL_LOGO_MAX_BYTES)
  if (stored.status !== 'found') return null
  return { cid: 'logo', contentType: file.contentType, content: stored.bytes }
}

export class InlineLogoEmailProvider implements EmailProvider {
  readonly real: EmailProvider
  readonly deps: Deps

  constructor(real: EmailProvider, deps: Deps) {
    this.real = real
    this.deps = deps
  }

  get idempotent(): boolean {
    return this.real.idempotent === true
  }

  // biome-ignore lint/suspicious/noConfusingVoidType: the same return as EmailProvider.send.
  async send(message: EmailMessage): Promise<SentEmail | undefined | void> {
    const { logo, ...rest } = message
    if (!rest.html) return this.real.send(rest)
    const image = logo
      ? await logoImage(this.deps, logo).catch((error: unknown) => {
          logger.warn({ err: error }, 'Email logo not attached')
          return null
        })
      : null
    if (!image) return this.real.send({ ...rest, html: withoutLogo(rest.html) })
    return this.real.send({ ...rest, inlineImages: [...(rest.inlineImages ?? []), image] })
  }
}
