// Past figures (spec: docs/specs/stage-6-past-figures.md, "Demo seed"): the old system's daily
// figures before go-live at the four Kora hotels, at least 13 months and from 1 January last year,
// so Analytics' Last year and Year to date comparisons read like for like in the demo. Seasonal: December strong (Christmas, Detty December),
// January and the rains (June to September) quieter, weekends fuller; rates rising about 1% a month
// to go-live (naira prices), with Victoria Island the highest and Port Harcourt the lowest as the
// closes have them. Written in one bulk insert, with no import job and no audit events: like the
// history, they stand for what happened before the demo begins.
import { addDays, dec, toAmount } from '@vento/shared'
import { and, count, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { pastFigures } from '../db/schema/analytics.ts'
import { rooms } from '../db/schema/rooms.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type HotelKey = 'vi' | 'ikeja' | 'abuja' | 'ph'

// Weekday occupancy, what Friday and Saturday add, the net ADR, and food and drink and other
// revenue as shares of room revenue.
const PROFILES: Record<
  HotelKey,
  { base: number; weekend: number; adr: number; fnb: number; other: number }
> = {
  vi: { base: 0.68, weekend: 0.1, adr: 128_000, fnb: 0.13, other: 0.02 },
  ikeja: { base: 0.6, weekend: 0.1, adr: 95_000, fnb: 0.12, other: 0.02 },
  abuja: { base: 0.58, weekend: 0.12, adr: 107_000, fnb: 0.12, other: 0.04 },
  ph: { base: 0.56, weekend: 0.08, adr: 86_000, fnb: 0.09, other: 0.03 },
}

// By month (January first): occupancy and rate.
const SEASON = [
  [0.9, 0.96],
  [0.97, 0.98],
  [1.0, 1.0],
  [1.02, 1.0],
  [1.0, 1.0],
  [0.94, 0.98],
  [0.9, 0.97],
  [0.9, 0.97],
  [0.94, 0.98],
  [1.02, 1.0],
  [1.06, 1.02],
  [1.2, 1.12],
] as const

// A fixed sequence, so every seed gives the same figures (mulberry32).
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const weekendNight = (date: string) => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return weekday === 5 || weekday === 6
}

// The first of the month 13 months before go-live's month, or 1 January last year if earlier.
function startOf(liveSince: string): string {
  const year = Number(liveSince.slice(0, 4))
  const month = Number(liveSince.slice(5, 7)) - 13
  const y = year + Math.floor((month - 1) / 12)
  const m = ((((month - 1) % 12) + 12) % 12) + 1
  const thirteen = `${y}-${String(m).padStart(2, '0')}-01`
  const january = `${year - 1}-01-01`
  return january < thirteen ? january : thirteen
}

const DAY_MS = 86_400_000
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)

export async function seedPastFigures(
  tx: Tx,
  context: {
    organizationId: string
    liveSince: string
    hotels: { key: HotelKey; id: string }[]
  },
): Promise<string[]> {
  const from = startOf(context.liveSince)
  const rows: (typeof pastFigures.$inferInsert)[] = []
  for (const [h, hotel] of context.hotels.entries()) {
    const [counted] = await tx
      .select({ n: count() })
      .from(rooms)
      .where(and(eq(rooms.propertyId, hotel.id), isNull(rooms.archivedAt)))
    const available = counted?.n ?? 0
    const profile = PROFILES[hotel.key]
    const next = random(5000 + h)
    for (let date = from; date < context.liveSince; date = addDays(date, 1)) {
      const [occ, rate] = SEASON[Number(date.slice(5, 7)) - 1] ?? [1, 1]
      const share = Math.min(
        0.95,
        profile.base * occ + (weekendNight(date) ? profile.weekend : 0) + (next() - 0.5) * 0.08,
      )
      const occupied = Math.min(available, Math.max(0, Math.round(available * share)))
      const growth = 1 - 0.01 * (daysBetween(date, context.liveSince) / 30)
      const adr = dec(String(Math.round(profile.adr * rate * growth))).times(0.96 + next() * 0.08)
      const roomRevenue = adr.times(occupied)
      rows.push({
        organizationId: context.organizationId,
        propertyId: hotel.id,
        businessDate: date,
        roomsAvailable: available,
        roomsOccupied: occupied,
        roomRevenue: toAmount(roomRevenue),
        foodDrinkRevenue: toAmount(roomRevenue.times(profile.fnb * (0.85 + next() * 0.3))),
        otherRevenue: toAmount(roomRevenue.times(profile.other * (0.7 + next() * 0.6))),
      })
    }
  }
  for (let i = 0; i < rows.length; i += 1000) {
    await tx.insert(pastFigures).values(rows.slice(i, i + 1000))
  }
  return [
    `Past figures: ${rows.length} days before go-live at the four hotels, from the old system; open Analytics › Year to date to compare with last year`,
  ]
}
