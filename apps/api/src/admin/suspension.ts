// Suspending and reactivating a group from the admin (decision 0052). The row in group_suspensions
// is what the hotel side reads; the group's audit log, the platform trail and an email to its
// owners say who did it and why.
import { ORPCError } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { groupSuspensions } from '../db/schema/platform.ts'
import { securityAlert } from '../email/vento.ts'
import type { EmailProvider } from '../providers/email.ts'
import { auditName, recordActivity } from './activity.ts'
import type { ActiveStaff } from './staff.ts'

type Deps = { db: Database; email: EmailProvider }

async function groupOf(db: Database, organizationId: string) {
  const [group] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
  if (!group) throw new ORPCError('NOT_FOUND', { message: 'No such hotel group.' })
  return group
}

export async function ownerEmails(db: Pick<Database, 'select'>, organizationId: string) {
  const rows = await db
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, organizationId), eq(members.role, 'owner')))
  return rows.map((row) => row.email)
}

// Emails go after the transaction: a slow provider never holds the change open, and a failed send
// is logged by the provider without undoing it.
async function tellOwners(
  deps: Deps,
  organizationId: string,
  subject: string,
  text: string,
  title: string,
) {
  const message = securityAlert({ subject, text, title, security: null })
  for (const to of await ownerEmails(deps.db, organizationId)) {
    await deps.email.send({ to, ...message })
  }
}

export async function suspendGroup(
  deps: Deps,
  staff: ActiveStaff,
  input: { organizationId: string; reason: string },
) {
  const group = await groupOf(deps.db, input.organizationId)
  await deps.db.transaction(async (tx) => {
    const [added] = await tx
      .insert(groupSuspensions)
      .values({
        organizationId: group.id,
        reason: input.reason,
        staffId: staff.id,
        staffName: staff.name,
      })
      .onConflictDoNothing()
      .returning({ at: groupSuspensions.suspendedAt })
    if (!added)
      throw new ORPCError('BAD_REQUEST', { message: `${group.name} is already suspended.` })
    const change = { before: { status: 'active' }, after: { status: 'suspended' } }
    await recordSystemAudit(
      tx,
      group.id,
      {
        action: 'group.suspended',
        entityType: 'organization',
        entityId: group.id,
        ...change,
        reason: input.reason,
      },
      auditName(staff),
    )
    await recordActivity(tx, staff, {
      action: 'group.suspended',
      organizationId: group.id,
      ...change,
      reason: input.reason,
    })
  })
  await tellOwners(
    deps,
    group.id,
    `Your Vento account for ${group.name} is paused`,
    `Vento has paused ${group.name}'s account: your team can't use Vento, your booking sites are closed and no guest messages go out. Nothing has been deleted.\nReason: ${input.reason}\nCall Vento to switch it back on.`,
    'Your account is paused',
  )
  return { ok: true as const }
}

export async function reactivateGroup(
  deps: Deps,
  staff: ActiveStaff,
  input: { organizationId: string; reason: string },
) {
  const group = await groupOf(deps.db, input.organizationId)
  await deps.db.transaction(async (tx) => {
    const [removed] = await tx
      .delete(groupSuspensions)
      .where(eq(groupSuspensions.organizationId, group.id))
      .returning({ reason: groupSuspensions.reason })
    if (!removed) throw new ORPCError('BAD_REQUEST', { message: `${group.name} isn't suspended.` })
    const change = { before: { status: 'suspended' }, after: { status: 'active' } }
    await recordSystemAudit(
      tx,
      group.id,
      {
        action: 'group.reactivated',
        entityType: 'organization',
        entityId: group.id,
        ...change,
        reason: input.reason,
      },
      auditName(staff),
    )
    await recordActivity(tx, staff, {
      action: 'group.reactivated',
      organizationId: group.id,
      ...change,
      reason: input.reason,
    })
  })
  await tellOwners(
    deps,
    group.id,
    `Your Vento account for ${group.name} is back on`,
    `Vento has switched ${group.name}'s account back on. Everything is as it was, with the same modules.\nReason: ${input.reason}`,
    'Your account is back on',
  )
  return { ok: true as const }
}
