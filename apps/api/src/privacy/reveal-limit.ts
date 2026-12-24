// The Show limit (privacy gaps): each member may reveal 120 whole values (a guest's or agent's
// phone and email, an employee's phone, account, tax, pension or NHF number, a supplier's phone or
// account, a company contact's phone) per clock hour, across every Show. Show is a click, not a way
// to read the guest book or the payroll one by one.
//
// Counted in Postgres, not in the API's memory, so a restart or a second API instance doesn't
// reset it. One upsert per Show: the row lock taken by ON CONFLICT DO UPDATE makes two Shows at
// the same moment count one after the other, so the limit can't be raced past.
import { ORPCError } from '@orpc/server'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { revealCounts } from '../db/schema/governance.ts'
import type { Access } from '../tenancy/access.ts'

export const REVEALS_PER_HOUR = 120

export const TOO_MANY_REVEALS =
  "You've shown a lot of details this hour. Wait a while, then try again."

type Writer = Pick<Database, 'insert' | 'delete'>

// The start of the clock hour `at` falls in.
export function hourOf(at: Date): Date {
  const start = new Date(at)
  start.setUTCMinutes(0, 0, 0)
  return start
}

// Counts one Show against the member and refuses it over the limit (the refused one counts too, so
// hammering doesn't help). Runs on its own, before the reveal, so a reveal that fails afterwards
// (not found, no permission) still used a try.
export async function takeReveal(
  db: Writer,
  access: Pick<Access, 'organizationId' | 'memberId'>,
  now: Date = new Date(),
): Promise<void> {
  const windowStart = hourOf(now)
  const [row] = await db
    .insert(revealCounts)
    .values({
      organizationId: access.organizationId,
      memberId: access.memberId,
      windowStart,
      used: 1,
    })
    .onConflictDoUpdate({
      target: [revealCounts.organizationId, revealCounts.memberId, revealCounts.windowStart],
      set: { used: sql`${revealCounts.used} + 1`, updatedAt: now },
    })
    .returning({ used: revealCounts.used })
  // The first Show of an hour also clears the group's rows over a day old (small, indexed).
  if (row?.used === 1) {
    await db
      .delete(revealCounts)
      .where(
        and(
          eq(revealCounts.organizationId, access.organizationId),
          lt(revealCounts.windowStart, new Date(windowStart.getTime() - 24 * 3600 * 1000)),
        ),
      )
  }
  if ((row?.used ?? 0) > REVEALS_PER_HOUR) {
    throw new ORPCError('TOO_MANY_REQUESTS', { message: TOO_MANY_REVEALS })
  }
}
