// Overbooked reservations (Stage 4 brick 5, decision 0007): an OTA booking taken past rooms plus
// the overbooking limit is kept and flagged, never refused (the guest already has the OTA's
// confirmation). The flag clears when its nights fit again: the booking moved to a type with rooms
// left, its dates changed, it was cancelled, or another booking on those nights ended.
// A night is over when rooms booked exceed rooms sellable that night plus the type's limit.
import { addDays, nightsBetween } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { type AuditEvent, recordAuditMany } from '../audit/record.ts'
import { reservations, stays } from '../db/schema/reservations.ts'
import type { Access } from '../tenancy/access.ts'
import type { BookingHotel, Reader, Tx } from './context.ts'
import { bookedFor, capacityOf, keyOf, type NightKey, roomsOn, type Scope } from './locks.ts'

export type OverNight = NightKey & { roomTypeName: string; over: number }

// The nights among `keys` where more rooms are booked than the type can take with its limit.
export async function overNights(
  db: Reader,
  scope: Scope,
  keys: readonly NightKey[],
): Promise<OverNight[]> {
  if (keys.length === 0) return []
  const types = [...new Set(keys.map((key) => key.roomTypeId))]
  const dates = keys.map((key) => key.date).sort()
  const capacity = await capacityOf(db, scope, types)
  const booked = await bookedFor(db, scope, types, dates[0] ?? '', dates.at(-1) ?? '')
  const out: OverNight[] = []
  const seen = new Set<string>()
  for (const key of keys) {
    if (seen.has(keyOf(key))) continue
    seen.add(keyOf(key))
    const cap = capacity.get(key.roomTypeId)
    const sold = booked.get(keyOf(key)) ?? 0
    const over = sold - roomsOn(cap, key.date) - (cap?.limit ?? 0)
    if (over > 0) out.push({ ...key, roomTypeName: cap?.name ?? '', over })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

const nightKeys = (stay: { roomTypeId: string; arrival: string; departure: string }) =>
  Array.from({ length: nightsBetween(stay.arrival, stay.departure) }, (_, i) => ({
    roomTypeId: stay.roomTypeId,
    date: addDays(stay.arrival, i),
  }))

// Confirmed nights of a reservation, as stored now.
async function confirmedNights(db: Reader, reservationId: string): Promise<NightKey[]> {
  const rows = await db
    .select({ roomTypeId: stays.roomTypeId, arrival: stays.arrival, departure: stays.departure })
    .from(stays)
    .where(and(eq(stays.reservationId, reservationId), eq(stays.status, 'confirmed')))
  return rows.flatMap(nightKeys)
}

export function overbookedEvent(
  hotel: Pick<BookingHotel, 'id' | 'businessDate'>,
  reservation: { id: string; number: string },
  over: OverNight[],
  extra: Record<string, unknown> = {},
): AuditEvent {
  return {
    action: 'reservation.overbooked',
    entityType: 'reservation',
    entityId: reservation.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: {
      reservationNumber: reservation.number,
      nights: over.map((n) => ({ date: n.date, roomTypeName: n.roomTypeName, short: n.over })),
      ...extra,
    },
  }
}

// Sets or clears the flag of the reservation itself (`own`, already locked by the caller) and of
// other overbooked reservations with a confirmed night among `released` (their rows taken only if
// free: one being changed right now recomputes its own flag). Audits each change.
export async function settleOverbooked(
  tx: Tx,
  access: Access,
  hotel: Pick<BookingHotel, 'id' | 'businessDate'>,
  options: { own?: { id: string; number: string; overbooked: boolean }; released?: NightKey[] },
): Promise<void> {
  const scope: Scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const events: AuditEvent[] = []
  const own = options.own
  if (own) {
    const over = await overNights(tx, scope, await confirmedNights(tx, own.id))
    if (over.length > 0 && !own.overbooked) {
      await tx.update(reservations).set({ overbooked: true }).where(eq(reservations.id, own.id))
      events.push(overbookedEvent(hotel, own, over))
    } else if (over.length === 0 && own.overbooked) {
      await tx.update(reservations).set({ overbooked: false }).where(eq(reservations.id, own.id))
      events.push(clearedEvent(hotel, own))
    }
  }
  const released = options.released ?? []
  if (released.length > 0) {
    const types = [...new Set(released.map((k) => k.roomTypeId))]
    const dates = released.map((k) => k.date).sort()
    const candidates = await tx
      .select({ id: reservations.id, number: reservations.number })
      .from(reservations)
      .where(
        and(
          eq(reservations.organizationId, scope.organizationId),
          eq(reservations.propertyId, scope.propertyId),
          eq(reservations.overbooked, true),
          own ? sql`${reservations.id} <> ${own.id}` : undefined,
          sql`exists (select 1 from ${stays} s where s.reservation_id = ${reservations.id}
            and s.status = 'confirmed' and s.room_type_id = any(${sql.param(types)}::uuid[])
            and s.arrival <= ${dates.at(-1)} and s.departure > ${dates[0]})`,
        ),
      )
      // SKIP LOCKED: a candidate held by another transaction (its own modify or cancel, which
      // settles it itself) is left alone rather than waited for. The read of its nights below can
      // then be a moment stale; the worst case is a flag left on that the next change on those
      // nights, or that booking's own, clears. It never clears one that is still short.
      .for('update', { skipLocked: true })
    for (const candidate of candidates) {
      const over = await overNights(tx, scope, await confirmedNights(tx, candidate.id))
      if (over.length > 0) continue
      await tx
        .update(reservations)
        .set({ overbooked: false })
        .where(inArray(reservations.id, [candidate.id]))
      events.push(clearedEvent(hotel, candidate))
    }
  }
  if (events.length) await recordAuditMany(tx, access, events)
}

function clearedEvent(
  hotel: Pick<BookingHotel, 'id' | 'businessDate'>,
  reservation: { id: string; number: string },
): AuditEvent {
  return {
    action: 'reservation.overbooking_cleared',
    entityType: 'reservation',
    entityId: reservation.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    after: { reservationNumber: reservation.number },
  }
}
