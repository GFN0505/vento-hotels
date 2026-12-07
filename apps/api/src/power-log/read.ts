// powerLog.get (spec: docs/specs/stage-2-power-log.md): one hotel's Assets & power tab. The last 7
// business dates (oldest first) with each day's cost at the price in force and its cost per
// occupied room from night audit's day close; the deliveries in the window; the four tiles (diesel
// per occupied room this month against the target, diesel used over 7 days, grid hours a day against
// the 7 before, the tank level from the latest dip); the generators and the target.
import {
  addDays,
  averageHours,
  type DayCloseFigures,
  dayCost,
  dec,
  monthStart,
  POWER_LOG_GRID_DAYS,
  type PowerLog,
  perOccupiedRoom,
  powerLogWindow,
  priceOn,
  tankLevel,
  toAmount,
} from '@vento/shared'
import { and, desc, eq, gt, gte, lt, lte } from 'drizzle-orm'
import { dayCloses } from '../db/schema/night-audit.ts'
import { powerLogDays, powerTargets } from '../db/schema/power-log.ts'
import { type Reader, readBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { activeGenerators, canManage, canSetTarget, requireRead, type Scope } from './context.ts'

type Row = typeof powerLogDays.$inferSelect

const earlier = (a: string, b: string) => (a < b ? a : b)

async function readingsBetween(db: Reader, scope: Scope, from: string, to: string) {
  return db
    .select()
    .from(powerLogDays)
    .where(
      and(
        eq(powerLogDays.organizationId, scope.organizationId),
        eq(powerLogDays.propertyId, scope.propertyId),
        gte(powerLogDays.businessDate, from),
        lte(powerLogDays.businessDate, to),
      ),
    )
}

// The latest delivery before a date: the price in force at its start.
async function deliveryBefore(db: Reader, scope: Scope, date: string) {
  const [row] = await db
    .select({ businessDate: powerLogDays.businessDate, pricePerLitre: powerLogDays.pricePerLitre })
    .from(powerLogDays)
    .where(
      and(
        eq(powerLogDays.organizationId, scope.organizationId),
        eq(powerLogDays.propertyId, scope.propertyId),
        lt(powerLogDays.businessDate, date),
        gt(powerLogDays.dieselAdded, '0'),
      ),
    )
    .orderBy(desc(powerLogDays.businessDate))
    .limit(1)
  return row?.pricePerLitre
    ? { businessDate: row.businessDate, pricePerLitre: row.pricePerLitre }
    : null
}

// The latest dip on or before the business date, wherever it falls.
async function latestDip(db: Reader, scope: Scope, date: string) {
  const rows = await db
    .select({ businessDate: powerLogDays.businessDate, dip: powerLogDays.dip })
    .from(powerLogDays)
    .where(
      and(
        eq(powerLogDays.organizationId, scope.organizationId),
        eq(powerLogDays.propertyId, scope.propertyId),
        lte(powerLogDays.businessDate, date),
      ),
    )
    .orderBy(desc(powerLogDays.businessDate))
    .limit(60)
  const found = rows.find((row) => row.dip !== null)
  return found?.dip ? { businessDate: found.businessDate, dip: found.dip } : null
}

// Occupied rooms per closed business date (a missing close leaves the date out).
async function occupiedBetween(db: Reader, scope: Scope, from: string, to: string) {
  const rows = await db
    .select({ businessDate: dayCloses.businessDate, figures: dayCloses.figures })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, scope.organizationId),
        eq(dayCloses.propertyId, scope.propertyId),
        gte(dayCloses.businessDate, from),
        lte(dayCloses.businessDate, to),
      ),
    )
  return new Map(
    rows.map((row) => [row.businessDate, (row.figures as DayCloseFigures).rooms.occupied]),
  )
}

async function targetOf(db: Reader, scope: Scope) {
  const [row] = await db
    .select({ perOccupiedRoom: powerTargets.perOccupiedRoom })
    .from(powerTargets)
    .where(
      and(
        eq(powerTargets.organizationId, scope.organizationId),
        eq(powerTargets.propertyId, scope.propertyId),
      ),
    )
  return row?.perOccupiedRoom ?? null
}

