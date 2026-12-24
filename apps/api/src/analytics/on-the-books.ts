// analytics.onTheBooks (spec: "On the books"): from tonight (each hotel's business date), the next 30
// and 90 nights of confirmed and in-house stays (tentative left out, ⚑ 3), live; against the same
// nights a year earlier as the books stood then, read from the day close one year and one day before
// tonight (⚑ 2), once every hotel in view has one. Hotels not live yet are left out.
import {
  type AnalyticsOnTheBooks,
  type AnalyticsOnTheBooksInput,
  addDays,
  analyticsOnTheBooksInputSchema,
  calendarDateIn,
  type DayCloseFigures,
  dec,
  isWeekend,
  lastYearOf,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, min, sql } from 'drizzle-orm'
import { dayCloses } from '../db/schema/night-audit.ts'
import type { Reader } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type BookedNight, booksFrom } from './books.ts'
import { hotelsInView, requireAnalytics } from './view.ts'

const NIGHTS = 90

const daysBetween = (from: string, to: string) =>
  Math.max(
    0,
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000),
  )

type Window = { nights: number; available: number; roomRevenue: string }

function figuresOf(booked: number, available: number, revenue: ReturnType<typeof dec>) {
  return {
    booked,
    available,
    occupancy: available ? dec(String(booked)).div(available).times(100).toFixed(1) : null,
    roomRevenue: toAmount(revenue),
    adr: booked ? toAmount(revenue.div(booked)) : null,
  }
}

function sumWindows(list: readonly Window[]) {
  return figuresOf(
    list.reduce((n, w) => n + w.nights, 0),
    list.reduce((n, w) => n + w.available, 0),
    list.reduce((sum, w) => sum.plus(w.roomRevenue), dec('0')),
  )
}

// The close one year and one day before tonight, per hotel: its books for the same nights last year.
async function lastYearBooks(
  db: Reader,
  organizationId: string,
  hotels: readonly { id: string; businessDate: string }[],
) {
  const wanted = hotels.map((h) => ({ id: h.id, date: lastYearOf(addDays(h.businessDate, -1)) }))
  if (wanted.some((w) => w.date === null)) return null
  const rows = await db
    .select({ propertyId: dayCloses.propertyId, figures: dayCloses.figures })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        sql`(${dayCloses.propertyId}, ${dayCloses.businessDate}) in (${sql.join(
          wanted.map((w) => sql`(${w.id}::uuid, ${w.date}::date)`),
          sql`, `,
        )})`,
      ),
    )
  const books = rows.map((r) => (r.figures as DayCloseFigures) ?? null)
  const kept = books.flatMap((f) => (f?.schemaVersion === 2 && f.onTheBooks ? [f.onTheBooks] : []))
  return kept.length === hotels.length ? kept : null
}

// The first night whose books were kept, for every hotel in view: the latest of each hotel's first.
async function keptFromOf(db: Reader, organizationId: string, hotelIds: readonly string[]) {
  const rows = await db
    .select({ propertyId: dayCloses.propertyId, first: min(dayCloses.businessDate) })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        inArray(dayCloses.propertyId, [...hotelIds]),
        sql`jsonb_typeof(${dayCloses.figures}->'onTheBooks') = 'object'`,
      ),
    )
    .groupBy(dayCloses.propertyId)
  if (rows.length < hotelIds.length) return null
  const latest = rows
    .map((r) => r.first ?? '')
    .sort()
    .at(-1)
  return latest ? addDays(latest, 1) : null
}

export async function analyticsOnTheBooks(
  db: Reader,
  access: Access,
  raw: AnalyticsOnTheBooksInput,
): Promise<AnalyticsOnTheBooks> {
  const books = await onTheBooksFor(db, access, raw, [30, 90])
  return {
    ...books,
    windows: books.windows.map((w) => ({ ...w, nights: w.nights === 30 ? 30 : 90 })),
  }
}

// Nights ahead Ask Vento reads (its forward look, brick 1g): any of 7, 30, 60 and 90 from the same
// books. Last year's books were kept at each close for 30 and 90 nights only, so 7 and 60 have none.
export type BooksWindowNights = 7 | 30 | 60 | 90

export async function onTheBooksFor(
  db: Reader,
  access: Access,
  raw: AnalyticsOnTheBooksInput,
  windowNights: readonly BooksWindowNights[],
) {
  requireAnalytics(access)
  const input = analyticsOnTheBooksInputSchema.parse(raw)
  const { live } = await hotelsInView(db, access, input.propertyId)
  const from =
    live
      .map((h) => h.businessDate)
      .sort()
      .at(-1) ?? ''
  // Each hotel from its own tonight, read far enough to also cover the group's 90 nights from `from`
  // (a hotel behind starts earlier): its windows start at its own tonight, the nightly bars add the
  // hotels up by date.
  const each: BookedNight[][] = await Promise.all(
    live.map((hotel) =>
      booksFrom(
        db,
        access,
        hotel,
        hotel.businessDate,
        NIGHTS + daysBetween(hotel.businessDate, from),
      ),
    ),
  )
  const byDate = new Map<string, { booked: number; available: number }>()
  for (const list of each) {
    for (const night of list) {
      const slot = byDate.get(night.date) ?? { booked: 0, available: 0 }
      slot.booked += night.booked
      slot.available += night.available
      byDate.set(night.date, slot)
    }
  }
  const nightly = Array.from({ length: live.length ? NIGHTS : 0 }, (_, i) => {
    const date = addDays(from, i)
    const { booked, available } = byDate.get(date) ?? { booked: 0, available: 0 }
    return {
      date,
      booked,
      available,
      occupancy: available ? dec(String(booked)).div(available).times(100).toFixed(1) : null,
      weekend: isWeekend(date),
    }
  })
  const ids = live.map((h) => h.id)
  const [lastYear, keptFrom] = live.length
    ? await Promise.all([
        lastYearBooks(db, access.organizationId, live),
        keptFromOf(db, access.organizationId, ids),
      ])
    : [null, null]
  const windows = windowNights.map((nights) => {
    const now = each.flatMap((list) => list.slice(0, nights))
    return {
      nights,
      ...figuresOf(
        now.reduce((n, b) => n + b.booked, 0),
        now.reduce((n, b) => n + b.available, 0),
        now.reduce((sum, b) => sum.plus(b.roomRevenue), dec('0')),
      ),
      lastYear:
        lastYear && (nights === 30 || nights === 90)
          ? sumWindows(lastYear.map((b) => (nights === 30 ? b.next30 : b.next90)))
          : null,
    }
  })
  return {
    propertyId: input.propertyId,
    from,
    windows,
    keptFrom,
    nightly,
    hasHotels: live.length > 0,
  }
}
