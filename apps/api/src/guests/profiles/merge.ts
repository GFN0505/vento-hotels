// Merging two duplicate profiles (spec: "Merge"). Both rows are locked in id order, so two people
// merging the same pair at once queue: the second finds the other archived ("Already merged").
// In one transaction everything linked to the other profile moves to the kept one (reservations,
// stays, conversations, guest messages, notes; each kind of ID data only when the kept profile has
// none of that kind), the
// chosen fields are copied, flags are combined, and the other profile is archived with a pointer
// to the kept one. Never deleted. Inventory isn't touched: the bookings stay as they are.
import { ORPCError } from '@orpc/server'
import {
  type MergeField,
  type MergeSide,
  mergeGuestsInputSchema,
  PREFERENCES_MAX,
} from '@vento/shared'
import { and, asc, count, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { guestIdDocuments, guestRegistrations } from '../../db/schema/front-desk.ts'
import { guestMessages } from '../../db/schema/guest-messages.ts'
import { guestNotes } from '../../db/schema/guest-profiles.ts'
import { conversations } from '../../db/schema/inbox.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import type { Tx } from '../../reservations/context.ts'
import { guestNotFound } from '../../reservations/errors.ts'
import type { Access } from '../../tenancy/access.ts'
import { maskedValues, requireBlacklistMerge, requireGuestRead } from './context.ts'
import { guestRows } from './list.ts'
import { guestSince, stayTotals } from './profile.ts'

type Guest = typeof guests.$inferSelect

const alreadyMerged = () =>
  new ORPCError('CONFLICT', {
    message: 'Already merged. Open the kept profile.',
    data: { code: 'ALREADY_MERGED' },
  })

// The compare view: both profiles as the merge would see them, masked.
export async function compareGuests(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  input: { a: string; b: string },
): Promise<{ a: MergeSide; b: MergeSide }> {
  requireGuestRead(access)
  const ids = [input.a, input.b]
  const rows = await db
    .select()
    .from(guests)
    .where(and(eq(guests.organizationId, access.organizationId), inArray(guests.id, ids)))
  const listed = await guestRows(db, access, ids)
  const side = async (id: string): Promise<MergeSide> => {
    const row = rows.find((r) => r.id === id)
    const base = listed.get(id)
    if (!row || !base) throw guestNotFound()
    if (row.mergedIntoId) throw alreadyMerged()
    if (row.archivedAt) throw guestNotFound()
    const [notes] = await db
      .select({ n: count() })
      .from(guestNotes)
      .where(and(eq(guestNotes.guestId, id), isNull(guestNotes.archivedAt)))
    const [registration] = await db
      .select({ id: guestRegistrations.id })
      .from(guestRegistrations)
      .where(
        and(
          eq(guestRegistrations.organizationId, access.organizationId),
          eq(guestRegistrations.guestId, id),
          sql`${guestRegistrations.idNumberMasked} is not null`,
        ),
      )
      .limit(1)
    const totals = await stayTotals(db, access, id)
    return {
      ...base,
      since: guestSince(row.createdAt, totals.first),
      preferences: row.preferences,
      blacklistReason: row.blacklisted ? row.blacklistReason : null,
      idOnFile: Boolean(registration),
      notes: notes?.n ?? 0,
      spent: totals.spent,
    }
  }
  return { a: await side(input.a), b: await side(input.b) }
}

// Kept first, then the other's not already there (any case), up to the limit.
function unionPreferences(kept: string[], other: string[]): string[] {
  const seen = new Set(kept.map((p) => p.toLowerCase()))
  const out = [...kept]
  for (const p of other) {
    if (out.length >= PREFERENCES_MAX) break
    if (seen.has(p.toLowerCase())) continue
    seen.add(p.toLowerCase())
    out.push(p)
  }
  return out
}

const FIELD_COLUMNS: Record<MergeField, (keyof Guest)[]> = {
  title: ['title'],
  names: ['firstName', 'lastName'],
  phone: ['phone'],
  email: ['email'],
  nationality: ['nationality'],
}

// Each kind of ID data is decided on its own: a kept profile with a registration but no ID photo
// still takes the other's photo, and the other way round.
async function holdsRegistration(
  tx: Tx,
  organizationId: string,
  guestId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: guestRegistrations.id })
    .from(guestRegistrations)
    .where(
      and(
        eq(guestRegistrations.organizationId, organizationId),
        eq(guestRegistrations.guestId, guestId),
        sql`${guestRegistrations.idNumberMasked} is not null`,
      ),
    )
    .limit(1)
  return Boolean(row)
}

async function holdsIdDocument(tx: Tx, organizationId: string, guestId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: guestIdDocuments.id })
    .from(guestIdDocuments)
    .where(
      and(
        eq(guestIdDocuments.organizationId, organizationId),
        eq(guestIdDocuments.guestId, guestId),
      ),
    )
    .limit(1)
  return Boolean(row)
}

