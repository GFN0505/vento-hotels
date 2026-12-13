// The one rule that puts an incoming booking (the booking site, an OTA through the channel manager,
// a chat's booking link: Stage 4 bricks 1, 5 and 8) on an existing profile (spec: "Matching incoming
// bookings"). The guest joins a profile when their phone or their email matches exactly one active
// profile AND that profile's first name and last name both match, ignoring case, accents and
// spaces. The names guard a family's shared phone or email: two people on one number stay two
// profiles (shown as possible duplicates). The booking's own details never change the profile,
// and its messages go to the contact typed on the booking (guest-messages/facts.ts).
import { normalizePhone, sameName } from '@vento/shared'
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm'
import { guests } from '../../db/schema/reservations.ts'
import type { Reader } from '../../reservations/context.ts'

export type IncomingGuest = {
  firstName: string
  lastName: string
  phone?: string | null | undefined
  email?: string | null | undefined
}

// One key (the phone, or the email) names a profile only when exactly one active profile has it.
async function onlyWith(db: Reader, organizationId: string, key: SQL) {
  const rows = await db
    .select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName })
    .from(guests)
    .where(and(eq(guests.organizationId, organizationId), isNull(guests.archivedAt), key))
    .limit(2)
  return rows.length === 1 ? (rows[0] ?? null) : null
}

export async function matchIncomingGuest(
  db: Reader,
  organizationId: string,
  incoming: IncomingGuest,
): Promise<string | null> {
  const phone = incoming.phone ? normalizePhone(incoming.phone) : null
  const email = incoming.email?.trim().toLowerCase() || null
  const found = [
    phone ? await onlyWith(db, organizationId, eq(guests.phone, phone)) : null,
    email ? await onlyWith(db, organizationId, sql`lower(${guests.email}) = ${email}`) : null,
  ].filter(
    (row) =>
      row !== null &&
      sameName(row.firstName, incoming.firstName) &&
      sameName(row.lastName, incoming.lastName),
  )
  const ids = new Set(found.map((row) => row?.id))
  // The phone and the email naming two different people with these names: neither.
  return ids.size === 1 ? (found[0]?.id ?? null) : null
}
