// nightAudit.markNoShows (spec: "No-shows (step 2)"): "Mark n as no-show" marks every remaining
// arrival with its terms' penalty and no waiver (a waiver is always one at a time, with a reason).
// Each reservation goes through brick 6's no-show service in its own transaction, unchanged; a row
// that fails (changed meanwhile) keeps its message and the rest are marked. Each reservation's own
// key is derived from the request's, so a resend replays instead of marking twice.
import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import { type MarkNoShowsInput, type MarkNoShowsResult, markNoShowsSchema } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { reservations } from '../db/schema/reservations.ts'
import { markNoShow } from '../reservations/change/end.ts'
import type { ChangeDb } from '../reservations/change/transaction.ts'
import { requireReservationManage } from '../reservations/context.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { auditHotel } from './context.ts'

// A UUID v7-shaped key per reservation from the request key (deterministic, so a resend matches).
function keyFor(requestKey: string, reservationId: string): string {
  const hex = createHash('sha256').update(`${requestKey}:${reservationId}`).digest('hex')
  const time = requestKey.replace(/-/g, '').slice(0, 12)
  const rest = `7${hex.slice(0, 3)}${((Number.parseInt(hex.slice(3, 4), 16) & 0x3) | 0x8).toString(16)}${hex.slice(4, 19)}`
  const all = `${time}${rest}`
  return `${all.slice(0, 8)}-${all.slice(8, 12)}-${all.slice(12, 16)}-${all.slice(16, 20)}-${all.slice(20, 32)}`
}

export async function markNoShows(
  db: ChangeDb,
  access: Access,
  raw: MarkNoShowsInput,
): Promise<MarkNoShowsResult> {
  requireReservationManage(access)
  const input = markNoShowsSchema.parse(raw)
  await auditHotel(db, access, input.propertyId)
  const results: MarkNoShowsResult['results'] = []
  for (const item of input.reservations) {
    const [row] = await db
      .select({ number: reservations.number })
      .from(reservations)
      .where(
        and(
          eq(reservations.id, item.reservationId),
          eq(reservations.organizationId, access.organizationId),
          eq(reservations.propertyId, input.propertyId),
          scopeToProperties(access, reservations.propertyId),
        ),
      )
    if (!row) {
      results.push({
        reservationId: item.reservationId,
        reservationNumber: '',
        marked: false,
        message: "We couldn't find that reservation",
      })
      continue
    }
    try {
      await markNoShow(db, access, {
        idempotencyKey: keyFor(input.idempotencyKey, item.stayId ?? item.reservationId),
        reservationId: item.reservationId,
        version: item.version,
        ...(item.stayId ? { stayId: item.stayId } : {}),
      })
      results.push({
        reservationId: item.reservationId,
        reservationNumber: row.number,
        marked: true,
        message: null,
      })
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error
      results.push({
        reservationId: item.reservationId,
        reservationNumber: row.number,
        marked: false,
        message: error.message,
      })
    }
  }
  return { results }
}
