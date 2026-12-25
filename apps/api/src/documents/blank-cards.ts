// documents.blankCards ("Print blank cards" on the Front desk): 1 to 50 blank registration cards as
// one A4 PDF, for the paper-first desk. Needs stay.check_in at the hotel; every print is an audit
// event (registration_card.blank_printed, with the number of copies). The answer is a 5-minute link
// bound to the group and hotel, signed like the filled card's; the PDF is rendered when it is
// opened (route in app.ts), with the hotel's name, company, address and logo as they are then.
import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  type BlankCardsInput,
  type BlankRegistrationCardData,
  blankCardsInputSchema,
  registrationCardTerms,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { devices, entities, fileUploads, properties } from '../db/schema/tenancy.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { requireCheckIn } from '../reservations/check-in/check-in.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import { inspectImage } from '../storage/image.ts'
import type { Access } from '../tenancy/access.ts'
import { type CardLogo, renderBlankRegistrationCards } from './blank-registration-card.ts'
import { CARD_LINK_SECONDS } from './card-link.ts'
import { printingOff } from './errors.ts'

type Deps = { db: Database; cardSecret?: string | undefined; storage?: StorageProvider | undefined }

export type BlankCardClaims = {
  organizationId: string
  propertyId: string
  copies: number
  byName: string
  deviceName: string | null
  expiresAt: number
}

// Its own key purpose: a blank-card token can never open a filled card, nor the other way round.
const sign = (secret: string, body: string) =>
  createHmac('sha256', `blank-registration-cards:${secret}`).update(body).digest('base64url')

export function blankCardsLink(
  secret: string,
  claims: Omit<BlankCardClaims, 'expiresAt'>,
  now = Date.now(),
) {
  const body = Buffer.from(
    JSON.stringify({ ...claims, expiresAt: now + CARD_LINK_SECONDS * 1000 }),
  ).toString('base64url')
  return `/api/files/blank-registration-cards?t=${body}.${sign(secret, body)}`
}

export function readBlankCardsToken(
  secret: string,
  token: string,
  now = Date.now(),
): BlankCardClaims | null {
  const [body, signature] = token.split('.')
  if (!body || !signature) return null
  const expected = Buffer.from(sign(secret, body))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as BlankCardClaims
    return claims.expiresAt > now ? claims : null
  } catch {
    return null
  }
}

export async function printBlankCards(
  deps: Deps,
  access: Access,
  input: BlankCardsInput,
): Promise<{ url: string }> {
  requireCheckIn(access)
  const parsed = blankCardsInputSchema.parse(input)
  const hotel = await loadBookingHotel(deps.db, access, parsed.propertyId)
  if (!deps.cardSecret) throw printingOff()
  await recordAudit(deps.db, access, {
    action: 'registration_card.blank_printed',
    entityType: 'property',
    entityId: hotel.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: { copies: parsed.copies },
  })
  const [device] = access.deviceId
    ? await deps.db
        .select({ name: devices.name })
        .from(devices)
        .where(eq(devices.id, access.deviceId))
    : []
  return {
    url: blankCardsLink(deps.cardSecret, {
      organizationId: access.organizationId,
      propertyId: hotel.id,
      copies: parsed.copies,
      byName: access.userName,
      deviceName: device?.name ?? null,
    }),
  }
}

// The hotel's header and terms, loaded org- and hotel-scoped from the token's claims.
export async function blankCardsData(
  db: Pick<Database, 'select'>,
  claims: Pick<
    BlankCardClaims,
    'organizationId' | 'propertyId' | 'copies' | 'byName' | 'deviceName'
  >,
  at: Date,
): Promise<{ data: BlankRegistrationCardData; logoKey: string | null } | null> {
  const [row] = await db
    .select({
      name: properties.name,
      addressLine: properties.addressLine1,
      area: properties.area,
      lga: properties.lga,
      state: properties.state,
      timeZone: properties.timeZone,
      checkOutTime: properties.checkOutTime,
      entityName: entities.name,
      rc: entities.rcNumber,
      tin: entities.tin,
      logoKey: fileUploads.storageKey,
    })
    .from(properties)
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .leftJoin(fileUploads, eq(fileUploads.id, properties.logoUploadId))
    .where(
      and(
        eq(properties.id, claims.propertyId),
        eq(properties.organizationId, claims.organizationId),
      ),
    )
  if (!row) return null
  const printedAt = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: row.timeZone,
  })
    .format(at)
    .replace(',', '')
  return {
    logoKey: row.logoKey,
    data: {
      hotel: {
        name: row.name,
        company: [row.entityName, row.rc ? `RC ${row.rc}` : null, row.tin ? `TIN ${row.tin}` : null]
          .filter(Boolean)
          .join(' · '),
        address: [row.addressLine, row.area, row.lga, row.state].filter(Boolean).join(', ') || null,
        phone: null,
      },
      copies: claims.copies,
      terms: registrationCardTerms(row.checkOutTime.slice(0, 5)),
      printedLine: `Printed ${printedAt} by ${claims.byName}${claims.deviceName ? ` · ${claims.deviceName}` : ''}`,
    },
  }
}

const LOGO_READ_BYTES = 10 * 1024 * 1024

// The logo's bytes when it is a PNG or JPEG the PDF can embed; otherwise none (the name stands).
async function logoOf(storage: StorageProvider | undefined, key: string | null) {
  if (!storage || !key) return null
  try {
    const stored = await storage.read(key, LOGO_READ_BYTES)
    if (stored.status !== 'found') return null
    const info = inspectImage(stored.bytes)
    if (info?.type === 'image/png')
      return { data: Buffer.from(stored.bytes), format: 'png' } as CardLogo
    if (info?.type === 'image/jpeg')
      return { data: Buffer.from(stored.bytes), format: 'jpg' } as CardLogo
    return null
  } catch {
    // A logo that can't be read never stops the cards printing.
    return null
  }
}

// GET /api/files/blank-registration-cards?t=…: the PDF for a valid, unexpired link.
export async function blankCardsResponse(
  db: Database,
  storage: StorageProvider | undefined,
  secret: string | undefined,
  token: string | undefined,
): Promise<Response> {
  const claims = secret && token ? readBlankCardsToken(secret, token) : null
  if (!claims) {
    return new Response('This link has expired. Print the cards again from Vento.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    })
  }
  const loaded = await blankCardsData(db, claims, new Date())
  if (!loaded)
    return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
  const pdf = await renderBlankRegistrationCards(loaded.data, await logoOf(storage, loaded.logoKey))
  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': 'inline; filename="blank-registration-cards.pdf"',
      'cache-control': 'no-store',
    },
  })
}
