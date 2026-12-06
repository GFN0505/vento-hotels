// The group's quick-turn threshold (spec: stage-2-quick-turns.md, rule 1; plan ⚑ 11): read by anyone
// signed in to the group (the hotels page shows it), changed by people who manage group settings
// (`setup.manage`), audited with before and after. Absent row: the default in @vento/shared.
import {
  type GroupSettings,
  QUICK_TURN_HOURS_DEFAULT,
  type SetGroupSettingsInput,
  setGroupSettingsInputSchema,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { groupSettings } from '../db/schema/exceptions.ts'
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
    canManage: can(access, 'setup.manage'),
  }
}

export async function setGroupSettings(
  db: Pick<Database, 'transaction'>,
  access: Access,
  raw: SetGroupSettingsInput,
): Promise<GroupSettings> {
  requirePermission(access, 'setup.manage', GROUP_SETTINGS_ONLY)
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
      await recordAudit(tx, access, {
        action: 'group_settings.changed',
        entityType: 'organization',
        entityId: access.organizationId,
        before: { quickTurnHours: before },
        after: { quickTurnHours: input.quickTurnHours },
      })
    }
    return { quickTurnHours: input.quickTurnHours, canManage: true }
  })
}
