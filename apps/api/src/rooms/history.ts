// Whether a room has history that must be kept, so it can only be archived, never deleted.
// Setup status changes don't count. Stays assigned to it (bricks 7–8 assign rooms), postings (brick
// 10), housekeeping status changes (brick 7) and housekeeping assignments (Stage 2) count; their
// foreign keys to rooms also RESTRICT as a backstop.
import { eq } from 'drizzle-orm'
import { stayRoomSegments } from '../db/schema/front-desk.ts'
import { assignments } from '../db/schema/housekeeping.ts'
import { stays } from '../db/schema/reservations.ts'
import type { Reader } from './context.ts'

export async function hasHistory(db: Reader, roomId: string): Promise<boolean> {
  const [stay] = await db
    .select({ id: stays.id })
    .from(stays)
    .where(eq(stays.roomId, roomId))
    .limit(1)
  if (stay) return true
  // Nights an in-house guest spent here before moving (decision 0030).
  const [segment] = await db
    .select({ id: stayRoomSegments.id })
    .from(stayRoomSegments)
    .where(eq(stayRoomSegments.roomId, roomId))
    .limit(1)
  if (segment) return true
  const [assigned] = await db
    .select({ id: assignments.id })
    .from(assignments)
    .where(eq(assignments.roomId, roomId))
    .limit(1)
  return Boolean(assigned)
}
