// The pre-go-live business date (decision 0036, owner decision 4): while a hotel has never completed
// a night audit (`live_since` null), its business date follows its calendar date, moving forward at
// 06:00 local time, so a first audit run at 01:00 still closes the day it belongs to. Only forward,
// never past the calendar date, never while a run for the date exists. Nothing else happens: no
// postings, no day close, no no-shows. After go-live only night audit moves the date (decision 0006).
import { addDays, calendarDateIn, instantAt } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { nightAuditRuns } from '../db/schema/night-audit.ts'
import { properties } from '../db/schema/tenancy.ts'

const MOVES_AT = '06:00'

// The date a not-yet-live hotel's business date should have at `now`: today from 06:00, else
// yesterday (never earlier than it already is).
export function followedDate(businessDate: string, timeZone: string, now: Date): string {
  const today = calendarDateIn(timeZone, now)
  const due = now >= instantAt(today, MOVES_AT, timeZone) ? today : addDays(today, -1)
  return due > businessDate ? due : businessDate
}

export async function followCalendar(
  db: Pick<Database, 'transaction' | 'select'>,
  now = new Date(),
) {
  const candidates = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(isNull(properties.liveSince), isNull(properties.archivedAt)))
  let moved = 0
  for (const { id } of candidates) {
    moved += await db.transaction(async (tx) => {
      const [hotel] = await tx
        .select()
        .from(properties)
        .where(
          and(eq(properties.id, id), isNull(properties.liveSince), isNull(properties.archivedAt)),
        )
        .for('update')
      if (!hotel) return 0
      const to = followedDate(hotel.businessDate, hotel.timeZone, now)
      if (to === hotel.businessDate) return 0
      // The first audit is closing this date: it moves the date itself.
      const [run] = await tx
        .select({ id: nightAuditRuns.id })
        .from(nightAuditRuns)
        .where(
          and(
            eq(nightAuditRuns.propertyId, hotel.id),
            eq(nightAuditRuns.businessDate, hotel.businessDate),
          ),
        )
      if (run) return 0
      await tx
        .update(properties)
        .set({ businessDate: to, updatedAt: now })
        .where(eq(properties.id, hotel.id))
      await recordSystemAudit(
        tx,
        hotel.organizationId,
        {
          action: 'property.business_date_followed',
          entityType: 'property',
          entityId: hotel.id,
          propertyId: hotel.id,
          businessDate: to,
          before: { businessDate: hotel.businessDate },
          after: { businessDate: to },
        },
        'Vento',
      )
      return 1
    })
  }
  return moved
}
