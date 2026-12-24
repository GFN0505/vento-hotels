// Editing a profile (spec: "Profile"): details as corrections (an empty field keeps the record),
// VIP, preferences and notes. Each change locks the guest's row and writes its audit event in the
// same transaction; contact details are masked in the events (NDPA 2023).
import { ORPCError } from '@orpc/server'
import {
  CONTACT_MESSAGE,
  type GuestCorrections,
  type GuestProfile,
  preferencesSchema,
} from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { guestNotes } from '../../db/schema/guest-profiles.ts'
import { guests } from '../../db/schema/reservations.ts'
import type { Tx } from '../../reservations/context.ts'
import { guestNotFound } from '../../reservations/errors.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { activeGuestId, CONTACT_EDIT_ONLY, maskedValues, requireGuestEdit } from './context.ts'
import { readProfile } from './profile.ts'

// The active guest's row, locked for this transaction.
export async function lockGuest(tx: Tx, access: Access, id: string) {
  const [row] = await tx
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.id, id),
        eq(guests.organizationId, access.organizationId),
        isNull(guests.archivedAt),
      ),
    )
    .for('update')
  if (!row) throw guestNotFound()
  return row
}

// Runs a change on the active profile a link names (a merged one's link names the kept one).
async function onProfile(
  db: Database,
  access: Access,
  id: string,
  change: (tx: Tx, guest: Awaited<ReturnType<typeof lockGuest>>) => Promise<void>,
): Promise<GuestProfile> {
  const found = await activeGuestId(db, access, id)
  return db.transaction(async (tx) => {
    const guest = await lockGuest(tx, access, found.id)
    await change(tx, guest)
    return readProfile(tx, access, guest.id)
  })
}

const EDITABLE = ['title', 'firstName', 'lastName', 'phone', 'email', 'nationality'] as const

export async function updateGuest(
  db: Database,
  access: Access,
  input: { id: string; corrections: GuestCorrections },
): Promise<GuestProfile> {
  requireGuestEdit(access)
  return onProfile(db, access, input.id, async (tx, guest) => {
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    for (const key of EDITABLE) {
      const value = input.corrections[key]
      if (value !== undefined && value !== guest[key]) {
        before[key] = guest[key]
        after[key] = value
      }
    }
    if (Object.keys(after).length === 0) return
    // A guest's phone and email: `guest.edit` (privacy gaps), the same rule as while booking.
    if (('phone' in after || 'email' in after) && !can(access, 'guest.edit')) {
      throw new ORPCError('FORBIDDEN', { message: CONTACT_EDIT_ONLY })
    }
    const next = { ...guest, ...after }
    if (!next.phone && !next.email) {
      throw new ORPCError('BAD_REQUEST', { message: CONTACT_MESSAGE, data: { field: 'phone' } })
    }
    await tx.update(guests).set(after).where(eq(guests.id, guest.id))
    await recordAudit(tx, access, {
      action: 'guest.updated',
      entityType: 'guest',
      entityId: guest.id,
      before: maskedValues(before),
      after: { fields: Object.keys(after), ...maskedValues(after) },
    })
  })
}

export async function setVip(
  db: Database,
  access: Access,
  input: { id: string; vip: boolean },
): Promise<GuestProfile> {
  requireGuestEdit(access)
  return onProfile(db, access, input.id, async (tx, guest) => {
    if (guest.vip === input.vip) return
    await tx.update(guests).set({ vip: input.vip }).where(eq(guests.id, guest.id))
    await recordAudit(tx, access, {
      action: 'guest.vip_changed',
      entityType: 'guest',
      entityId: guest.id,
      before: { vip: guest.vip },
      after: { vip: input.vip },
    })
  })
}

export async function setPreferences(
  db: Database,
  access: Access,
  input: { id: string; preferences: string[] },
): Promise<GuestProfile> {
  requireGuestEdit(access)
  const preferences = preferencesSchema.parse(input.preferences)
  return onProfile(db, access, input.id, async (tx, guest) => {
    if (JSON.stringify(guest.preferences) === JSON.stringify(preferences)) return
    await tx.update(guests).set({ preferences }).where(eq(guests.id, guest.id))
    await recordAudit(tx, access, {
      action: 'guest.preferences_changed',
      entityType: 'guest',
      entityId: guest.id,
      before: { preferences: guest.preferences },
      after: { preferences },
    })
  })
}

export async function addNote(
  db: Database,
  access: Access,
  input: { id: string; body: string },
): Promise<GuestProfile> {
  requireGuestEdit(access)
  return onProfile(db, access, input.id, async (tx, guest) => {
    const [note] = await tx
      .insert(guestNotes)
      .values({
        organizationId: access.organizationId,
        guestId: guest.id,
        body: input.body,
        byMemberId: access.memberId,
        byName: access.userName,
      })
      .returning({ id: guestNotes.id })
    await recordAudit(tx, access, {
      action: 'guest.note_added',
      entityType: 'guest',
      entityId: guest.id,
      after: { noteId: note?.id, length: input.body.length },
    })
  })
}

// Only the author archives their note; it is then hidden, never deleted.
export async function archiveNote(
  db: Database,
  access: Access,
  input: { noteId: string },
): Promise<GuestProfile> {
  requireGuestEdit(access)
  const notFound = () => new ORPCError('NOT_FOUND', { message: "We couldn't find that note" })
  return db.transaction(async (tx) => {
    const noteWhere = and(
      eq(guestNotes.id, input.noteId),
      eq(guestNotes.organizationId, access.organizationId),
      isNull(guestNotes.archivedAt),
    )
    const [seen] = await tx
      .select({ guestId: guestNotes.guestId })
      .from(guestNotes)
      .where(noteWhere)
    if (!seen) throw notFound()
    // The guest first, then the note, as a merge locks them: never the other way round.
    const guest = await lockGuest(tx, access, seen.guestId)
    const [note] = await tx
      .select()
      .from(guestNotes)
      .where(and(noteWhere, eq(guestNotes.guestId, guest.id)))
      .for('update')
    if (!note) throw notFound()
    if (note.byMemberId !== access.memberId) {
      throw new ORPCError('FORBIDDEN', {
        message: 'Only the person who wrote a note can archive it.',
      })
    }
    await tx.update(guestNotes).set({ archivedAt: new Date() }).where(eq(guestNotes.id, note.id))
    await recordAudit(tx, access, {
      action: 'guest.note_archived',
      entityType: 'guest',
      entityId: guest.id,
      after: { noteId: note.id },
    })
    return readProfile(tx, access, guest.id)
  })
}
