// What the Night audit page reads (spec: "nightAudit.state", "Done state and later visits", "All
// hotels"): the hotel's business date and opening, the checks and their rows, the arrivals to decide,
// the posting preview, the run for the date (or the one just completed) and the last close; the
// group's state per hotel; earlier closes (server-paginated) and one close's figures and print.
import {
  type DayClose,
  type DayCloseFigures,
  type DayClosePrint,
  type DayCloseRow,
  type HotelAuditState,
  type NightAuditState,
  type Page,
  pageOffset,
  toPage,
} from '@vento/shared'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { devices, properties } from '../db/schema/tenancy.ts'
import { type Access, can, propertyScope, requireListableHotel } from '../tenancy/access.ts'
import { gatherChecks } from './checks.ts'
import {
  type AuditClock,
  type AuditDb,
  auditHotel,
  openingOf,
  type Reader,
  requireAuditRead,
} from './context.ts'
import { closeNotFound } from './errors.ts'
import { isStale } from './job.ts'
import { emptyPreview, previewOf } from './pending.ts'
import { runView } from './start.ts'

export async function lastCloseOf(db: Reader, propertyId: string) {
  const [close] = await db
    .select({
      id: dayCloses.id,
      businessDate: dayCloses.businessDate,
      closedAt: dayCloses.closedAt,
      closedByName: dayCloses.closedByName,
    })
    .from(dayCloses)
    .where(eq(dayCloses.propertyId, propertyId))
    .orderBy(desc(dayCloses.businessDate))
    .limit(1)
  return close ? { ...close, closedAt: close.closedAt.toISOString() } : null
}

// The run for the business date, else the latest one (the done state after the roll).
export async function currentRun(db: Reader, propertyId: string, businessDate: string) {
  const [forDate] = await db
    .select()
    .from(nightAuditRuns)
    .where(
      and(eq(nightAuditRuns.propertyId, propertyId), eq(nightAuditRuns.businessDate, businessDate)),
    )
  if (forDate) return forDate
  const [latest] = await db
    .select()
    .from(nightAuditRuns)
    .where(eq(nightAuditRuns.propertyId, propertyId))
    .orderBy(desc(nightAuditRuns.businessDate))
    .limit(1)
  return latest ?? null
}

export async function nightAuditState(
  db: Reader,
  access: Access,
  input: { propertyId: string },
  clock: AuditClock = {},
): Promise<NightAuditState> {
  requireAuditRead(access)
  const hotel = await auditHotel(db, access, input.propertyId)
  const opening = openingOf(hotel, clock)
  const [lastClose, run] = await Promise.all([
    lastCloseOf(db, hotel.id),
    currentRun(db, hotel.id, hotel.businessDate),
  ])
  const firstAudit = hotel.liveSince === null && lastClose === null
  // While a run posts (polled every 2 seconds) only its progress is read: the checks and preview
  // are the run's now.
  const posting =
    run?.businessDate === hotel.businessDate && run.status === 'posting' && !isStale(run, clock.now)
  const data = posting
    ? { checks: [], departures: [], shifts: [], arrivals: [] }
    : await gatherChecks(db, access, hotel, { firstAudit, now: clock.now })
  // The preview prices with the taxes in force; without them there's nothing to price yet.
  const preview = posting
    ? emptyPreview()
    : await previewOf(db, access, hotel).catch(() => ({ ...emptyPreview(), unpriced: true }))
  const write = !hotel.archived
  return {
    hotel: {
      id: hotel.id,
      name: hotel.name,
      timeZone: hotel.timeZone,
      businessDate: hotel.businessDate,
      calendarDate: opening.calendar,
      live: hotel.live,
    },
    firstAudit,
    opensAt: opening.opensAt.toISOString(),
    open: opening.open,
    daysBehind: opening.daysBehind,
    canRun: write && can(access, 'night_audit.run'),
    canMarkNoShows: write && can(access, 'reservation.manage'),
    canCloseOther: write && can(access, 'cashier_shift.close_other'),
    canCheckOut: write && can(access, 'stay.check_out'),
    checks: data.checks,
    departures: data.departures.map((d) => ({
      stayId: d.stayId,
      reservationId: d.reservationId,
      reservationNumber: d.reservationNumber,
      roomNumber: d.roomNumber,
      guestName: `${d.firstName} ${d.lastName}`,
      departure: d.departure,
      balance: d.balance,
    })),
    shifts: data.shifts.map((s) => ({
      shiftId: s.shiftId,
      number: s.number,
      drawerName: s.drawerName,
      memberName: s.memberName,
      openedAt: s.openedAt.toISOString(),
      status: s.status === 'counted' ? ('counted' as const) : ('open' as const),
      own: s.memberId === access.memberId,
      version: s.version,
    })),
    arrivals: data.arrivals,
    preview,
    run: run ? runView(run, clock.now) : null,
    lastClose,
  }
}