export async function getPowerLog(
  db: Reader,
  access: Access,
  input: { propertyId: string },
): Promise<PowerLog> {
  requireRead(access)
  const hotel = await readBookingHotel(db, access, input.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const today = hotel.businessDate
  const window = powerLogWindow(today)
  const previousFrom = addDays(today, -(POWER_LOG_GRID_DAYS * 2 - 1))
  const month = monthStart(today)
  const from = earlier(previousFrom, month)

  const [rows, before, closes, generators, target, dip] = await Promise.all([
    readingsBetween(db, scope, from, today),
    deliveryBefore(db, scope, from),
    occupiedBetween(db, scope, earlier(window.from, month), today),
    activeGenerators(db, scope),
    targetOf(db, scope),
    latestDip(db, scope, today),
  ])
  const byDate = new Map(rows.map((row) => [row.businessDate, row]))
  const delivered = rows.filter((row) => dec(row.dieselAdded).greaterThan(0) && row.pricePerLitre)
  const prices = [
    ...(before ? [before] : []),
    ...delivered.map((row) => ({
      businessDate: row.businessDate,
      pricePerLitre: row.pricePerLitre as string,
    })),
  ]
  const costOf = (row: Row) => dayCost(row.dieselUsed, priceOn(prices, row.businessDate))

  const days = Array.from({ length: POWER_LOG_GRID_DAYS }, (_, i) => {
    const date = addDays(window.from, i)
    const row = byDate.get(date)
    const occupied = closes.get(date) ?? null
    const cost = row ? costOf(row) : null
    return {
      businessDate: date,
      saved: Boolean(row),
      gridHours: row?.gridHours ?? null,
      generatorHours: row?.generatorHours ?? null,
      solarKwh: row?.solarKwh ?? null,
      dieselUsed: row?.dieselUsed ?? null,
      dieselAdded: row?.dieselAdded ?? null,
      pricePerLitre: row?.pricePerLitre ?? null,
      supplier: row?.supplier ?? null,
      dip: row?.dip ?? null,
      note: row?.note ?? null,
      cost,
      closed: closes.has(date),
      occupied,
      perRoom: perOccupiedRoom(cost, occupied),
      savedAt: row ? row.savedAt.toISOString() : null,
      savedByName: row?.savedByName ?? null,
    }
  })
  const saved = days.filter((day) => day.saved)

  // This month's closed days with a cost.
  let mtdCost = dec('0')
  let mtdRooms = 0
  let mtdDays = 0
  for (const row of rows) {
    if (row.businessDate < month) continue
    const occupied = closes.get(row.businessDate)
    const cost = costOf(row)
    if (!occupied || cost === null) continue
    mtdCost = mtdCost.add(cost)
    mtdRooms += occupied
    mtdDays += 1
  }

  const usedLitres = saved.reduce((sum, day) => sum.add(day.dieselUsed ?? '0'), dec('0'))
  const costs = saved.map((day) => day.cost)
  const usedCost = costs.some((cost) => cost !== null)
    ? toAmount(costs.reduce((sum, cost) => (cost === null ? sum : sum.add(cost)), dec('0')))
    : null
  const previousGrid = rows
    .filter((row) => row.businessDate >= previousFrom && row.businessDate < window.from)
    .map((row) => row.gridHours)
  const capacity = generators.reduce((sum, g) => sum + g.tankLitres, 0)
  const averageUse = saved.length ? usedLitres.div(saved.length).toFixed(1) : null
  const tank = tankLevel(dip?.dip ?? null, capacity, averageUse)

  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: today, timeZone: hotel.timeZone },
    canManage: canManage(access),
    canSetTarget: canSetTarget(access),
    window,
    price: priceOn(prices, today),
    generators,
    target,
    days,
    deliveries: days
      .filter((day) => day.dieselAdded !== null && dec(day.dieselAdded).greaterThan(0))
      .map((day) => ({
        businessDate: day.businessDate,
        litres: day.dieselAdded as string,
        pricePerLitre: day.pricePerLitre as string,
        total: toAmount(dec(day.dieselAdded as string).mul(day.pricePerLitre as string)),
        supplier: day.supplier,
        byName: day.savedByName as string,
      })),
    tiles: {
      mtd: { perRoom: perOccupiedRoom(mtdCost, mtdRooms), days: mtdDays },
      used: { litres: usedLitres.toFixed(1), cost: usedCost },
      grid: {
        average: averageHours(saved.map((day) => day.gridHours as string)),
        previous: averageHours(previousGrid),
      },
      tank: {
        dip: dip?.dip ?? null,
        dipDate: dip?.businessDate ?? null,
        capacity,
        ...tank,
      },
    },
  }
}
