// The open room discrepancies of a hotel (spec flow 5, Leakage), resolving one with a reason (rule 7:
// a GM or owner, never the person who did the check), and the night audit check they hold (rule 9).
import {
  type BoardInput,
  boardInputSchema,
  type Discrepancy,
  discrepancyWords,
  type OpenDiscrepancies,
  type ResolveDiscrepancyInput,
  resolveDiscrepancyInputSchema,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { roomDiscrepancies } from '../db/schema/room-checks.ts'
import { loadBookingHotel, type Reader } from '../reservations/context.ts'
import {
  type Access,
  can,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'
import {
  alreadyResolved,
  discrepancyNotFound,
  ownCheck,
  RESOLVE_ONLY,
  requireDiscrepancyRead,
  type Scope,
} from './context.ts'

// A hotel's open discrepancies, oldest first (also night audit's check).
export async function openAt(db: Reader, scope: Scope) {
  return db
    .select({
      d: roomDiscrepancies,
      reservationId: reservations.id,
      reservationNumber: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
    })
    .from(roomDiscrepancies)
    .leftJoin(stays, eq(stays.id, roomDiscrepancies.stayId))
    .leftJoin(reservations, eq(reservations.id, stays.reservationId))
    .leftJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(roomDiscrepancies.organizationId, scope.organizationId),
        eq(roomDiscrepancies.propertyId, scope.propertyId),
        eq(roomDiscrepancies.status, 'open'),
      ),
    )
    .orderBy(asc(roomDiscrepancies.checkedAt), asc(roomDiscrepancies.roomNumber))
}

type OpenRow = Awaited<ReturnType<typeof openAt>>[number]

export const wordsOf = (d: OpenRow['d']) =>
  discrepancyWords({
    kind: d.kind,
    roomNumber: d.roomNumber,
    slot: d.slot,
    checkedByName: d.checkedByName,
  })

function view(access: Access, row: OpenRow): Discrepancy {
  const { d } = row
  return {
    id: d.id,
    kind: d.kind,
    roomNumber: d.roomNumber,
    roomTypeName: d.roomTypeName,
    time: d.slot,
    checkedAt: d.checkedAt.toISOString(),
    checkedByName: d.checkedByName,
    words: wordsOf(d),
    stay:
      row.reservationId && row.reservationNumber
        ? {
            reservationId: row.reservationId,
            reservationNumber: row.reservationNumber,
            guestName: `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim(),
          }
        : null,
    businessDate: d.businessDate,
    canResolve: can(access, 'room_discrepancy.resolve') && d.checkedByMemberId !== access.memberId,
  }
}

export async function listOpenDiscrepancies(
  db: Reader,
  access: Access,
  input: BoardInput,
): Promise<OpenDiscrepancies> {
  requireDiscrepancyRead(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const rows = await openAt(db, { organizationId: access.organizationId, propertyId: hotel.id })
  return { items: rows.map((row) => view(access, row)) }
}

export async function resolveDiscrepancy(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: ResolveDiscrepancyInput,
): Promise<{ id: string; resolvedByName: string }> {
  requireFeature(access, 'front_desk')
  requirePermission(access, 'room_discrepancy.resolve', RESOLVE_ONLY)
  const ask = resolveDiscrepancyInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(roomDiscrepancies)
      .where(
        and(
          eq(roomDiscrepancies.id, ask.id),
          eq(roomDiscrepancies.organizationId, access.organizationId),
          scopeToProperties(access, roomDiscrepancies.propertyId),
        ),
      )
      .for('update')
    if (!row) throw discrepancyNotFound()
    if (row.status === 'resolved') throw alreadyResolved(row.resolvedByName)
    if (row.checkedByMemberId === access.memberId) throw ownCheck()
    const hotel = await loadBookingHotel(tx, access, row.propertyId)
    const now = new Date()
    await tx
      .update(roomDiscrepancies)
      .set({
        status: 'resolved',
        resolvedAt: now,
        resolvedByMemberId: access.memberId,
        resolvedByName: access.userName,
        resolution: ask.reason,
        updatedAt: now,
      })
      .where(eq(roomDiscrepancies.id, row.id))
    await recordAudit(tx, access, {
      action: 'room_discrepancy.resolved',
      entityType: 'room_discrepancy',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      reason: ask.reason,
      before: { status: 'open' },
      after: {
        status: 'resolved',
        kind: row.kind,
        number: row.roomNumber,
        words: wordsOf(row),
        foundOn: row.businessDate,
      },
    })
    return { id: row.id, resolvedByName: access.userName }
  })
}
