// Privacy counters in Postgres (privacy gaps): fixed windows per member and kind, shared by the Show
// limit and the phone and email search limit, so a restart or a second API instance never resets
// them. Each count is one upsert; the row lock taken by ON CONFLICT DO UPDATE makes two counts at
// the same moment land one after the other, so a limit can't be raced past.
import { and, eq, lt, sql } from 'drizzle-orm'
import { type AuditEvent, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { revealCounts } from '../db/schema/governance.ts'
import type { Access } from '../tenancy/access.ts'

export type CounterDb = Pick<Database, 'insert' | 'delete' | 'select'>
export type Counted = Pick<Access, 'organizationId' | 'memberId' | 'userId' | 'userName'> & {
  deviceId?: string | null
}

export const HOUR = 3600
export const TEN_MINUTES = 600

// The start of the window of `seconds` that `at` falls in (clock-aligned: 09:00, 09:10…).
export function windowOf(at: Date, seconds: number): Date {
  const ms = seconds * 1000
  return new Date(Math.floor(at.getTime() / ms) * ms)
}

// Adds one to the member's count of `kind` in its window and returns the count.
export async function bump(
  db: CounterDb,
  access: Counted,
  kind: string,
  seconds: number,
  now: Date,
): Promise<number> {
  const windowStart = windowOf(now, seconds)
  const [row] = await db
    .insert(revealCounts)
    .values({
      organizationId: access.organizationId,
      memberId: access.memberId,
      kind,
      windowStart,
      used: 1,
    })
    .onConflictDoUpdate({
      target: [
        revealCounts.organizationId,
        revealCounts.memberId,
        revealCounts.kind,
        revealCounts.windowStart,
      ],
      set: { used: sql`${revealCounts.used} + 1`, updatedAt: now },
    })
    .returning({ used: revealCounts.used })
  const used = row?.used ?? 0
  // The first count of a window also clears the group's rows over a day old (small, indexed).
  if (used === 1) {
    await db
      .delete(revealCounts)
      .where(
        and(
          eq(revealCounts.organizationId, access.organizationId),
          lt(revealCounts.windowStart, new Date(now.getTime() - 24 * HOUR * 1000)),
        ),
      )
  }
  return used
}

// What the whole group counted of `kind` in its window, each member's share capped at `perMember`
// so one person hammering past their own limit doesn't use up everyone else's.
export async function groupCount(
  db: CounterDb,
  access: Counted,
  kind: string,
  seconds: number,
  perMember: number,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ used: sql<number>`coalesce(sum(least(${revealCounts.used}, ${perMember})), 0)::int` })
    .from(revealCounts)
    .where(
      and(
        eq(revealCounts.organizationId, access.organizationId),
        eq(revealCounts.kind, kind),
        eq(revealCounts.windowStart, windowOf(now, seconds)),
      ),
    )
  return Number(row?.used ?? 0)
}

// The audit event for a limit that tripped, at most once an hour per member (its own counter):
// who and from which device, never the value they were after.
export async function recordLimited(
  db: CounterDb,
  access: Counted,
  event: Pick<AuditEvent, 'action' | 'after'>,
  now: Date,
): Promise<void> {
  if ((await bump(db, access, `${event.action}:audited`, HOUR, now)) !== 1) return
  await recordAudit(db, access, {
    ...event,
    entityType: 'member',
    entityId: access.memberId,
  })
}
