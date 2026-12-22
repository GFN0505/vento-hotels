// Brings version 1 day closes to version 2 (spec: "Behind the scenes"): the room revenue and the
// channels, rebuilt from dated rows as each close saw them (charges and reversals dated on or before
// its date), so old and new closes add up the same way. On the books can't be rebuilt: it stays
// null. Every other figure is left as frozen. Safe to run again: it only reads version 1 closes.
import {
  type DayCloseChannel,
  type DayCloseFigures,
  type DayCloseFiguresV2,
  dec,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { channelsOn } from './books.ts'

type Db = Pick<Database, 'select' | 'execute' | 'update'>

export async function toVersion2(
  db: Db,
  close: { propertyId: string; businessDate: string; figures: DayCloseFigures },
): Promise<DayCloseFiguresV2> {
  const f = close.figures
  if (f.schemaVersion === 2) return f
  const D = close.businessDate
  const channels: DayCloseChannel[] = await channelsOn(db, close.propertyId, D, D)
  const roomRevenue = channels.reduce((sum, c) => sum.plus(c.roomRevenue), dec('0'))
  // Nights the rows no longer show as they stood (never expected): kept as "not recorded", so the
  // channels still add up to the frozen occupied count.
  const missing = f.rooms.occupied - channels.reduce((n, c) => n + c.nights, 0)
  if (missing !== 0) {
    channels.push({ source: 'unknown', channelName: null, nights: missing, roomRevenue: '0.00' })
  }
  return {
    ...f,
    schemaVersion: 2,
    rooms: { ...f.rooms, roomRevenue: toAmount(roomRevenue) },
    channels,
    onTheBooks: null,
  }
}

export async function backfillFiguresV2(db: Db, organizationId?: string): Promise<number> {
  const list = await db
    .select({
      id: dayCloses.id,
      propertyId: dayCloses.propertyId,
      businessDate: dayCloses.businessDate,
      figures: dayCloses.figures,
    })
    .from(dayCloses)
    .where(
      and(
        sql`${dayCloses.figures}->>'schemaVersion' = '1'`,
        organizationId ? eq(dayCloses.organizationId, organizationId) : undefined,
      ),
    )
  for (const close of list) {
    const figures = await toVersion2(db, { ...close, figures: close.figures as DayCloseFigures })
    await db
      .update(dayCloses)
      .set({ figures, updatedAt: new Date() })
      .where(and(eq(dayCloses.id, close.id), sql`${dayCloses.figures}->>'schemaVersion' = '1'`))
  }
  return list.length
}
