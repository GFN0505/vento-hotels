// A Paystack request that ended without paying (expired, stopped, failed) after a check-in or a
// walk-in counted it (spec "Leakage exceptions", replacing brick 10's walk-in not paid): if the
// stay is still not covered, `stay.not_covered` (cause paystack_lapsed) for the owner's report
// ("Not covered · Room 302 · Emeka Okoro · Paystack transfer of ₦295,800.00 not received").
import { type CoverSnapshot, dec, formatMoney } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordSystemAudit } from '../../audit/record.ts'
import { guests, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { groupHotelsById } from '../../finance/context.ts'
import type { Tx } from '../../folios/context.ts'
import { coverSnapshot, stayCover } from './cover.ts'
import { notCoveredEvent } from './pay-later.ts'

export async function paystackLapsed(
  tx: Tx,
  request: {
    organizationId: string
    stayId: string
    kind: string
    applied: string
    memberName: string
    status: string
  },
  now = new Date(),
) {
  const [row] = await tx
    .select({
      stay: stays,
      number: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
      liveSince: properties.liveSince,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(properties, eq(properties.id, stays.propertyId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(eq(stays.id, request.stayId))
  const before = row?.stay.cover as CoverSnapshot | null | undefined
  if (row?.stay.status !== 'checked_in' || !before) return
  if (!dec(before.paystackWaiting).greaterThan(0)) return
  const hotel = (await groupHotelsById(tx, request.organizationId, [row.stay.propertyId])).get(
    row.stay.propertyId,
  )
  if (!hotel) return
  const cover = await stayCover(tx, { organizationId: request.organizationId }, hotel, row.stay, {
    now,
  })
  if (cover.figures.covered) return
  await tx
    .update(stays)
    .set({ cover: coverSnapshot(cover, before.payLater) })
    .where(eq(stays.id, row.stay.id))
  await recordSystemAudit(
    tx,
    request.organizationId,
    notCoveredEvent(
      'paystack_lapsed',
      cover.figures.notCovered,
      {
        entityId: row.stay.reservationId,
        propertyId: row.stay.propertyId,
        businessDate: hotel.businessDate,
        live: row.liveSince !== null,
      },
      {
        stayId: row.stay.id,
        reservationNumber: row.number,
        guestName: `${row.firstName} ${row.lastName}`,
        room: row.roomNumber,
        byName: request.memberName,
        requestKind: request.kind,
        requestStatus: request.status,
        detail: `Paystack ${request.kind === 'card' ? 'card payment' : 'transfer'} of ${formatMoney({ amount: request.applied, currency: 'NGN' })} not received`,
      },
    ),
    'Paystack',
  )
}
