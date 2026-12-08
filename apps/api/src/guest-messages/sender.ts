// A hotel's SMS sender ID (spec: Channels): set by the Vento team once Termii has registered it for
// the hotel, never typed by the hotel ("Vento" until then). `pnpm features sms-sender`; audited as
// the Vento team.
import { DEFAULT_SMS_SENDER, SMS_SENDER_ID } from '@vento/shared'
import { and, eq, ilike, or, type SQL } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { properties } from '../db/schema/tenancy.ts'
import { SwitchError, VENTO_TEAM } from '../features/switches.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// <hotel> is its id, its booking prefix (VI) or its name; <sender> "default" goes back to Vento.
export async function setSmsSender(
  db: Database,
  groupId: string,
  input: { hotel: string; sender: string; reason: string },
): Promise<{ hotel: string; sender: string }> {
  const reason = input.reason.trim()
  if (reason.length < 3) throw new SwitchError('Give a reason with --reason "…"')
  const sender = input.sender === 'default' ? DEFAULT_SMS_SENDER : input.sender.trim()
  if (!SMS_SENDER_ID.test(sender)) {
    throw new SwitchError('A sender ID is 3 to 11 letters, digits or spaces, as Termii registered')
  }
  const match: SQL | undefined = UUID.test(input.hotel)
    ? eq(properties.id, input.hotel)
    : or(
        eq(properties.bookingPrefix, input.hotel.toUpperCase()),
        ilike(properties.name, input.hotel),
      )
  const [hotel] = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(and(eq(properties.organizationId, groupId), match))
  if (!hotel) throw new SwitchError(`No hotel "${input.hotel}" in this group`)
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({ id: guestMessageSettings.id, sender: guestMessageSettings.smsSenderId })
      .from(guestMessageSettings)
      .where(eq(guestMessageSettings.propertyId, hotel.id))
      .for('update')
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
      VENTO_TEAM,
    )
  })
  return { hotel: hotel.name, sender }
}
