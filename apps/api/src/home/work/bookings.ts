// The revenue manager's and sales' bookings picture today: bookings made and cancelled on the
// business date, arrivals and in house tonight (the front desk's counts), rooms left per type tonight
// (Room & rate's count), and channel pushes failed or OTA bookings waiting (booking engine on).
// Counts only: ADR, RevPAR and pick-up stay on Analytics.
import { type HomeWork, RATES_READERS, RESERVATION_READERS } from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { roomTypes } from '../../db/schema/rooms.ts'
import { frontDeskCounts } from '../../front-desk/list.ts'
import { bookedFor, capacityOf, leftOn, roomsOn } from '../../reservations/locks.ts'
import type { Access } from '../../tenancy/access.ts'
import { canAny, type Db, isOn, type WorkHotel } from './gate.ts'

type BookingsWork = NonNullable<HomeWork['bookings']>

async function roomsLeft(db: Db, access: Access, hotel: WorkHotel) {
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const types = await db
    .select({ id: roomTypes.id, name: roomTypes.name })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.organizationId, access.organizationId),
        eq(roomTypes.propertyId, hotel.id),
        isNull(roomTypes.archivedAt),
      ),
    )
    .orderBy(asc(roomTypes.name))
  const ids = types.map((type) => type.id)
  const date = hotel.businessDate
  const [capacity, booked] = await Promise.all([
    capacityOf(db, scope, ids),
    bookedFor(db, scope, ids, date, date),
  ])
  return types.map((type) => {
    const cap = capacity.get(type.id)
    return {
      name: type.name,
      left: leftOn(cap, booked.get(`${type.id}:${date}`) ?? 0, date).left,
      sellable: roomsOn(cap, date),
    }
  })
}

async function channelsAt(db: Db, access: Access, hotel: WorkHotel) {
  if (!isOn(access, 'booking_engine') || !canAny(access, RATES_READERS)) return null
  const result = await db.execute<{ failed: number; waiting: number }>(
    sql`select
          (select count(*)::int from channel_pushes where organization_id = ${access.organizationId}::uuid
            and property_id = ${hotel.id}::uuid and status = 'failed' and covered_by_id is null) as failed,
          (select count(*)::int from channel_events where organization_id = ${access.organizationId}::uuid
            and property_id = ${hotel.id}::uuid and result = 'waiting') as waiting`,
  )
  return result.rows[0] ?? { failed: 0, waiting: 0 }
}

export async function bookingsWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
): Promise<BookingsWork | null> {
  if (!isOn(access, 'front_desk') || !canAny(access, RESERVATION_READERS)) return null
  const bd = hotel.businessDate
  const [counts, made, left, channels] = await Promise.all([
    frontDeskCounts(db, access, hotel.id),
    db.execute<{ made: number; cancelled: number }>(
      sql`select count(*) filter (where booked_on_business_date = ${bd}::date)::int as made,
            count(*) filter (where status = 'cancelled' and ended_on_business_date = ${bd}::date)::int
              as cancelled
          from reservations where organization_id = ${access.organizationId}::uuid
            and property_id = ${hotel.id}::uuid
            and (booked_on_business_date = ${bd}::date or ended_on_business_date = ${bd}::date)`,
    ),
    roomsLeft(db, access, hotel),
    channelsAt(db, access, hotel),
  ])
  const row = made.rows[0]
  return {
    madeToday: row?.made ?? 0,
    cancelledToday: row?.cancelled ?? 0,
    arrivalsToday: counts.toCome + counts.checkedInToday,
    inHouseTonight: counts.inHouse,
    roomsLeft: left,
    pushesFailed: channels?.failed ?? null,
    otaWaiting: channels?.waiting ?? null,
  }
}