// Re-points one table's guest links; returns how many moved.
async function move(
  tx: Tx,
  table:
    | typeof reservations
    | typeof stays
    | typeof conversations
    | typeof guestMessages
    | typeof guestNotes
    | typeof guestRegistrations
    | typeof guestIdDocuments,
  organizationId: string,
  from: string,
  to: string,
): Promise<number> {
  const moved = await tx
    .update(table)
    .set({ guestId: to, updatedAt: new Date() })
    .where(and(eq(table.organizationId, organizationId), eq(table.guestId, from)))
    .returning({ id: table.id })
  return moved.length
}

export async function mergeGuests(
  db: Database,
  access: Access,
  raw: z.input<typeof mergeGuestsInputSchema>,
): Promise<{ id: string }> {
  requireBlacklistMerge(access)
  const input = mergeGuestsInputSchema.parse(raw)
  const org = access.organizationId
  return db.transaction(async (tx) => {
    // Both rows, in id order (deadlock safety), whatever their state; another group's are absent.
    const locked = await tx
      .select()
      .from(guests)
      .where(
        and(
          eq(guests.organizationId, org),
          or(eq(guests.id, input.keptId), eq(guests.id, input.otherId)),
        ),
      )
      .orderBy(asc(guests.id))
      .for('update')
    const kept = locked.find((g) => g.id === input.keptId)
    const other = locked.find((g) => g.id === input.otherId)
    if (!kept || !other) throw guestNotFound()
    if (kept.mergedIntoId || other.mergedIntoId) throw alreadyMerged()
    if (kept.archivedAt || other.archivedAt) {
      throw new ORPCError('CONFLICT', { message: "An archived profile can't be merged." })
    }

    const chosen: Partial<Guest> = {}
    const changed: string[] = []
    for (const [field, pick] of Object.entries(input.fields) as [MergeField, 'kept' | 'other'][]) {
      if (pick !== 'other') continue
      for (const column of FIELD_COLUMNS[field]) {
        if (other[column] !== kept[column]) {
          ;(chosen as Record<string, unknown>)[column] = other[column]
          changed.push(column)
        }
      }
    }
    const next = { ...kept, ...chosen }
    if (!next.phone && !next.email) {
      // The kept profile must still be reachable: take the other's contact where kept has none.
      next.phone = next.phone ?? other.phone
      next.email = next.email ?? other.email
      chosen.phone = next.phone
      chosen.email = next.email
    }
    const blacklisted = kept.blacklisted || other.blacklisted
    const optedOut =
      [kept.reviewRequestsOptedOutAt, other.reviewRequestsOptedOutAt]
        .filter((d): d is Date => d !== null)
        .sort((a, b) => a.getTime() - b.getTime())[0] ?? null

    // The other first, so the kept profile's new phone or email never meets a constraint twice.
    await tx
      .update(guests)
      .set({ archivedAt: new Date(), mergedIntoId: kept.id })
      .where(eq(guests.id, other.id))
    // Profiles merged into the other earlier now point at the kept one (one step, always).
    await tx
      .update(guests)
      .set({ mergedIntoId: kept.id })
      .where(and(eq(guests.organizationId, org), eq(guests.mergedIntoId, other.id)))
    await tx
      .update(guests)
      .set({
        ...chosen,
        vip: kept.vip || other.vip,
        preferences: unionPreferences(kept.preferences, other.preferences),
        reviewRequestsOptedOutAt: optedOut,
        // The other profile's blacklist history stays on its archived row (append-only);
        // readProfile reads it through mergedIntoId.
        blacklisted,
        blacklistReason: kept.blacklisted
          ? kept.blacklistReason
          : other.blacklisted
            ? other.blacklistReason
            : null,
        blacklistedAt: kept.blacklisted
          ? kept.blacklistedAt
          : other.blacklisted
            ? other.blacklistedAt
            : null,
      })
      .where(eq(guests.id, kept.id))

    const registrationsMove = !(await holdsRegistration(tx, org, kept.id))
    const documentsMove = !(await holdsIdDocument(tx, org, kept.id))
    const moved = {
      reservations: await move(tx, reservations, org, other.id, kept.id),
      stays: await move(tx, stays, org, other.id, kept.id),
      conversations: await move(tx, conversations, org, other.id, kept.id),
      guestMessages: await move(tx, guestMessages, org, other.id, kept.id),
      notes: await move(tx, guestNotes, org, other.id, kept.id),
      // ID data the kept profile already has of that kind stays on the archived profile, reached
      // through its mergedIntoId (export and erasure follow it).
      registrations: registrationsMove
        ? await move(tx, guestRegistrations, org, other.id, kept.id)
        : 0,
      idDocuments: documentsMove ? await move(tx, guestIdDocuments, org, other.id, kept.id) : 0,
    }
    const keptValues = Object.fromEntries(changed.map((c) => [c, next[c as keyof Guest]]))
    await recordAudit(tx, access, {
      action: 'guest.merged',
      entityType: 'guest',
      entityId: kept.id,
      before: { keptId: kept.id, otherId: other.id },
      after: {
        keptId: kept.id,
        otherId: other.id,
        fields: changed,
        ...maskedValues(keptValues),
        vip: kept.vip || other.vip,
        blacklisted,
        moved,
      },
    })
    return { id: kept.id }
  })
}
