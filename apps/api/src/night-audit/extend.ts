// nightAudit.extend (brick 13b, decision 0037): the checks' Extend 1 night for a departure still in
// the room. Brick 6's modify, called from here only, so the audit-extend fallback (saved and reported
// as Not covered, never refused) can't be asked for through reservations.modify. Needs
// night_audit.run, a departure due on or before the business date, and the audit open (23:00).

import { ORPCError } from '@orpc/server'
import { type ChangedReservation, type ModifyInput, modifyInputSchema } from '@vento/shared'
import { loadForChange, reservationHotel } from '../reservations/change/load.ts'
import { modifyReservation } from '../reservations/change/modify.ts'
import type { ChangeDb } from '../reservations/change/transaction.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type AuditClock, openingOf, requireAuditRun } from './context.ts'
import { notOpen } from './errors.ts'

export async function extendAtAudit(
  db: ChangeDb,
  access: Access,
  raw: ModifyInput,
  clock: AuditClock = {},
): Promise<ChangedReservation> {
  requireAuditRun(access)
  const input = modifyInputSchema.parse(raw)
  const propertyId = await reservationHotel(db, access, input.reservationId)
  const hotel = await loadBookingHotel(db, access, propertyId)
  if (!openingOf(hotel, clock).open) throw notOpen(hotel.businessDate)
  const loaded = await loadForChange(db, access, input.reservationId)
  const stay = loaded.stays.find((s) => s.id === input.stayId)
  if (stay?.status !== 'checked_in' || stay.departure > hotel.businessDate) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Extend here is for a guest due out who is still in the room. Use Modify.',
      data: { code: 'NOT_A_DEPARTURE' },
    })
  }
  return modifyReservation(db, access, input, { auditExtend: true })
}
