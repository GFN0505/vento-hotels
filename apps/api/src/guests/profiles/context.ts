// What every guest profile procedure does first (Stage 4 brick 9): the guests & sales switch, then
// the permission. Profiles are group data: filtered by the organization from the session, never by
// hotel; only their stays follow the member's hotels.
import { ORPCError } from '@orpc/server'
import { GUEST_READERS, maskEmail, maskPhone } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { guests } from '../../db/schema/reservations.ts'
import type { Reader } from '../../reservations/context.ts'
import { guestNotFound } from '../../reservations/errors.ts'
import { type Access, can, requireFeature } from '../../tenancy/access.ts'

export const READ_ONLY = 'Only front desk, managers and the owner can see guest profiles.'
export const EDIT_ONLY =
  'Only front desk, GMs and the owner can change a guest profile. Ask your GM.'
export const CONTACT_EDIT_ONLY =
  "Only front desk, GMs and the owner can change a guest's phone or email. Ask your GM."
export const BLACKLIST_ONLY = 'Only GMs and the owner can blacklist or merge guests. Ask your GM.'

export const canReadGuests = (access: Access): boolean =>
  GUEST_READERS.some((permission) => can(access, permission))

export function requireGuestRead(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!canReadGuests(access)) throw new ORPCError('FORBIDDEN', { message: READ_ONLY })
}

export function requireGuestEdit(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!can(access, 'reservation.manage')) throw new ORPCError('FORBIDDEN', { message: EDIT_ONLY })
}

export function requireBlacklistMerge(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!can(access, 'guest.blacklist_merge')) {
    throw new ORPCError('FORBIDDEN', { message: BLACKLIST_ONLY })
  }
}

// A merged profile's link leads to the one it was merged into (chains are kept one step long by
// merge, but older links are followed a few steps to be safe). Archived, not merged: not found.
export async function activeGuestId(
  db: Reader,
  access: Access,
  id: string,
): Promise<{ id: string; mergedFromId: string | null }> {
  let current = id
  for (let step = 0; step < 5; step++) {
    const [row] = await db
      .select({ archivedAt: guests.archivedAt, mergedIntoId: guests.mergedIntoId })
      .from(guests)
      .where(and(eq(guests.id, current), eq(guests.organizationId, access.organizationId)))
    if (!row) throw guestNotFound()
    if (!row.archivedAt) return { id: current, mergedFromId: current === id ? null : id }
    if (!row.mergedIntoId) throw guestNotFound()
    current = row.mergedIntoId
  }
  throw guestNotFound()
}

// What audit events keep of a guest's contact details: masked, never in full (NDPA 2023).
export function maskedValues(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values }
  if (typeof out.phone === 'string') out.phone = maskPhone(out.phone)
  if (typeof out.email === 'string') out.email = maskEmail(out.email)
  return out
}

export const maskedContact = (row: { phone: string | null; email: string | null }) => ({
  maskedPhone: row.phone ? maskPhone(row.phone) : null,
  maskedEmail: row.email ? maskEmail(row.email) : null,
})
