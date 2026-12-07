// How long found items are kept (spec: stage-2-lost-and-found.md, rule 5; plan ⚑ 15): one setting
// for the whole group, 30 to 365 days (90 when never set), in Settings › Housekeeping. Read by anyone
// who logs or manages items; changed by the owner, a group admin or a GM on their own sign-in,
// audited with before and after. Kept until is fixed when an item is logged, so a change applies to
// items logged from then on.
import { ORPCError } from '@orpc/server'
import {
  isGroupAdmin,
  LOST_ITEM_RETENTION_DEFAULT,
  type LostItemRetention,
  setLostItemRetentionInputSchema,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import type { Reader } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { requireRead } from './context.ts'

export async function retentionDaysOf(db: Reader, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ days: groupSettings.lostItemRetentionDays })
    .from(groupSettings)
    .where(eq(groupSettings.organizationId, organizationId))
  return row?.days ?? LOST_ITEM_RETENTION_DEFAULT
}

// The owner (and group admins) or a GM, on their own sign-in.
const mayChange = (access: Access) =>
  (isGroupAdmin(access.role) || access.role === 'general_manager') && !access.deviceId

function readerOf(access: Access) {
  // Settings › Housekeeping is read with housekeeping.assign or rooms.setup; the list's readers too.
  if (can(access, 'housekeeping.assign') || can(access, 'rooms.setup')) {
    requireFeature(access, 'housekeeping')
    return
  }
  requireRead(access)
}

export async function getRetention(db: Reader, access: Access): Promise<LostItemRetention> {
  readerOf(access)
  return { days: await retentionDaysOf(db, access.organizationId), canChange: mayChange(access) }
}

export async function setRetention(
  db: Pick<Database, 'transaction'>,
  access: Access,
  raw: z.input<typeof setLostItemRetentionInputSchema>,
): Promise<LostItemRetention> {
  requireFeature(access, 'housekeeping')
  if (!mayChange(access)) {
    throw new ORPCError('FORBIDDEN', {
      message: access.deviceId
        ? 'This setting needs your own sign-in, not a shared device. Sign in with your password.'
        : 'Only the owner or a GM changes how long found items are kept.',
      data: { code: access.deviceId ? 'PERSONAL_SIGN_IN_REQUIRED' : 'FORBIDDEN' },
    })
  }
  const input = setLostItemRetentionInputSchema.parse(raw)
  return db.transaction(async (tx) => {
    const [held] = await tx
      .select({ days: groupSettings.lostItemRetentionDays })
      .from(groupSettings)
      .where(eq(groupSettings.organizationId, access.organizationId))
      .for('update')
    const before = held?.days ?? LOST_ITEM_RETENTION_DEFAULT
    if (before !== input.days) {
      await tx
        .insert(groupSettings)
        .values({ organizationId: access.organizationId, lostItemRetentionDays: input.days })
        .onConflictDoUpdate({
          target: groupSettings.organizationId,
          set: { lostItemRetentionDays: input.days, updatedAt: new Date() },
        })
      await recordAudit(tx, access, {
        action: 'group_settings.changed',
        entityType: 'organization',
        entityId: access.organizationId,
        before: { lostItemRetentionDays: before },
        after: {
          lostItemRetentionDays: input.days,
          name: `Lost and found kept ${before} → ${input.days} days`,
        },
      })
    }
    return { days: input.days, canChange: true }
  })
}
