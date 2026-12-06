// `ownerReport.get`: one hotel's report for one business date (spec: "User flow"). The hotel must be
// within the reader's access (archived hotels stay readable); the date defaults to the last closed
// one. An open or never-closed date answers with its state and no figures, never an estimate.
import type { DayCloseFigures, OwnerReport, OwnerReportInput } from '@vento/shared'
import { and, desc, eq, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { followUpSummaries } from '../exceptions/summaries.ts'
import { type BookingHotel, readBookingHotel } from '../reservations/context.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'
import { exceptionsOf } from './exceptions.ts'
import { figuresOf } from './figures.ts'

type Reader = Pick<Database, 'select' | 'execute'>

export const OWNER_REPORT_ONLY = "Only the owner, GMs and finance see the owner's report."

export function requireOwnerReport(access: Access) {
  requireFeature(access, 'front_desk')
  requirePermission(access, 'leakage.view', OWNER_REPORT_ONLY)
}

async function closeOn(db: Reader, organizationId: string, hotelId: string, date: string) {
  const [close] = await db
    .select({
      closedAt: dayCloses.closedAt,
      closedByName: dayCloses.closedByName,
      figures: dayCloses.figures,
    })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.propertyId, hotelId),
        eq(dayCloses.businessDate, date),
      ),
    )
  return close
}

async function lastClosed(db: Reader, organizationId: string, hotel: BookingHotel) {
  const [close] = await db
    .select({ businessDate: dayCloses.businessDate })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.propertyId, hotel.id),
        lte(dayCloses.businessDate, hotel.businessDate),
      ),
    )
    .orderBy(desc(dayCloses.businessDate))
    .limit(1)
  return close?.businessDate ?? null
}

// Builds the report with the given access (a reader's, or a recipient's in the send job).
export async function buildOwnerReport(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  requested: string | undefined,
): Promise<OwnerReport> {
  const last = await lastClosed(db, access.organizationId, hotel)
  const date = requested ?? last
  const head = {
    hotel: {
      id: hotel.id,
      name: hotel.name,
      entityName: hotel.entityName,
      businessDate: hotel.businessDate,
      timeZone: hotel.timeZone,
    },
    date,
    lastClosed: last,
  }
  const empty = { close: null, figures: null, groups: [], exceptions: 0, followUps: [] }
  if (!date) return { ...head, state: 'never', ...empty }
  const close = await closeOn(db, access.organizationId, hotel.id, date)
  if (!close) {
    return { ...head, state: date >= hotel.businessDate ? 'open' : 'none', ...empty }
  }
  const groups = await exceptionsOf(db, access, { ...hotel, live: hotel.liveSince !== null }, date)
  return {
    ...head,
    state: 'closed',
    close: { closedAt: close.closedAt.toISOString(), closedByName: close.closedByName },
    figures: figuresOf(close.figures as DayCloseFigures),
    groups,
    exceptions: groups.reduce((sum, g) => sum + g.items.length, 0),
    // Stage 2 brick 9: "Asked Tunde · 07:01", "Reviewed by Adaeze · 07:20".
    followUps: await followUpSummaries(
      db,
      access.organizationId,
      hotel.id,
      groups.flatMap((g) => g.items.map((i) => i.id)),
    ),
  }
}

export async function readOwnerReport(
  db: Reader,
  access: Access,
  input: OwnerReportInput,
): Promise<OwnerReport> {
  requireOwnerReport(access)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  return buildOwnerReport(db, access, hotel, input.date)
}
