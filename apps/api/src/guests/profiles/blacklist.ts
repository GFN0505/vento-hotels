// Blacklist (spec: "Blacklist"): set and lifted with a reason by people with Blacklist and merge
// guests, both audited and kept in the profile's history. A warning everywhere the guest is booked
// or checked in; a block only at hotels whose GM turned on Block blacklisted guests, and only for
// the desk: site, OTA and chat bookings are never refused (the guest was already told yes), they
// go under Needs attention instead.
import { ORPCError } from '@orpc/server'
import { blacklistedBookingMessage, type GuestProfile } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { guestBlacklistEvents } from '../../db/schema/guest-profiles.ts'
import { guests } from '../../db/schema/reservations.ts'
import { properties } from '../../db/schema/tenancy.ts'
import type { Reader, Tx } from '../../reservations/context.ts'
import { type Access, can, propertyScope, requireFeature } from '../../tenancy/access.ts'
import { hotelNotFound } from '../../tenancy/errors.ts'
import { activeGuestId, requireBlacklistMerge } from './context.ts'
import { lockGuest } from './edit.ts'
import { readProfile } from './profile.ts'

async function change(
  db: Database,
  access: Access,
  input: { id: string; reason: string },
  to: boolean,
): Promise<GuestProfile> {
  requireBlacklistMerge(access)
  const found = await activeGuestId(db, access, input.id)
  return db.transaction(async (tx) => {
    const guest = await lockGuest(tx, access, found.id)
    if (guest.blacklisted === to) {
      throw new ORPCError('CONFLICT', {
        message: to ? 'This guest is already blacklisted.' : "This guest isn't blacklisted.",
      })
    }
    await tx
      .update(guests)
      .set(
        to
          ? { blacklisted: true, blacklistReason: input.reason, blacklistedAt: new Date() }
          : { blacklisted: false, blacklistReason: null, blacklistedAt: null },
      )
      .where(eq(guests.id, guest.id))
    await tx.insert(guestBlacklistEvents).values({
      organizationId: access.organizationId,
      guestId: guest.id,
      action: to ? 'blacklisted' : 'lifted',
      reason: input.reason,
      byMemberId: access.memberId,
      byName: access.userName,
    })
    await recordAudit(tx, access, {
      action: to ? 'guest.blacklisted' : 'guest.blacklist_lifted',
      entityType: 'guest',
      entityId: guest.id,
      before: { blacklisted: guest.blacklisted, reason: guest.blacklistReason },
      after: { blacklisted: to },
      reason: input.reason,
    })
    return readProfile(tx, access, guest.id)
  })
}

export const blacklistGuest = (
  db: Database,
  access: Access,
  input: { id: string; reason: string },
) => change(db, access, input, true)

export const liftBlacklist = (
  db: Database,
  access: Access,
  input: { id: string; reason: string },
) => change(db, access, input, false)

// The guest's blacklist reason, or null (for the warnings).
export async function blacklistReasonOf(
  db: Reader,
  organizationId: string,
  guestId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ blacklisted: guests.blacklisted, reason: guests.blacklistReason })
    .from(guests)
    .where(and(eq(guests.id, guestId), eq(guests.organizationId, organizationId)))
  return row?.blacklisted ? row.reason : null
}

// The desk's block: refused when the hotel blocks blacklisted guests and this one is. Called
// inside the booking, walk-in and check-in transactions, after the guest's row is known.
export async function requireNotBlocked(
  tx: Reader,
  hotel: { id: string; name: string },
  organizationId: string,
  guestId: string,
): Promise<void> {
  const [row] = await tx
    .select({ blocks: properties.blockBlacklistedGuests, blacklisted: guests.blacklisted })
    .from(properties)
    .innerJoin(guests, eq(guests.organizationId, properties.organizationId))
    .where(
      and(
        eq(properties.id, hotel.id),
        eq(guests.id, guestId),
        eq(guests.organizationId, organizationId),
      ),
    )
  if (row?.blocks && row.blacklisted) {
    throw new ORPCError('FORBIDDEN', {
      message: blacklistedBookingMessage(hotel.name),
      data: { code: 'GUEST_BLACKLISTED' },
    })
  }
}

async function hotelInScope(db: Reader, access: Access, propertyId: string) {
  const [hotel] = await db
    .select({ id: properties.id, name: properties.name, on: properties.blockBlacklistedGuests })
    .from(properties)
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  if (!hotel) throw hotelNotFound()
  return hotel
}

export async function blacklistBlock(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<{ on: boolean; canSet: boolean }> {
  requireFeature(access, 'guests_sales')
  const hotel = await hotelInScope(db, access, input.propertyId)
  return { on: hotel.on, canSet: can(access, 'guest.blacklist_merge') }
}

// Block blacklisted guests at one hotel: the GM's switch (Blacklist and merge guests), audited.
export async function setBlacklistBlock(
  db: Database,
  access: Access,
  input: { propertyId: string; on: boolean },
): Promise<{ on: boolean; canSet: boolean }> {
  requireBlacklistMerge(access)
  return db.transaction(async (tx: Tx) => {
    const hotel = await hotelInScope(tx, access, input.propertyId)
    const [locked] = await tx
      .select({ on: properties.blockBlacklistedGuests, businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, hotel.id))
      .for('update')
    if (locked && locked.on !== input.on) {
      await tx
        .update(properties)
        .set({ blockBlacklistedGuests: input.on })
        .where(eq(properties.id, hotel.id))
      await recordAudit(tx, access, {
        action: 'property.blacklist_block_changed',
        entityType: 'property',
        entityId: hotel.id,
        propertyId: hotel.id,
        businessDate: locked.businessDate,
        before: { blockBlacklistedGuests: locked.on },
        after: { blockBlacklistedGuests: input.on },
      })
    }
    return { on: input.on, canSet: true }
  })
}
