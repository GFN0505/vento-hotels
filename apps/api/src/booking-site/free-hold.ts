// A room reserved free (decision 0056), held until the hotel's cut-off on the arrival day. The guest
// can say they're still coming (held an hour past the time they give); the desk can keep the room;
// money on the folio keeps it too. Past its time a job every minute cancels it through the desk's
// cancel service: no charge, every night back on sale, the guest told. Every change is made under
// the reservation's lock, so a check-in, a keep and a release leave exactly one outcome.
import {
  calendarDateIn,
  checkInOn,
  dec,
  FREE_RELEASE_REASON,
  featuresOn,
  newId,
  SITE_RESERVE_RULES,
  type SiteFreeHold,
} from '@vento/shared'
import { and, asc, eq, lte } from 'drizzle-orm'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { bookingSites, siteBookings } from '../db/schema/booking-site.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { logger } from '../observability/log.ts'
import { cancelReservation } from '../reservations/change/end.ts'
import { loadForChange, reservationHotel, versionOf } from '../reservations/change/load.ts'
import { requireChange } from '../reservations/change/rules.ts'
import { readBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { holdTimeWords } from '../transfer-holds/guest.ts'
import { receivedOn } from '../transfer-holds/release.ts'
import { SITE_ACTOR, siteAccess } from './access.ts'
import { SiteProblem } from './errors.ts'
import { freeHoldEnd } from './reserve.ts'

type Row = typeof siteBookings.$inferSelect
type Hold = Row & { releaseAt: Date }

const holding = (row: Row | undefined | null): row is Hold =>
  row?.releaseStatus === 'holding' && row.releaseAt !== null

async function lockRow(tx: Tx, reservationId: string) {
  const [row] = await tx
    .select()
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, reservationId))
    .for('update')
  return row
}

async function settle(tx: Tx, row: Row, status: 'kept' | 'released' | 'ended', now: Date) {
  await tx
    .update(siteBookings)
    .set({ releaseStatus: status, updatedAt: now })
    .where(eq(siteBookings.id, row.id))
}

// The whole hours after the cut-off, still ahead, up to 23:00: only on the arrival day.
export function lateChoices(
  row: Row,
  stay: { arrival: string; timeZone: string },
  now = new Date(),
): string[] {
  if (!holding(row) || row.releaseAt.getTime() <= now.getTime()) return []
  if (calendarDateIn(stay.timeZone, now) !== stay.arrival) return []
  const out: string[] = []
  for (let hour = 0; hour <= SITE_RESERVE_RULES.lastLateHour; hour++) {
    const time = `${String(hour).padStart(2, '0')}:00`
    const at = checkInOn(stay.arrival, { checkInTime: time, timeZone: stay.timeZone })
    if (at.getTime() > now.getTime() && lateEnd(at) > row.releaseAt.getTime()) out.push(time)
  }
  return out
}

const lateEnd = (at: Date) => at.getTime() + SITE_RESERVE_RULES.lateGraceMinutes * 60_000

export function freeHoldView(
  row: Row,
  stay: { arrival: string; timeZone: string; bookAgain: string | null; open: boolean },
  now = new Date(),
): SiteFreeHold | null {
  if (!row.releaseStatus || !row.releaseAt) return null
  return {
    status: row.releaseStatus,
    untilText: holdTimeWords(row.releaseAt, stay.timeZone, now),
    lateChoices: stay.open ? lateChoices(row, stay, now) : [],
    bookAgain: stay.bookAgain,
  }
}

const tooLate = () =>
  new SiteProblem(
    409,
    'HOLD_OVER',
    "That time isn't open any more. Call the hotel to keep your room.",
  )

// "I'm still coming": the guest picks a time and the room is held an hour past it.
export async function guestComing(
  db: Database,
  access: Access,
  reservationId: string,
  hotel: { id: string; timeZone: string },
  time: string,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const { reservation } = await loadForChange(tx, access, reservationId, true)
    const row = await lockRow(tx, reservationId)
    const stay = { arrival: reservation.arrival, timeZone: hotel.timeZone }
    if (reservation.status !== 'confirmed' || !holding(row)) throw tooLate()
    if (!lateChoices(row, stay, now).includes(time)) throw tooLate()
    const until = new Date(
      lateEnd(checkInOn(stay.arrival, { checkInTime: time, timeZone: stay.timeZone })),
    )
    await tx
      .update(siteBookings)
      .set({ releaseAt: until, updatedAt: now })
      .where(eq(siteBookings.id, row.id))
    await recordSystemAudit(
      tx,
      access.organizationId,
      {
        action: 'site_booking.guest_coming_later',
        entityType: 'reservation',
        entityId: reservationId,
        propertyId: hotel.id,
        before: { heldUntil: row.releaseAt.toISOString() },
        after: { arriving: time, heldUntil: until.toISOString() },
      },
      'Guest',
    )
  })
}

// The desk keeps the room whatever the time: the guest called, or is standing there.
export async function keepRoom(
  db: Database,
  access: Access,
  input: { reservationId: string },
): Promise<{ reservationId: string }> {
  requireChange(access)
  await reservationHotel(db, access, input.reservationId)
  await db.transaction(async (tx) => {
    const { reservation } = await loadForChange(tx, access, input.reservationId, true)
    const hotel = await readBookingHotel(tx, access, reservation.propertyId)
    const row = await lockRow(tx, input.reservationId)
    if (reservation.status !== 'confirmed' || !holding(row)) return
    await settle(tx, row, 'kept', new Date())
    await recordAudit(tx, access, {
      action: 'site_booking.room_kept',
      entityType: 'reservation',
      entityId: input.reservationId,
      propertyId: reservation.propertyId,
      businessDate: hotel.businessDate,
      before: { heldUntil: row.releaseAt.toISOString() },
      after: { kept: true, reservationNumber: reservation.number },
    })
  })
  return input
}

