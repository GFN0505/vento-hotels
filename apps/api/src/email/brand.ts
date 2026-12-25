// Whose look an email wears (decision 0049, "Branded emails"). Account and security emails are
// Vento Hotels' own (the navy band and the mark). Everything about one hotel wears the hotel: its
// logo when it has one, its name, and its address, phone and WhatsApp in the footer. Company
// letters and payslips wear the company's name. Hotels have no brand colour setting yet, so their
// buttons are the app's ink colour; a colour setting would slot in here.
import { formatPhone } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { fileUploads, properties } from '../db/schema/tenancy.ts'
import type { EmailLogoRef } from '../providers/email.ts'

// A logo to attach as cid:logo: Vento's mark, or a hotel's confirmed upload. Only ids travel (the
// email queue carries no bytes); the sending provider reads the file (inline-logo.ts).
export type EmailLogo = EmailLogoRef

export type HotelBrand = {
  kind: 'hotel'
  name: string
  logo: { organizationId: string; uploadId: string } | null
  address: string | null
  phone: string | null
  whatsapp: string | null
  email: string | null
}

export type EmailBrand = { kind: 'vento' } | HotelBrand

export const VENTO: EmailBrand = { kind: 'vento' }

// A company's letters (statements, reminders, payslips): its name, no logo.
export const companyBrand = (
  name: string,
  contact: { address?: string | null; phone?: string | null; email?: string | null } = {},
): HotelBrand => ({
  kind: 'hotel',
  name,
  logo: null,
  address: contact.address ?? null,
  phone: contact.phone ?? null,
  whatsapp: null,
  email: contact.email ?? null,
})

// What a message carries so the provider attaches the right logo.
export function logoOf(brand: EmailBrand): EmailLogo | undefined {
  if (brand.kind === 'vento') return { kind: 'vento' }
  return brand.logo ? { kind: 'upload', ...brand.logo } : undefined
}

type Reader = Pick<Database, 'select'>

// One hotel's look, read in this group only: its name, confirmed logo, address, and the booking
// site's phone and WhatsApp (the numbers guests already see), and the reply-to email.
export async function hotelBrand(
  db: Reader,
  organizationId: string,
  propertyId: string,
): Promise<HotelBrand | null> {
  const [row] = await db
    .select({
      name: properties.name,
      addressLine1: properties.addressLine1,
      area: properties.area,
      state: properties.state,
      logoUploadId: properties.logoUploadId,
      logoStatus: fileUploads.status,
      phone: bookingSites.phone,
      whatsapp: bookingSites.whatsapp,
      replyTo: guestMessageSettings.replyTo,
    })
    .from(properties)
    .leftJoin(
      fileUploads,
      and(
        eq(fileUploads.organizationId, properties.organizationId),
        eq(fileUploads.id, properties.logoUploadId),
      ),
    )
    .leftJoin(
      bookingSites,
      and(
        eq(bookingSites.organizationId, properties.organizationId),
        eq(bookingSites.propertyId, properties.id),
      ),
    )
    .leftJoin(
      guestMessageSettings,
      and(
        eq(guestMessageSettings.organizationId, properties.organizationId),
        eq(guestMessageSettings.propertyId, properties.id),
      ),
    )
    .where(and(eq(properties.organizationId, organizationId), eq(properties.id, propertyId)))
  if (!row) return null
  const address = [row.addressLine1, row.area, row.state].filter(Boolean).join(', ')
  return {
    kind: 'hotel',
    name: row.name,
    logo:
      row.logoUploadId && row.logoStatus === 'confirmed'
        ? { organizationId, uploadId: row.logoUploadId }
        : null,
    address: address || null,
    phone: row.phone ? formatPhone(row.phone) : null,
    whatsapp: row.whatsapp ? formatPhone(row.whatsapp) : null,
    email: row.replyTo ?? null,
  }
}

// What every template returns: the subject, both bodies, and the logo to attach.
export type RenderedEmail = { subject: string; text: string; html: string; logo?: EmailLogo }

export function rendered(
  brand: EmailBrand,
  email: { subject: string; text: string; html: string },
): RenderedEmail {
  const logo = logoOf(brand)
  return logo ? { ...email, logo } : email
}
