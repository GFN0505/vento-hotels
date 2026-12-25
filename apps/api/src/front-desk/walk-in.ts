// The 60-second walk-in (spec: "Walk-in (#6)"): walkIn.options lists, per room type, the rooms free
// for every night from the business date, ready first; prices, plans, taxes and the discount come
// from brick 4's availability and quote. walkIn.checkIn books (source walk_in, the room picked) and
// checks in in one transaction: brick 4's booking takes locks 1 → 2 → 3 (the room) → 4 → 5 → 6 → 7,
// then the check-in writes its registrations (7b) and the stay. Online only: it needs live
// availability. Idempotent: the booking's key is the check-in's key. Brick 13b: the Payment card's
// lines and any Paystack request are made first, then the stay must be covered (a typed transfer
// doesn't count) or go ahead on Pay later approved by a GM or finance; otherwise nothing is saved.
import { ORPCError } from '@orpc/server'
import {
  type CheckedIn,
  createReservationSchema,
  nightsOf,
  type RoomOption,
  type WalkInInput,
  type WalkInOptions,
  walkInInputSchema,
  walkInOptionsInputSchema,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database } from '../db/client.ts'
import { isExclusionViolation, isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { reservationChanges } from '../db/schema/reservations.ts'
import { noPermission, TAKE_ONLY } from '../folios/errors.ts'
import { matchAfterPayments } from '../matching/run.ts'
import { takeInTx } from '../payments/take.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { askProvider, requestInTx } from '../paystack/requests.ts'
import { basePlanOf } from '../rates/plan-reads.ts'
import { roomTaken, stayNotFound } from '../reservations/assign/errors.ts'
import { busyRooms } from '../reservations/assign/room-check.ts'
import { bookInTx } from '../reservations/book.ts'
import { loadForChange } from '../reservations/change/load.ts'
import {
  type CheckInDeps,
  checkInHash,
  checkInStay,
  requireCheckIn,
} from '../reservations/check-in/check-in.ts'
import { checkInAlreadySaved } from '../reservations/check-in/errors.ts'
import {
  holdBookingHotel,
  loadBookingHotel,
  requireReservationManage,
} from '../reservations/context.ts'
import { stayCover } from '../reservations/cover/cover.ts'
import { requireCoverOrPayLater, walkInTarget } from '../reservations/cover/pay-later.ts'
import { hotelRooms } from '../tape-chart/hotel-rooms.ts'
import { type Access, can } from '../tenancy/access.ts'
import { deskRoomContext, rankedDeskRooms } from './room-options.ts'

const notAWalkIn = (message: string) =>
  new ORPCError('BAD_REQUEST', { message, data: { code: 'NOT_A_WALK_IN' } })

export async function walkInOptions(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  input: z.input<typeof walkInOptionsInputSchema>,
): Promise<WalkInOptions> {
  requireCheckIn(access)
  requireReservationManage(access)
  const ask = walkInOptionsInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const arrival = hotel.businessDate
  if (ask.departure <= arrival) throw notAWalkIn('Departure must be after tonight.')
  if (nightsOf(arrival, ask.departure).length > 30)
    throw notAWalkIn('A walk-in is up to 30 nights.')
  const [all, busy, base, desk] = await Promise.all([
    hotelRooms(db, scope),
    busyRooms(db, hotel.id, arrival, ask.departure, '00000000-0000-7000-8000-000000000000'),
    basePlanOf(db, access.organizationId, hotel.id),
    deskRoomContext(db, scope, arrival),
  ])
  // Ranked and shown as check-in shows them (P3-8): faults last and named (P2-10), then
  // Inspected, Clean, Dirty; a room whose guest leaves today shows dirty.
  const typeOf = new Map(all.map((room) => [room.id, room.roomTypeId]))
  const byType = new Map<string, RoomOption[]>()
  for (const room of rankedDeskRooms(
    all.filter((r) => !busy.has(r.id)),
    desk,
  )) {
    const roomTypeId = typeOf.get(room.id) ?? ''
    byType.set(roomTypeId, [...(byType.get(roomTypeId) ?? []), room])
  }
  return {
    arrival,
    departure: ask.departure,
    types: [...new Set(all.map((room) => room.roomTypeId))].map((roomTypeId) => {
      const rooms = byType.get(roomTypeId) ?? []
      return { roomTypeId, rooms, ready: rooms.filter((room) => room.status !== 'dirty').length }
    }),
    basePlanId: base?.id ?? null,
  }
}

export async function walkInCheckIn(
  deps: CheckInDeps & Partial<Pick<PaystackDeps, 'email' | 'webOrigin' | 'payments'>>,
  access: Access,
  input: WalkInInput,
): Promise<CheckedIn> {
  requireCheckIn(access)
  requireReservationManage(access)
  const parsed = walkInInputSchema.parse(input)
  const booking = createReservationSchema.parse(parsed.booking)
  const stay = booking.stays[0]
  if (booking.stays.length !== 1 || !stay?.roomId) {
    throw notAWalkIn('A walk-in is one room, picked at the desk.')
  }
  const key = booking.idempotencyKey
  const hash = checkInHash({ ...parsed, idempotencyKey: key })
  const run = async () =>
    deps.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`check-in:${access.organizationId}:${key}`}, 0))`,
      )
      const [done] = await tx
        .select({ hash: reservationChanges.requestHash, after: reservationChanges.after })
        .from(reservationChanges)
        .where(
          and(
            eq(reservationChanges.organizationId, access.organizationId),
            eq(reservationChanges.idempotencyKey, key),
          ),
        )
      if (done) {
        if (done.hash !== hash) throw checkInAlreadySaved()
        const {
          printCard: _print,
          propertyId: _hotel,
          ...stored
        } = done.after as CheckedIn & {
          printCard: boolean
          propertyId: string
        }
        return { ...stored, cardUrl: null }
      }
      // Brick 4's booking, recorded as a walk-in, with the room picked (steps 1–7); the hotel is
      // held from step 2, so its business date can't move before the check-in below.
      const made = await bookInTx(tx, access, { ...booking, source: 'walk_in' }, { payLater: null })
      const hotel = await holdBookingHotel(tx, access, booking.propertyId)
      if (stay.arrival !== hotel.businessDate) {
        throw notAWalkIn('A walk-in arrives tonight. Use New reservation for a later arrival.')
      }
      const loaded = await loadForChange(tx, access, made.id, true)
      const stayRow = loaded.stays[0]
      if (!stayRow) throw stayNotFound()
      const money = { hotel, loaded, stay: { ...stayRow, status: 'checked_in' as const } }
      // Brick 10's Payment card, in the same transaction: the shift (2c), then Folio A (2d).
      if (parsed.payment) {
        if (!can(access, 'payment.take')) throw noPermission(TAKE_ONLY)
        await takeInTx(tx, access, money, 'A', parsed.payment.lines, {
          occurredAt: new Date(),
          deviceBusinessDate: hotel.businessDate,
          walkIn: true,
        })
      } else if (parsed.paystack) {
        // Brick 11b: a Paystack account or card link for Folio A, in the same transaction.
        if (!can(access, 'payment.take')) throw noPermission(TAKE_ONLY)
        await requestInTx(tx, access, money, 'A', {
          id: parsed.paystack.requestId,
          kind: parsed.paystack.kind,
          applied: parsed.paystack.applied,
          idempotencyKey: key,
          walkIn: true,
        })
      }
      // Brick 13b: covered by what was just taken (a typed transfer doesn't count), or Pay later.
      const now = new Date()
      const cover = await stayCover(tx, access, hotel, stayRow, { lock: true, now })
      const payLater = await requireCoverOrPayLater(
        tx,
        access,
        cover,
        { when: 'walk_in', hotel, target: walkInTarget(booking), version: null, now },
        parsed.payLater,
      )
      const checkedIn = await checkInStay(
        tx,
        deps,
        access,
        { hotel, loaded, stay: stayRow, hash, cover: { cover, payLater, fallback: null } },
        {
          idempotencyKey: key,
          roomId: stay.roomId as string,
          registrations: parsed.registrations,
          idDocument: parsed.idDocument,
          printCard: parsed.printCard,
          occurredAt: now.toISOString(),
          durationSeconds: parsed.durationSeconds,
          source: 'arrivals',
          guest: undefined,
          walkIn: true,
          finishLater: parsed.finishLater,
        },
      )
      return checkedIn
    })
  try {
    const checkedIn = await run()
    // The guest is in; Paystack is asked after the commit. If it doesn't answer, the request is
    // marked failed and the sheet falls back to the reference form (flow D).
    if (parsed.paystack && deps.payments && deps.email) {
      await askProvider(
        {
          db: deps.db,
          email: deps.email,
          webOrigin: deps.webOrigin ?? '',
          payments: deps.payments,
        },
        parsed.paystack.requestId,
      ).catch(() => undefined)
    }
    // Brick 11: a walk-in's transfer or card payment is matched if its line is already in.
    if (parsed.payment) {
      await matchAfterPayments(
        deps.db,
        access,
        parsed.payment.lines.map((line) => line.id),
      )
    }
    return checkedIn
  } catch (error) {
    if (
      isUniqueViolation(error) &&
      violatedConstraint(error) === 'reservation_changes_organization_id_idempotency_key_unique'
    ) {
      return run()
    }
    if (isExclusionViolation(error)) throw roomTaken({ id: stay.roomId, number: '' }, stay.arrival)
    throw error
  }
}
