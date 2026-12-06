// room_check_late (Stage 2 brick 6 with brick 8): a floor's check not sent 30 minutes after its time
// has no event of its own, so a sweep every 5 minutes (jobs/queue.ts) tells the supervisors and GMs
// of that hotel, once per floor and check time. Only hotels with rooms assigned this shift can be
// late (lateChecks reads the floors from the assignments), so a hotel without housekeeping is never
// read twice.
import { currentSlot } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { properties } from '../db/schema/tenancy.ts'
import { notify } from '../notifications/notify.ts'
import { reportError } from '../observability/errors.ts'
import { lateChecks } from './due.ts'

export async function alertLateChecks(
  db: Pick<Database, 'select' | 'insert' | 'selectDistinct'>,
  now = new Date(),
): Promise<number> {
  const hotels = await db
    .selectDistinct({
      organizationId: properties.organizationId,
      id: properties.id,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      times: properties.roomCheckTimes,
    })
    .from(properties)
    .innerJoin(
      assignments,
      and(
        eq(assignments.propertyId, properties.id),
        eq(assignments.businessDate, properties.businessDate),
      ),
    )
    .where(isNull(properties.archivedAt))
  let sent = 0
  for (const hotel of hotels) {
    const slot = currentSlot(hotel.times, now, hotel.timeZone)
    if (!slot?.late) continue
    const scope = { organizationId: hotel.organizationId, propertyId: hotel.id }
    try {
      for (const late of await lateChecks(db, scope, hotel, now)) {
        sent += await notify(db, {
          ...scope,
          // The calendar date, not the business date: the next day's 10:00 check before night
          // audit has run is another check.
          eventKey: `${slot.date}:${late.time}:${late.floor}`,
          subject: { kind: 'room_check_late', date: slot.date, time: late.time, floor: late.floor },
        })
      }
    } catch (error) {
      // One hotel's problem doesn't stop the others' alerts.
      reportError(error, 'room_checks.alertLate')
    }
  }
  return sent
}
