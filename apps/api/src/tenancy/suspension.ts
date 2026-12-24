// A suspended group (decision 0052): the one platform table the hotel side reads, to refuse it.
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { groupSuspensions } from '../db/schema/platform.ts'

export const GROUP_SUSPENDED = 'GROUP_SUSPENDED'

export async function isSuspended(
  db: Pick<Database, 'select'>,
  organizationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ at: groupSuspensions.suspendedAt })
    .from(groupSuspensions)
    .where(eq(groupSuspensions.organizationId, organizationId))
    .limit(1)
  return row !== undefined
}

// The hotel middleware's answer for a suspended group; the hotel app shows its Account paused page.
export async function refuseIfSuspended(db: Pick<Database, 'select'>, organizationId: string) {
  // The common case is one primary-key lookup; the group's name is read only when suspended.
  if (!(await isSuspended(db, organizationId))) return
  const [row] = await db
    .select({ name: organizations.name })
    .from(groupSuspensions)
    .innerJoin(organizations, eq(organizations.id, groupSuspensions.organizationId))
    .where(eq(groupSuspensions.organizationId, organizationId))
    .limit(1)
  if (!row) return
  throw new ORPCError('FORBIDDEN', {
    message: `${row.name}'s Vento account is paused. Your data is safe. Call Vento to switch it back on.`,
    data: { code: GROUP_SUSPENDED, groupName: row.name },
  })
}