// The desk moved the stay to other dates: a room reserved free is held until the new arrival day's
// cut-off. In the caller's transaction, under the reservation's lock.
export async function moveFreeHold(
  tx: Tx,
  access: Access,
  reservationId: string,
  arrival: { from: string; to: string },
  timeZone: string,
  now = new Date(),
): Promise<void> {
  // Another change to the stay leaves a late guest's own time alone.
  if (arrival.from === arrival.to) return
  const row = await lockRow(tx, reservationId)
  if (!holding(row)) return
  const [site] = await tx
    .select()
    .from(bookingSites)
    .where(
      and(
        eq(bookingSites.organizationId, row.organizationId),
        eq(bookingSites.propertyId, row.propertyId),
      ),
    )
  if (!site) return
  const releaseAt = freeHoldEnd(site, { timeZone }, arrival.to, now)
  await tx
    .update(siteBookings)
    .set({ releaseAt, updatedAt: now })
    .where(eq(siteBookings.id, row.id))
  await recordAudit(tx, access, {
    action: 'site_booking.hold_moved',
    entityType: 'reservation',
    entityId: reservationId,
    propertyId: row.propertyId,
    before: { arrival: arrival.from, heldUntil: row.releaseAt.toISOString() },
    after: { arrival: arrival.to, heldUntil: releaseAt.toISOString() },
  })
}

class NotDue extends Error {}

export async function releaseFreeHold(
  db: Database,
  due: Pick<Row, 'organizationId' | 'propertyId' | 'reservationId'>,
  now: Date,
): Promise<'released' | 'kept' | 'ended' | 'not_due'> {
  const access = siteAccess(due.organizationId, due.propertyId, featuresOn(new Map(), true))
  const loaded = await loadForChange(db, access, due.reservationId)
  const hotel = await readBookingHotel(db, access, due.propertyId)
  const { reservation } = loaded
  const paid = async (reader: Pick<Database, 'execute'>) =>
    dec(await receivedOn(reader, due.reservationId)).greaterThan(0)
  // Checked in or cancelled; or night audit has moved on, and it marks the no-show itself.
  const over = reservation.status !== 'confirmed' || reservation.arrival < hotel.businessDate
  if (over || reservation.guarantee !== 'none' || (await paid(db))) {
    const status = over ? 'ended' : 'kept'
    await db.transaction(async (tx) => {
      await loadForChange(tx, access, due.reservationId, true)
      const row = await lockRow(tx, due.reservationId)
      if (!holding(row)) return
      await settle(tx, row, status, now)
      await recordSystemAudit(
        tx,
        due.organizationId,
        {
          action: status === 'kept' ? 'site_booking.room_kept' : 'site_booking.hold_ended',
          entityType: 'reservation',
          entityId: due.reservationId,
          propertyId: due.propertyId,
          businessDate: hotel.businessDate,
          before: { hold: 'holding', heldUntil: row.releaseAt.toISOString() },
          after: { hold: status },
        },
        SITE_ACTOR,
      )
    })
    return status
  }
  try {
    await cancelReservation(
      db,
      access,
      {
        idempotencyKey: newId(),
        reservationId: due.reservationId,
        version: versionOf(loaded),
        reason: 'other',
        reasonText: FREE_RELEASE_REASON,
      },
      {
        noPenalty: true,
        underLock: async (tx) => {
          const row = await lockRow(tx, due.reservationId)
          if (!holding(row) || row.releaseAt.getTime() > now.getTime()) throw new NotDue()
          if (await paid(tx)) throw new NotDue()
          await settle(tx, row, 'released', now)
          await queueMessages(tx, { reservationId: due.reservationId, kind: 'room_released' })
        },
      },
    )
    return 'released'
  } catch (error) {
    if (error instanceof NotDue) return 'not_due'
    throw error
  }
}

// One pass of the job.
export async function releaseFreeHolds(db: Database, now = new Date()) {
  const due = await db
    .select({
      organizationId: siteBookings.organizationId,
      propertyId: siteBookings.propertyId,
      reservationId: siteBookings.reservationId,
    })
    .from(siteBookings)
    .where(and(eq(siteBookings.releaseStatus, 'holding'), lte(siteBookings.releaseAt, now)))
    .orderBy(asc(siteBookings.releaseAt))
    .limit(100)
  let released = 0
  for (const row of due) {
    try {
      if ((await releaseFreeHold(db, row, now)) === 'released') released++
    } catch (error) {
      logger.warn({ err: error, reservationId: row.reservationId }, 'Free hold not released yet')
    }
  }
  return { released }
}

// For the desk's reservation page.
export async function freeHoldOf(db: Pick<Database, 'select'>, reservationId: string) {
  const [row] = await db
    .select({ status: siteBookings.releaseStatus, until: siteBookings.releaseAt })
    .from(siteBookings)
    .where(eq(siteBookings.reservationId, reservationId))
  return row?.status && row.until ? { status: row.status, until: row.until.toISOString() } : null
}
