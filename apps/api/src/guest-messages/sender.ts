// A hotel's SMS sender ID (spec: Channels): set by the Vento team once Termii has registered it for
// the hotel, never typed by the hotel ("Vento" until then). `pnpm features sms-sender`; audited as
// the Vento team. Its white-label email address likewise (`pnpm features email-sender`, decision
// 0049), once ZeptoMail has verified the hotel's own domain.
import { DEFAULT_SMS_SENDER, SMS_SENDER_ID } from '@vento/shared'
import { and, eq, or, type SQL, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { properties } from '../db/schema/tenancy.ts'
import { SwitchError, type SwitchedBy, VENTO_TEAM } from '../features/switches.ts'
import { FROM_ADDRESS } from '../providers/email.ts'

// Personal mailboxes: a hotel can't verify these in ZeptoMail, so every email from them would fail.
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'ymail.com',
  'rocketmail.com',
  'outlook.com',
  'hotmail.com',
  'hotmail.co.uk',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'yandex.com',
])
export const isFreeMail = (address: string) => FREE_MAIL.has(address.split('@')[1] ?? '')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// <hotel> is its id, its booking prefix (VI) or its exact name in any capitals, in this group
// only. A name is compared whole, never as a pattern ("Kora%" matches nothing), and one that
// matches two hotels (a prefix of one, the name of another) is refused rather than guessed.
async function groupHotel(db: Database, groupId: string, ref: string) {
  const match: SQL | undefined = UUID.test(ref)
    ? eq(properties.id, ref)
    : or(
        eq(properties.bookingPrefix, ref.toUpperCase()),
        sql`lower(${properties.name}) = lower(${ref})`,
      )
  const hotels = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(and(eq(properties.organizationId, groupId), match))
    .limit(2)
  if (hotels.length > 1) {
    throw new SwitchError(`"${ref}" matches more than one hotel. Use its id.`)
  }
  const [hotel] = hotels
  if (!hotel) throw new SwitchError(`No hotel "${ref}" in this group`)
  return hotel
}

function reasonOf(text: string): string {
  const reason = text.trim()
  if (reason.length < 3) throw new SwitchError('Give a reason with --reason "…"')
  return reason
}

// <sender> "default" goes back to Vento.
export async function setSmsSender(
  db: Database,
  groupId: string,
  input: { hotel: string; sender: string; reason: string },
  by?: SwitchedBy,
): Promise<{ hotel: string; sender: string }> {
  const reason = reasonOf(input.reason)
  const sender = input.sender === 'default' ? DEFAULT_SMS_SENDER : input.sender.trim()
  if (!SMS_SENDER_ID.test(sender)) {
    throw new SwitchError('A sender ID is 3 to 11 letters, digits or spaces, as Termii registered')
  }
  const hotel = await groupHotel(db, groupId, input.hotel)
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ id: guestMessageSettings.id, sender: guestMessageSettings.smsSenderId })
      .from(guestMessageSettings)
      .where(eq(guestMessageSettings.propertyId, hotel.id))
      .for('update')
    if ((before?.sender ?? DEFAULT_SMS_SENDER) === sender) {
      throw new SwitchError(`${sender} is already ${hotel.name}'s SMS sender. Nothing changed.`)
    }
    const [after] = await tx
      .insert(guestMessageSettings)
      .values({ organizationId: groupId, propertyId: hotel.id, smsSenderId: sender })
      .onConflictDoUpdate({
        target: guestMessageSettings.propertyId,
        set: { smsSenderId: sender, updatedAt: new Date() },
      })
      .returning({ id: guestMessageSettings.id })
    await recordSystemAudit(
      tx,
      groupId,
      {
        action: 'guest_messages.channel_changed',
        entityType: 'guest_message_settings',
        entityId: after?.id ?? null,
        propertyId: hotel.id,
        before: { smsSenderId: before?.sender ?? DEFAULT_SMS_SENDER },
        after: { smsSenderId: sender },
        reason,
      },
      by?.actorName ?? VENTO_TEAM,
    )
    await by?.also(tx, {
      before: { smsSenderId: before?.sender ?? DEFAULT_SMS_SENDER },
      after: { smsSenderId: sender },
      propertyId: hotel.id,
    })
  })
  return { hotel: hotel.name, sender }
}

// <address> is a full address on the hotel's own domain, already verified in ZeptoMail; "default"
// goes back to the hotel's sender on the shared domain. Personal mail services are refused; whether
// ZeptoMail has verified the domain isn't checked yet (that needs Zoho OAuth keys), so an
// unverified domain still fails each email with ZeptoMail's reason.
export async function setEmailSender(
  db: Database,
  groupId: string,
  input: { hotel: string; address: string; reason: string },
  by?: SwitchedBy,
): Promise<{ hotel: string; address: string | null; sender: string }> {
  const reason = reasonOf(input.reason)
  const address = input.address === 'default' ? null : input.address.trim().toLowerCase()
  if (address !== null && !FROM_ADDRESS.test(address)) {
    throw new SwitchError(
      'An email address on the hotel’s own domain, e.g. reservations@korahotels.com',
    )
  }
  if (address !== null && isFreeMail(address)) {
    throw new SwitchError(
      `${address.split('@')[1]} is a personal mail service, which ZeptoMail can't send from. Use an address on the hotel's own domain.`,
    )
  }
  const hotel = await groupHotel(db, groupId, input.hotel)
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({ address: properties.emailFromAddress, sender: properties.emailSender })
      .from(properties)
      .where(and(eq(properties.organizationId, groupId), eq(properties.id, hotel.id)))
      .for('update')
    if ((before?.address ?? null) === address) {
      throw new SwitchError(
        `${address ?? 'The shared domain'} is already ${hotel.name}'s email sender. Nothing changed.`,
      )
    }
    await tx
      .update(properties)
      .set({ emailFromAddress: address, updatedAt: new Date() })
      .where(and(eq(properties.organizationId, groupId), eq(properties.id, hotel.id)))
    await recordSystemAudit(
      tx,
      groupId,
      {
        action: 'property.email_sender_changed',
        entityType: 'property',
        entityId: hotel.id,
        propertyId: hotel.id,
        before: { emailFromAddress: before?.address ?? null },
        after: { emailFromAddress: address },
        reason,
      },
      by?.actorName ?? VENTO_TEAM,
    )
    await by?.also(tx, {
      before: { emailFromAddress: before?.address ?? null },
      after: { emailFromAddress: address },
      propertyId: hotel.id,
    })
    return { hotel: hotel.name, address, sender: before?.sender ?? '' }
  })
}
