// The platform activity trail (decision 0050): append-only, one row per Vento staff action, written
// in the same transaction as the change it describes.
import { type PageQuery, pageOffset, toPage } from '@vento/shared'
import type { ActivityRow } from '@vento/shared/admin'
import { count, desc, eq, type SQL } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { platformActivity } from '../db/schema/platform.ts'
import { properties } from '../db/schema/tenancy.ts'

type Writer = Pick<Database, 'insert'>

// Who acted: a staff member, or the bootstrap command before there is one.
export type StaffActor = { id: string | null; name: string }
export const SETUP_ACTOR: StaffActor = { id: null, name: 'Vento (setup)' }

// The name a group's own audit log shows for a Vento staff member's change.
export function auditName(staff: StaffActor): string {
  return staff.id ? `${staff.name} (Vento)` : staff.name
}

export type ActivityEvent = {
  action: string
  organizationId?: string | null
  propertyId?: string | null
  before?: unknown
  after?: unknown
  reason?: string | null
}

export async function recordActivity(tx: Writer, staff: StaffActor, event: ActivityEvent) {
  await tx.insert(platformActivity).values({
    staffId: staff.id,
    staffName: staff.name,
    action: event.action,
    organizationId: event.organizationId ?? null,
    propertyId: event.propertyId ?? null,
    before: event.before ?? null,
    after: event.after ?? null,
    reason: event.reason ?? null,
  })
}

export async function listActivity(
  db: Database,
  query: PageQuery & { organizationId?: string | undefined },
) {
  const where: SQL | undefined = query.organizationId
    ? eq(platformActivity.organizationId, query.organizationId)
    : undefined
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: platformActivity.id,
        at: platformActivity.createdAt,
        staffName: platformActivity.staffName,
        action: platformActivity.action,
        groupName: organizations.name,
        hotelName: properties.name,
        before: platformActivity.before,
        after: platformActivity.after,
        reason: platformActivity.reason,
      })
      .from(platformActivity)
      .leftJoin(organizations, eq(organizations.id, platformActivity.organizationId))
      .leftJoin(properties, eq(properties.id, platformActivity.propertyId))
      .where(where)
      .orderBy(desc(platformActivity.createdAt), desc(platformActivity.id))
      .limit(query.pageSize)
      .offset(pageOffset(query)),
    db.select({ n: count() }).from(platformActivity).where(where),
  ])
  const items: ActivityRow[] = rows.map((row) => ({ ...row, at: row.at.toISOString() }))
  return toPage(items, total?.n ?? 0, query)
}
