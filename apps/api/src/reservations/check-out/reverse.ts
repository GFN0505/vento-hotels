// checkOut.reverse (spec: "Reverse check-out"): a GM or the owner puts a guest checked out by
// mistake back in house, the same business date, with a reason, never their own check-out. The
// folios reopen; room-night postings stay (they're true); the room's status is left as it is (the
// GM sets it). An exception at a live hotel.
import type { FolioStay } from '@vento/shared'
import { and, eq, gte, ne } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import { folios } from '../../db/schema/folios.ts'
import { guests, reservationChanges, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import {
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  requireMoney,
} from '../../folios/context.ts'
import {
  REVERSE_ONLY,
  reverseNotSameDay,
  roomOccupied,
  selfReverse,
  stayNotOpen,
} from '../../folios/errors.ts'
import { stayView } from '../../folios/read.ts'
import type { Access } from '../../tenancy/access.ts'

export async function reverseCheckOut(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; stayId: string; reason: string },
): Promise<FolioStay> {
  requireMoney(access, 'stay.check_out_reverse', REVERSE_ONLY)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'check_out_reverse', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, input.stayId)
      const { stay, hotel } = money
      const guest = guestNameOf(money.loaded)
      if (stay.status !== 'checked_out' || !stay.checkedOutAt)
        throw stayNotOpen(`${guest} isn't checked out.`)
      if (stay.checkedOutBusinessDate !== hotel.businessDate) throw reverseNotSameDay()
      if (stay.checkedOutByMemberId === access.memberId) throw selfReverse(guest)
      await lockFolios(tx, stay.id)
      // Step 3: the room. Someone else may have checked in to it since: refuse rather than put two
      // stays in one room.
      if (stay.roomId) {
        const [room] = await tx
          .select({ number: rooms.number })
          .from(rooms)
          .where(eq(rooms.id, stay.roomId))
          .for('update')
        const [other] = await tx
          .select({ firstName: guests.firstName, lastName: guests.lastName })
          .from(stays)
          .innerJoin(guests, eq(guests.id, stays.guestId))
          .where(
            and(
              eq(stays.roomId, stay.roomId),
              eq(stays.status, 'checked_in'),
              ne(stays.id, stay.id),
              // In the room today (a guest whose stay ended earlier is overdue, not in it now).
              gte(stays.departure, hotel.businessDate),
            ),
          )
          .limit(1)
        if (other) {
          throw roomOccupied(room?.number ?? '', `${other.firstName} ${other.lastName}`, guest)
        }
      }
      const now = new Date()
      const version = stay.version + 1
      await tx
        .update(stays)
        .set({
          status: 'checked_in',
          checkedOutAt: null,
          checkedOutByMemberId: null,
          checkedOutByName: null,
          checkedOutDeviceId: null,
          checkedOutBusinessDate: null,
          version,
          updatedAt: now,
        })
        .where(eq(stays.id, stay.id))
      await tx
        .update(reservations)
        .set({ status: 'checked_in', updatedAt: now })
        .where(eq(reservations.id, money.loaded.reservation.id))
      await tx
        .update(folios)
        .set({ status: 'open', settledAt: null, settledBusinessDate: null, updatedAt: now })
        .where(and(eq(folios.stayId, stay.id), eq(folios.status, 'settled')))
      await tx.insert(reservationChanges).values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        reservationId: money.loaded.reservation.id,
        stayId: stay.id,
        kind: 'check_out_reverse',
        idempotencyKey: input.idempotencyKey,
        requestHash: hashOf(input),
        before: { status: 'checked_out', version: stay.version },
        after: { status: 'checked_in', version, reason: input.reason },
        businessDate: hotel.businessDate,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
      })
      await recordAudit(tx, access, {
        action: 'stay.check_out_reversed',
        entityType: 'reservation',
        entityId: money.loaded.reservation.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        reason: input.reason,
        before: {
          status: 'checked_out',
          checkedOutAt: stay.checkedOutAt.toISOString(),
          checkedOutBy: stay.checkedOutByName,
        },
        after: {
          stayId: stay.id,
          reservationNumber: money.loaded.reservation.number,
          guestName: guest,
          roomId: stay.roomId,
          checkedOutBy: stay.checkedOutByName,
          checkedOutAt: stay.checkedOutAt.toISOString(),
          exception: 'check_out_reversed',
          liveProperty: hotel.liveSince !== null,
        },
      })
      return { propertyId: hotel.id, result: { stayId: stay.id } }
    },
  )
  const {
    terms: _t,
    propertyId: _p,
    guestId: _g,
    roomId: _r,
    source: _s,
    payLaterReason: _l,
    ...out
  } = await stayView(db, input.stayId)
  return out
}
