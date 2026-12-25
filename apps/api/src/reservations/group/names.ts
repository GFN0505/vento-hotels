// Names on a group's rooms (spec: "Adding a name"): each named room gets its guest, found or created
// as in a booking, in one transaction with the reservation row locked (lock step 2b). Only rooms not
// yet checked in, cancelled or no-show take a name. A pasted name with the same first and last name
// and the same phone or email as one of the group's guests reuses that guest instead of making a
// duplicate. The change is kept in reservation_changes (kind `name`), so a resend replays.
import {
  type GuestFields,
  guestName,
  type NameRoomsInput,
  nameRoomsSchema,
  newId,
  rangesOverlap,
} from '@vento/shared'
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { type AuditEvent, recordAuditMany } from '../../audit/record.ts'
import { guests, reservationChanges, stays } from '../../db/schema/reservations.ts'
import type { Access } from '../../tenancy/access.ts'
import { loadForChange } from '../change/load.ts'
import { requireChange } from '../change/rules.ts'
import {
  type ChangeDb,
  changedView,
  inChangeTransaction,
  requestHashOf,
} from '../change/transaction.ts'
import type { Tx } from '../context.ts'
import { reservationNotFound } from '../errors.ts'
import { type GuestChoice, type NewGuestFields, resolveGuest } from '../guests.ts'
import { notAGroup, roomNotNameable, sameGuestTwice } from './errors.ts'

// The group-wide guest (any of the organization's, as booking finds them) a pasted line means, when
// the name and a contact detail match exactly.
async function sameGuest(tx: Tx, access: Access, fields: NewGuestFields): Promise<string | null> {
  const contact = [
    fields.phone ? eq(guests.phone, fields.phone) : undefined,
    fields.email ? sql`lower(${guests.email}) = ${fields.email.toLowerCase()}` : undefined,
  ].filter(Boolean)
  if (contact.length === 0) return null
  const [row] = await tx
    .select({ id: guests.id })
    .from(guests)
    .where(
      and(
        eq(guests.organizationId, access.organizationId),
        isNull(guests.archivedAt),
        sql`lower(${guests.firstName}) = ${fields.firstName.toLowerCase()}`,
        sql`lower(${guests.lastName}) = ${fields.lastName.toLowerCase()}`,
        or(...contact),
      ),
    )
    .limit(1)
  return row?.id ?? null
}

export async function nameRooms(
  db: ChangeDb,
  access: Access,
  raw: NameRoomsInput,
): Promise<{ named: number }> {
  requireChange(access)
  const input = nameRoomsSchema.parse(raw)
  const hash = requestHashOf(input)
  await inChangeTransaction(
    db,
    access,
    { idempotencyKey: input.idempotencyKey, reservationId: input.reservationId, hash },
    async (tx, hotel) => {
      const now = new Date()
      const loaded = await loadForChange(tx, access, input.reservationId, true)
      const r = loaded.reservation
      if (!r.groupName) throw notAGroup()
      const byId = new Map(loaded.stays.map((stay) => [stay.id, stay]))
      const context = {
        reservationId: r.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
      }
      const events: AuditEvent[] = []
      const picked: { stayId: string; guestId: string; name: string }[] = []
      for (const item of input.names) {
        const stay = byId.get(item.stayId)
        if (!stay) throw reservationNotFound()
        if (stay.status !== 'confirmed') throw roomNotNameable(stay.status)
        let choice = item.guest as GuestChoice
        if (choice.kind === 'new') {
          const id = await sameGuest(tx, access, choice.fields)
          if (id) choice = { kind: 'existing', id }
        }
        const guest = await resolveGuest(tx, access, choice, context)
        events.push(...guest.events)
        picked.push({ stayId: stay.id, guestId: guest.id, name: guest.name })
      }
      // The group as it will be: one guest can't sleep in two of its rooms on the same night.
      const after = loaded.stays.map((stay) => {
        const pick = picked.find((p) => p.stayId === stay.id)
        return pick ? { ...stay, guestId: pick.guestId, nameToCome: false } : stay
      })
      const live = after.filter(
        (s) => !s.nameToCome && s.status !== 'cancelled' && s.status !== 'no_show',
      )
      for (const pick of picked) {
        const mine = live.find((s) => s.id === pick.stayId)
        const twin = live.find(
          (s) =>
            mine &&
            s.id !== mine.id &&
            s.guestId === pick.guestId &&
            rangesOverlap(s.arrival, s.departure, mine.arrival, mine.departure),
        )
        if (twin) throw sameGuestTwice(pick.name)
      }
      const changed: { stayId: string; roomTypeName: string; from: string | null; to: string }[] =
        []
      const names = new Map<string, string>()
      for (const pick of picked) {
        const stay = byId.get(pick.stayId)
        if (!stay || (!stay.nameToCome && stay.guestId === pick.guestId)) continue
        let from: string | null = null
        if (!stay.nameToCome) {
          if (!names.has(stay.guestId)) {
            const [g] = await tx
              .select({ firstName: guests.firstName, lastName: guests.lastName })
              .from(guests)
              .where(eq(guests.id, stay.guestId))
            names.set(stay.guestId, g ? guestName(g) : '')
          }
          from = names.get(stay.guestId) ?? null
        }
        await tx
          .update(stays)
          .set({
            guestId: pick.guestId,
            nameToCome: false,
            version: stay.version + 1,
            updatedAt: now,
          })
          .where(eq(stays.id, stay.id))
        changed.push({ stayId: stay.id, roomTypeName: stay.roomTypeName, from, to: pick.name })
        events.push({
          action: 'stay.guest_named',
          entityType: 'reservation',
          entityId: r.id,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          before: {
            stayId: stay.id,
            guestId: stay.nameToCome ? null : stay.guestId,
            guestName: from,
          },
          after: {
            stayId: stay.id,
            reservationNumber: r.number,
            groupName: r.groupName,
            roomTypeName: stay.roomTypeName,
            guestId: pick.guestId,
            guestName: pick.name,
          },
        })
      }
      const changeId = newId()
      await tx.insert(reservationChanges).values({
        id: changeId,
        organizationId: access.organizationId,
        propertyId: hotel.id,
        reservationId: r.id,
        stayId: changed.length === 1 ? (changed[0]?.stayId ?? null) : null,
        kind: 'name',
        idempotencyKey: input.idempotencyKey,
        requestHash: hash,
        before: { rooms: changed.map((c) => ({ stayId: c.stayId, guestName: c.from })) },
        after: { named: changed.length, rooms: changed },
        businessDate: hotel.businessDate,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
      })
      await recordAuditMany(tx, access, events)
      return changedView(tx, r.id, changeId)
    },
  )
  const [row] = await db
    .select({ after: reservationChanges.after })
    .from(reservationChanges)
    .where(
      and(
        eq(reservationChanges.organizationId, access.organizationId),
        eq(reservationChanges.idempotencyKey, input.idempotencyKey),
      ),
    )
  return { named: (row?.after as { named?: number } | undefined)?.named ?? 0 }
}
