// Read-only support views (decision 0050): a staff member opens one for a hotel, with a reason, for
// 60 minutes. Opening and closing are written to the platform trail and the group's audit log.
import { ORPCError } from '@orpc/server'
import { SUPPORT_VIEW_MINUTES, type SupportView } from '@vento/shared/admin'
import { and, eq, isNull } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { staffAccounts, supportViews } from '../db/schema/platform.ts'
import { properties } from '../db/schema/tenancy.ts'
import { auditName, recordActivity } from './activity.ts'
import type { ActiveStaff } from './staff.ts'

type Db = Pick<Database, 'select' | 'insert' | 'update'>
type How = 'left' | 'expired' | 'replaced' | 'signed_out' | 'removed'

const ended = () =>
  new ORPCError('NOT_FOUND', {
    data: { code: 'SUPPORT_VIEW_ENDED' },
    message: 'This support view has ended. Open a new one from the group.',
  })

async function closeView(
  db: Db,
  staff: { id: string; name: string },
  view: { id: string; organizationId: string; propertyId: string },
  how: How,
) {
  const [closed] = await db
    .update(supportViews)
    .set({ closedAt: new Date(), closedHow: how })
    .where(and(eq(supportViews.id, view.id), isNull(supportViews.closedAt)))
    .returning({ id: supportViews.id })
  if (!closed) return
  await recordActivity(db, staff, {
    action: 'support.view_closed',
    organizationId: view.organizationId,
    propertyId: view.propertyId,
    after: { how },
  })
  await recordSystemAudit(
    db,
    view.organizationId,
    {
      action: 'support.view_closed',
      entityType: 'support_view',
      entityId: view.id,
      propertyId: view.propertyId,
      after: { how },
    },
    auditName(staff),
  )
}

// Every open view of one person (by their user id): on sign-out, removal or a new view.
export async function closeOpenViews(db: Db, userId: string, how: How) {
  const open = await db
    .select({
      id: supportViews.id,
      organizationId: supportViews.organizationId,
      propertyId: supportViews.propertyId,
      endsAt: supportViews.endsAt,
      staffId: staffAccounts.id,
      staffName: staffAccounts.name,
    })
    .from(supportViews)
    .innerJoin(staffAccounts, eq(staffAccounts.id, supportViews.staffId))
    .where(and(eq(staffAccounts.userId, userId), isNull(supportViews.closedAt)))
  for (const view of open) {
    const reallyHow = view.endsAt <= new Date() ? 'expired' : how
    await closeView(db, { id: view.staffId, name: view.staffName }, view, reallyHow)
  }
}

export async function openSupportView(
  db: Database,
  staff: ActiveStaff,
  input: { organizationId: string; propertyId: string; reason: string },
): Promise<SupportView> {
  return db.transaction(async (tx) => {
    const [hotel] = await tx
      .select({
        name: properties.name,
        groupName: organizations.name,
        archivedAt: properties.archivedAt,
      })
      .from(properties)
      .innerJoin(organizations, eq(organizations.id, properties.organizationId))
      .where(
        and(
          eq(properties.id, input.propertyId),
          eq(properties.organizationId, input.organizationId),
        ),
      )
    if (!hotel) throw new ORPCError('NOT_FOUND', { message: 'No such hotel in this group.' })
    if (hotel.archivedAt) {
      throw new ORPCError('BAD_REQUEST', { message: `${hotel.name} was archived.` })
    }
    await closeOpenViews(tx, staff.userId, 'replaced')
    const openedAt = new Date()
    const endsAt = new Date(openedAt.getTime() + SUPPORT_VIEW_MINUTES * 60 * 1000)
    const [view] = await tx
      .insert(supportViews)
      .values({
        staffId: staff.id,
        organizationId: input.organizationId,
        propertyId: input.propertyId,
        reason: input.reason,
        openedAt,
        endsAt,
      })
      .returning({ id: supportViews.id })
    if (!view) throw new Error('Support view not created')
    await recordActivity(tx, staff, {
      action: 'support.view_opened',
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      after: { endsAt: endsAt.toISOString() },
      reason: input.reason,
    })
    await recordSystemAudit(
      tx,
      input.organizationId,
      {
        action: 'support.view_opened',
        entityType: 'support_view',
        entityId: view.id,
        propertyId: input.propertyId,
        after: { access: 'read only', endsAt: endsAt.toISOString() },
        reason: input.reason,
      },
      auditName(staff),
    )
    return {
      id: view.id,
      organizationId: input.organizationId,
      groupName: hotel.groupName,
      propertyId: input.propertyId,
      hotelName: hotel.name,
      reason: input.reason,
      openedAt: openedAt.toISOString(),
      endsAt: endsAt.toISOString(),
    }
  })
}

async function openViewOf(db: Db, staff: ActiveStaff, viewId?: string) {
  const [view] = await db
    .select({
      id: supportViews.id,
      organizationId: supportViews.organizationId,
      groupName: organizations.name,
      propertyId: supportViews.propertyId,
      hotelName: properties.name,
      reason: supportViews.reason,
      openedAt: supportViews.openedAt,
      endsAt: supportViews.endsAt,
    })
    .from(supportViews)
    .innerJoin(organizations, eq(organizations.id, supportViews.organizationId))
    .innerJoin(properties, eq(properties.id, supportViews.propertyId))
    .where(
      and(
        eq(supportViews.staffId, staff.id),
        isNull(supportViews.closedAt),
        ...(viewId ? [eq(supportViews.id, viewId)] : []),
      ),
    )
    .limit(1)
  return view
}

// A view found past its end is closed as expired, in its own transaction, and counts as none.
async function liveViewOf(db: Database, staff: ActiveStaff, viewId?: string) {
  const view = await openViewOf(db, staff, viewId)
  if (!view) return undefined
  if (view.endsAt > new Date()) return view
  await db.transaction((tx) => closeView(tx, staff, view, 'expired'))
  return undefined
}

const toView = (view: NonNullable<Awaited<ReturnType<typeof openViewOf>>>): SupportView => ({
  ...view,
  openedAt: view.openedAt.toISOString(),
  endsAt: view.endsAt.toISOString(),
})

export async function currentSupportView(db: Database, staff: ActiveStaff) {
  const view = await liveViewOf(db, staff)
  return view ? toView(view) : null
}

// Every support page checks this first: the view is the caller's own, open and not past its end.
export async function requireSupportView(db: Database, staff: ActiveStaff, viewId: string) {
  const view = await liveViewOf(db, staff, viewId)
  if (!view) throw ended()
  return view
}

export async function leaveSupportView(db: Database, staff: ActiveStaff, viewId: string) {
  await db.transaction(async (tx) => {
    const view = await openViewOf(tx, staff, viewId)
    if (view) await closeView(tx, staff, view, view.endsAt <= new Date() ? 'expired' : 'left')
  })
  return { ok: true as const }
}
