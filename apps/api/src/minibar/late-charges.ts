// Late charges (spec: docs/specs/stage-2-minibar.md, rule 5, plan ⚑ 14): minibar posted after the
// guest's folio closed. Front desk › Departures lists the hotel's open ones; the desk resolves each
// as collected at the desk (its own charge or payment, outside this brick) or written off, with a
// note. Nothing is posted to a closed folio. Both need folio.post.
import {
  boardInputSchema,
  type LateCharges,
  type ResolveLateChargeInput,
  resolveLateChargeInputSchema,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { lateCharges } from '../db/schema/minibar.ts'
import { holdBookingHotel, loadBookingHotel, type Reader } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { lateChargeNotFound, lateChargeResolved, ownLateCharge, requireLate } from './context.ts'

const MAX_SHOWN = 100

export async function listLateCharges(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<LateCharges> {
  requireLate(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const rows = await db
    .select()
    .from(lateCharges)
    .where(
      and(
        eq(lateCharges.organizationId, access.organizationId),
        eq(lateCharges.propertyId, hotel.id),
        eq(lateCharges.status, 'open'),
      ),
    )
    .orderBy(asc(lateCharges.occurredAt), asc(lateCharges.id))
    .limit(MAX_SHOWN)
  return {
    canResolve: true,
    items: rows.map((row) => ({
      id: row.id,
      roomNumber: row.roomNumber,
      guestName: row.guestName,
      reservationNumber: row.reservationNumber,
      total: row.total,
      lines: row.lines.map((line) => ({ name: line.name, qty: line.qty, amount: line.amount })),
      byName: row.byName,
      at: row.occurredAt.toISOString(),
      own: row.byMemberId === access.memberId,
    })),
  }
}

export async function resolveLateCharge(
  db: Pick<Database, 'transaction'>,
  access: Access,
  input: ResolveLateChargeInput,
): Promise<{ id: string }> {
  requireLate(access)
  const ask = resolveLateChargeInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ propertyId: lateCharges.propertyId })
      .from(lateCharges)
      .where(
        and(
          eq(lateCharges.id, ask.id),
          eq(lateCharges.organizationId, access.organizationId),
          scopeToProperties(access, lateCharges.propertyId),
        ),
      )
    if (!found) throw lateChargeNotFound()
    const hotel = await holdBookingHotel(tx, access, found.propertyId)
    const [row] = await tx
      .select()
      .from(lateCharges)
      .where(and(eq(lateCharges.id, ask.id), eq(lateCharges.organizationId, access.organizationId)))
      .for('update')
    if (!row) throw lateChargeNotFound()
    if (row.status !== 'open') throw lateChargeResolved(row.resolvedByName ?? 'Someone')
    // Whoever counted it doesn't also decide it was collected or written off.
    if (row.byMemberId === access.memberId) throw ownLateCharge()
    const reference = ask.outcome === 'collected' ? (ask.reference ?? null) : null
    const writtenOff = ask.outcome === 'written_off'
    const now = new Date()
    await tx
      .update(lateCharges)
      .set({
        status: ask.outcome,
        resolvedAt: now,
        resolvedByMemberId: access.memberId,
        resolvedByName: access.userName,
        resolutionNote: ask.note,
        resolutionReference: reference,
        updatedAt: now,
      })
      .where(eq(lateCharges.id, row.id))
    await recordAudit(tx, access, {
      action: 'late_charge.resolved',
      entityType: 'late_charge',
      entityId: row.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: ask.note,
      before: { status: 'open' },
      after: {
        status: ask.outcome,
        roomNumber: row.roomNumber,
        reservationNumber: row.reservationNumber,
        guestName: row.guestName,
        total: row.total,
        chargeCode: 'minibar',
        postedBy: row.byName,
        reference,
        lines: row.lines,
        // Written off: revenue not collected, on the owner's report and Leakage.
        ...(writtenOff
          ? { exception: 'late_charge_written_off', liveProperty: hotel.liveSince !== null }
          : {}),
      },
    })
    return { id: row.id }
  })
}