export async function groupState(
  db: Reader,
  access: Access,
): Promise<{ hotels: HotelAuditState[] }> {
  requireAuditRead(access)
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      timeZone: properties.timeZone,
      businessDate: properties.businessDate,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .where(propertyScope(access))
    .orderBy(properties.name)
  const live = hotels.filter((h) => !h.archivedAt)
  const out: HotelAuditState[] = []
  for (const hotel of live) {
    const [run, lastClose] = await Promise.all([
      currentRun(db, hotel.id, hotel.businessDate),
      lastCloseOf(db, hotel.id),
    ])
    out.push({
      propertyId: hotel.id,
      name: hotel.name,
      timeZone: hotel.timeZone,
      businessDate: hotel.businessDate,
      run: run && run.businessDate === hotel.businessDate ? runView(run) : null,
      lastClose,
    })
  }
  return { hotels: out }
}

export async function listCloses(
  db: Reader,
  access: Access,
  input: { propertyId: string; page: number; pageSize: number },
): Promise<Page<DayCloseRow>> {
  requireAuditRead(access)
  const hotel = await requireListableHotel(db, access, input.propertyId)
  const where = and(
    eq(dayCloses.organizationId, access.organizationId),
    eq(dayCloses.propertyId, hotel.id),
  )
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(dayCloses)
      .where(where)
      .orderBy(desc(dayCloses.businessDate))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ value: count() }).from(dayCloses).where(where),
  ])
  return toPage(
    rows.map((row) => {
      const figures = row.figures as DayCloseFigures
      return {
        id: row.id,
        businessDate: row.businessDate,
        closedAt: row.closedAt.toISOString(),
        closedByName: row.closedByName,
        occupancyPercent: figures.rooms.occupancyPercent,
        revenueNet: figures.revenueNet,
      }
    }),
    total?.value ?? 0,
    input,
  )
}

async function findClose(db: Reader, access: Access, id: string) {
  const visible = (
    await db.select({ id: properties.id }).from(properties).where(propertyScope(access))
  ).map((p) => p.id)
  if (!visible.length) throw closeNotFound()
  const [row] = await db
    .select({ close: dayCloses, hotelName: properties.name, timeZone: properties.timeZone })
    .from(dayCloses)
    .innerJoin(properties, eq(properties.id, dayCloses.propertyId))
    .where(
      and(
        eq(dayCloses.id, id),
        eq(dayCloses.organizationId, access.organizationId),
        inArray(dayCloses.propertyId, visible),
      ),
    )
  if (!row) throw closeNotFound()
  return row
}

const closeView = (row: Awaited<ReturnType<typeof findClose>>): DayClose => ({
  id: row.close.id,
  propertyId: row.close.propertyId,
  hotelName: row.hotelName,
  businessDate: row.close.businessDate,
  entityName: row.close.entityName,
  vatRegistered: row.close.vatRegistered,
  closedAt: row.close.closedAt.toISOString(),
  closedByName: row.close.closedByName,
  firstClose: row.close.firstClose,
  figures: row.close.figures as DayCloseFigures,
})

export async function getClose(db: Reader, access: Access, input: { id: string }) {
  requireAuditRead(access)
  return closeView(await findClose(db, access, input.id))
}

// The night audit summary (A4, browser print like the folio): the close and the day_close.printed
// event, with who printed it and where.
export async function printClose(
  db: AuditDb,
  access: Access,
  input: { id: string },
): Promise<DayClosePrint> {
  requireAuditRead(access)
  const row = await findClose(db, access, input.id)
  const now = new Date()
  const device = access.deviceId
    ? (
        await db.select({ name: devices.name }).from(devices).where(eq(devices.id, access.deviceId))
      )[0]
    : undefined
  await db.transaction((tx) =>
    recordAudit(tx, access, {
      action: 'day_close.printed',
      entityType: 'day_close',
      entityId: row.close.id,
      propertyId: row.close.propertyId,
      businessDate: row.close.businessDate,
      after: { deviceName: device?.name ?? null },
    }),
  )
  return {
    ...closeView(row),
    timeZone: row.timeZone,
    printedAt: now.toISOString(),
    printedBy: access.userName,
  }
}
