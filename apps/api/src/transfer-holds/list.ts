// Front desk › Transfers to confirm (decision 0055): one hotel's bookings awaiting a transfer, the
// ones whose guest pressed "I've paid" first (oldest press first), then by when they're released.
// Read by whoever works the front desk lists; confirming needs Take payment (transfers.confirm).
import {
  nightsBetween,
  pageOffset,
  type TransferCount,
  type Transfers,
  type TransfersInput,
  toPage,
  transfersInputSchema,
} from '@vento/shared'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { transferHolds } from '../db/schema/transfer-holds.ts'
import { noPermission } from '../folios/errors.ts'
import { readBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature, requireListableHotel } from '../tenancy/access.ts'

type Reader = Pick<Database, 'select'>

const READERS = ['payment.take', 'reservation.manage', 'leakage.view'] as const
export const TRANSFERS_ONLY =
  'Only front desk, cashiers and managers see transfers to confirm. Ask your GM.'

export function requireTransfersRead(access: Access) {
  requireFeature(access, 'front_desk')
  if (!READERS.some((permission) => can(access, permission))) throw noPermission(TRANSFERS_ONLY)
}

const awaitingAt = (organizationId: string, propertyId: string) =>
  and(
    eq(transferHolds.organizationId, organizationId),
    eq(transferHolds.propertyId, propertyId),
    eq(transferHolds.status, 'awaiting'),
    // A booking cancelled or checked in meanwhile waits for the job to end its hold: not listed.
    eq(reservations.status, 'confirmed'),
  )

export async function transfersToConfirm(
  db: Reader,
  access: Access,
  raw: TransfersInput,
): Promise<Transfers> {
  requireTransfersRead(access)
  const input = transfersInputSchema.parse(raw)
  await requireListableHotel(db, access, input.propertyId)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  const where = awaitingAt(access.organizationId, input.propertyId)
  const firstStay = sql<string>`(select s.id from ${stays} s where s.reservation_id = ${reservations.id} order by s.arrival, s.id limit 1)`
  const [rows, [total]] = await Promise.all([
    db
      .select({
        hold: transferHolds,
        number: reservations.number,
        arrival: reservations.arrival,
        departure: reservations.departure,
        firstName: guests.firstName,
        lastName: guests.lastName,
        stayId: firstStay,
      })
      .from(transferHolds)
      .innerJoin(reservations, eq(reservations.id, transferHolds.reservationId))
      .innerJoin(
        guests,
        and(
          eq(guests.organizationId, reservations.organizationId),
          eq(guests.id, reservations.guestId),
        ),
      )
      .where(where)
      .orderBy(
        sql`${transferHolds.saidPaidAt} is null`,
        asc(transferHolds.saidPaidAt),
        asc(transferHolds.holdUntil),
        asc(transferHolds.id),
      )
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db
      .select({ n: count() })
      .from(transferHolds)
      .innerJoin(reservations, eq(reservations.id, transferHolds.reservationId))
      .where(where),
  ])
  return {
    ...toPage(
      rows.map((row) => ({
        holdId: row.hold.id,
        reservationId: row.hold.reservationId,
        stayId: row.stayId,
        number: row.number,
        guestName: `${row.firstName} ${row.lastName}`.trim(),
        arrival: row.arrival,
        departure: row.departure,
        nights: nightsBetween(row.arrival, row.departure),
        kind: row.hold.kind,
        amount: row.hold.amount,
        account: `${row.hold.bankName} · ${row.hold.accountNumber}`,
        source: row.hold.source,
        holdUntil: row.hold.holdUntil.toISOString(),
        saidPaidAt: row.hold.saidPaidAt?.toISOString() ?? null,
      })),
      total?.n ?? 0,
      input,
    ),
    timeZone: hotel.timeZone,
    canConfirm: can(access, 'payment.take'),
  }
}

// The Front desk header's figure: how many wait, and how many say they've paid.
export async function transferCount(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<TransferCount> {
  requireTransfersRead(access)
  await requireListableHotel(db, access, input.propertyId)
  const [row] = await db
    .select({
      awaiting: count(),
      saidPaid: count(transferHolds.saidPaidAt),
    })
    .from(transferHolds)
    .innerJoin(reservations, eq(reservations.id, transferHolds.reservationId))
    .where(awaitingAt(access.organizationId, input.propertyId))
  return { awaiting: row?.awaiting ?? 0, saidPaid: row?.saidPaid ?? 0 }
}
