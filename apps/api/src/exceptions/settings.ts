// The group's quick-turn threshold (spec: stage-2-quick-turns.md, rule 1; plan ⚑ 11): read by anyone
// signed in to the group (the hotels page shows it), changed by people who manage group settings
// (`setup.manage`) with whole-group access, audited with before and after and, once a hotel is
// live, as a setup change on every live hotel's report. Absent row: the default in @vento/shared.

import { ORPCError } from '@orpc/server'
import {
  type GroupSettings,
  QUICK_TURN_HOURS_DEFAULT,
  type SetGroupSettingsInput,
  setGroupSettingsInputSchema,
} from '@vento/shared'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, can, requirePermission } from '../tenancy/access.ts'

type Reader = Pick<Database, 'select'>

export const GROUP_SETTINGS_ONLY = 'Only people who manage the group’s setup can change this.'

export async function quickTurnHoursOf(db: Reader, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ hours: groupSettings.quickTurnHours })
    .from(groupSettings)
    .where(eq(groupSettings.organizationId, organizationId))
  return row?.hours ?? QUICK_TURN_HOURS_DEFAULT
}

export async function getGroupSettings(db: Reader, access: Access): Promise<GroupSettings> {
  return {
    quickTurnHours: await quickTurnHoursOf(db, access.organizationId),
    canManage: can(access, 'setup.manage') && access.allProperties,
  }
}

export async function setGroupSettings(
  db: Pick<Database, 'transaction'>,
  access: Access,
  raw: SetGroupSettingsInput,
): Promise<GroupSettings> {
  requirePermission(access, 'setup.manage', GROUP_SETTINGS_ONLY)
  // A group setting touches every hotel: only someone who works at all of them changes it.
  if (!access.allProperties) {
    throw new ORPCError('FORBIDDEN', {
      message: 'This applies to every hotel in the group. Ask the owner to change it.',
      data: { code: 'WHOLE_GROUP_ONLY' },
    })
  }
  const input = setGroupSettingsInputSchema.parse(raw)
  return db.transaction(async (tx) => {
    const [held] = await tx
      .select({ hours: groupSettings.quickTurnHours })
      .from(groupSettings)
      .where(eq(groupSettings.organizationId, access.organizationId))
      .for('update')
    const before = held?.hours ?? QUICK_TURN_HOURS_DEFAULT
    if (before !== input.quickTurnHours) {
      await tx
        .insert(groupSettings)
        .values({ organizationId: access.organizationId, quickTurnHours: input.quickTurnHours })
        .onConflictDoUpdate({
          target: groupSettings.organizationId,
          set: { quickTurnHours: input.quickTurnHours, updatedAt: new Date() },
        })
      // A setup change on every live hotel's report, like the other group-level ones.
      const live = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(
          and(
            eq(properties.organizationId, access.organizationId),
            isNotNull(properties.liveSince),
            isNull(properties.archivedAt),
          ),
        )
      await recordAudit(tx, access, {
        action: 'group_settings.changed',
        entityType: 'organization',
        entityId: access.organizationId,
        before: { quickTurnHours: before },
        after: {
          quickTurnHours: input.quickTurnHours,
          name: `Quick turn hours ${before} → ${input.quickTurnHours}`,
          ...(live.length > 0
            ? {
                exception: 'setup_changed',
                liveProperty: true,
                liveHotelIds: live.map((h) => h.id),
              }
            : { liveProperty: false }),
        },
      })
    }
    return { quickTurnHours: input.quickTurnHours, canManage: true }
  })
}
