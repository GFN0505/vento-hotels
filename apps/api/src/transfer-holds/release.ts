// Releasing unpaid transfer holds (decision 0055): every minute, each hold past its time still
// awaiting is cancelled through the desk's cancel service, as the system, reason "Transfer not
// received in time", no penalty, every night released, and the guest is told. Under the
// reservation's lock the hold is read again: confirmed meanwhile (a confirm that won the race), it
// stays; covered another way (the desk took the money on the folio), or the booking no longer
// waiting (cancelled, checked in), the hold just ends. Idempotent: a second pass finds nothing due,
// and a job that runs twice at once serialises on the reservation's lock.
import { dec, newId, TRANSFER_HOLD_RULES, TRANSFER_RELEASE_REASON } from '@vento/shared'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { logger } from '../observability/log.ts'
import { cancelReservation } from '../reservations/change/end.ts'
import { type Loaded, loadForChange, versionOf } from '../reservations/change/load.ts'
import { type HoldRow, holdAccess, lockHold, SYSTEM_ACTOR, type Tx } from './context.ts'

type Reader = Pick<Database, 'execute'>

// Received on the reservation's folios, less what was paid back (naira).
export async function receivedOn(db: Reader, reservationId: string): Promise<string> {
  const { rows } = await db.execute<{ paid: string }>(sql`
    select coalesce(sum(case when p.direction::text = 'in' then p.amount_ngn else -p.amount_ngn end), 0)::numeric(14,2)::text as paid
    from payments p join folios f on f.id = p.folio_id
    where f.reservation_id = ${reservationId}::uuid`)
  return rows[0]?.paid ?? '0.00'
}

class NotDue extends Error {}

// When the hold really ends: its time, or an hour on from the guest's first "I've paid" so the desk
// can check the bank before the rooms go. Only the first press counts: pressing again can't keep
// unpaid rooms off sale.
export function releaseAt(hold: Pick<HoldRow, 'holdUntil' | 'saidPaidAt'>): Date {
  const grace = hold.saidPaidAt
    ? hold.saidPaidAt.getTime() + TRANSFER_HOLD_RULES.saidPaidGraceMinutes * 60_000
    : 0
  return new Date(Math.max(hold.holdUntil.getTime(), grace))
}

async function endHold(tx: Tx, hold: HoldRow, why: string, now: Date) {
  await tx
    .update(transferHolds)
    .set({ status: 'ended', endedAt: now, updatedAt: now })
    .where(eq(transferHolds.id, hold.id))
  await recordSystemAudit(
    tx,
    hold.organizationId,
    {
      action: 'transfer_hold.ended',
      entityType: 'transfer_hold',
      entityId: hold.id,
      propertyId: hold.propertyId,
      reason: why,
      after: { amount: hold.amount },
    },
    SYSTEM_ACTOR,
  )
}

// A booking cancelled, checked in or paid on its folio while held: the hold ends with it, in the
// caller's transaction under the reservation's lock (the guest's online cancel, the release job).
export async function endTransferHoldInTx(tx: Tx, reservationId: string, why: string) {
  const hold = await lockHold(tx, reservationId)
  if (hold?.status === 'awaiting') await endHold(tx, hold, why, new Date())
}

// Under the cancel service's lock: still awaiting and due, it's released; anything else rolls the
// cancel back.
async function onRelease(tx: Tx, loaded: Loaded, now: Date) {
  const hold = await lockHold(tx, loaded.reservation.id)
  if (hold?.status !== 'awaiting' || releaseAt(hold).getTime() > now.getTime()) throw new NotDue()
  if (dec(await receivedOn(tx, loaded.reservation.id)).greaterThanOrEqualTo(hold.amount)) {
    throw new NotDue()
  }
  await tx
    .update(transferHolds)
    .set({ status: 'released', endedAt: now, updatedAt: now })
    .where(eq(transferHolds.id, hold.id))
  await queueMessages(tx, { reservationId: loaded.reservation.id, kind: 'transfer_released' })
  await recordSystemAudit(
    tx,
    hold.organizationId,
    {
      action: 'transfer_hold.released',
      entityType: 'transfer_hold',
      entityId: hold.id,
      propertyId: hold.propertyId,
      reason: TRANSFER_RELEASE_REASON,
      after: {
        reservationNumber: loaded.reservation.number,
        amount: hold.amount,
        holdUntil: hold.holdUntil.toISOString(),
        saidPaid: hold.saidPaidCount > 0,
      },
    },
    SYSTEM_ACTOR,
  )
}

export type ReleaseOutcome = 'released' | 'ended' | 'not_due'

export async function releaseTransferHold(
  db: Database,
  hold: Pick<HoldRow, 'organizationId' | 'propertyId' | 'reservationId'>,
  now = new Date(),
): Promise<ReleaseOutcome> {
  const access = holdAccess(hold.organizationId, hold.propertyId, SYSTEM_ACTOR)
  const loaded = await loadForChange(db, access, hold.reservationId)
  const covered = dec(await receivedOn(db, hold.reservationId))
  const row = (
    await db.select().from(transferHolds).where(eq(transferHolds.reservationId, hold.reservationId))
  )[0]
  if (row?.status !== 'awaiting') return 'not_due'
  // Not waiting any more (checked in, cancelled), or paid on the folio: the hold just ends.
  if (loaded.reservation.status !== 'confirmed' || covered.greaterThanOrEqualTo(row.amount)) {
    const why =
      loaded.reservation.status !== 'confirmed'
        ? `Booking ${loaded.reservation.status.replace('_', ' ')}`
        : 'Paid on the folio'
    await db.transaction(async (tx) => {
      await loadForChange(tx, access, hold.reservationId, true)
      await endTransferHoldInTx(tx, hold.reservationId, why)
    })
    return 'ended'
  }
  try {
    await cancelReservation(
      db,
      access,
      {
        idempotencyKey: newId(),
        reservationId: hold.reservationId,
        version: versionOf(loaded),
        reason: 'deposit_not_paid',
        reasonText: TRANSFER_RELEASE_REASON,
      },
      { noPenalty: true, underLock: (tx, locked) => onRelease(tx, locked, now) },
    )
    return 'released'
  } catch (error) {
    if (error instanceof NotDue) return 'not_due'
    throw error
  }
}

// One pass of the job: the oldest due holds first, so a backlog never starves one.
export async function releaseDueTransferHolds(db: Database, now = new Date()) {
  const due = await db
    .select({
      organizationId: transferHolds.organizationId,
      propertyId: transferHolds.propertyId,
      reservationId: transferHolds.reservationId,
    })
    .from(transferHolds)
    .where(
      and(
        eq(transferHolds.status, 'awaiting'),
        lte(transferHolds.holdUntil, now),
        sql`coalesce(${transferHolds.saidPaidAt} + make_interval(mins => ${TRANSFER_HOLD_RULES.saidPaidGraceMinutes}), '-infinity'::timestamptz) <= ${now.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(transferHolds.holdUntil))
    .limit(100)
  let released = 0
  for (const hold of due) {
    try {
      if ((await releaseTransferHold(db, hold, now)) === 'released') released++
    } catch (error) {
      logger.warn(
        { err: error, reservationId: hold.reservationId },
        'Transfer hold not released yet',
      )
    }
  }
  return { released }
}
