// Housekeeping (spec: "More lookups"): rooms clean, dirty, inspected and out of order now, each
// room out of order with its reason (the reason's kind, never the words typed) and since when, and
// the rooms each attendant has done today, from the board the Housekeeping page shows.
import { TAPE_CHART_READERS } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { roomOutOfOrder } from '../../db/schema/rooms.ts'
import { getBoard } from '../../housekeeping/board.ts'
import type { Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, gate, hotelLink, idsNamed, inBatches } from './common.ts'

export async function housekeepingNow(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  gate(ctx.access, { area: 'housekeeping', feature: 'housekeeping', readers: TAPE_CHART_READERS })
  const boards = await inBatches(scope.hotels, (h) =>
    getBoard(ctx.db, ctx.access, { propertyId: h.id }),
  )
  const ids = scope.hotels.map((h) => h.id)
  const since = ids.length
    ? await ctx.db
        .select({ roomId: roomOutOfOrder.roomId, from: roomOutOfOrder.fromDate })
        .from(roomOutOfOrder)
        .where(
          and(
            eq(roomOutOfOrder.organizationId, ctx.access.organizationId),
            inArray(roomOutOfOrder.propertyId, ids),
            eq(roomOutOfOrder.status, 'active'),
          ),
        )
    : []
  // A room can have a current and an upcoming period: keep the earliest.
  const fromOf = new Map<string, string>()
  for (const s of since) {
    const seen = fromOf.get(s.roomId)
    if (!seen || s.from < seen) fromOf.set(s.roomId, s.from)
  }
  const hotels = boards.map((b) => {
    const count = (status: string) => b.rooms.filter((r) => r.status === status).length
    const out = capped(
      b.rooms
        .filter((r) => r.outOfOrder)
        .map((r) => ({
          room: r.number,
          roomType: r.roomTypeName,
          reason: r.outOfOrder?.reason ?? null,
          since: fromOf.get(r.id) ?? null,
          backInService: r.outOfOrder?.backInService ?? null,
        }))
        .sort((a, z) => (a.since ?? '').localeCompare(z.since ?? '')),
    )
    return {
      hotel: b.hotel.name,
      businessDate: b.hotel.businessDate,
      rooms: b.rooms.length,
      clean: count('clean'),
      inspected: count('inspected'),
      dirty: count('dirty'),
      outOfOrder: b.rooms.filter((r) => r.outOfOrder).length,
      outOfOrderRooms: out.items,
      moreOutOfOrder: out.more,
      roomsDoneByAttendantToday: capped(
        b.attendants
          .filter((a) => a.rooms > 0 || a.done > 0)
          .sort((a, z) => z.done - a.done)
          .map((a) => ({ attendant: a.name, assigned: a.rooms, done: a.done })),
      ),
    }
  })
  const withOut = hotels.filter((h) => h.outOfOrder > 0).map((h) => h.hotel)
  return {
    output: { hotels },
    // Nothing out of order or dirty: as a part of today at the hotel, no Housekeeping button.
    empty: hotels.every((h) => h.outOfOrder === 0 && h.dirty === 0),
    links: hotelLink(
      'Open Housekeeping, out of order',
      '/housekeeping',
      scope,
      { show: 'out_of_order' },
      idsNamed(scope, withOut),
    ),
  }
}
