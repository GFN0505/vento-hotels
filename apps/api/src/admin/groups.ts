// Groups and their hotels for the admin (decision 0050): facts only (names, counts, dates, the
// owner's name and email, switches and senders), never guests, money or other members. Search
// matches the group's name, link name and owner's email, and its hotels' names and codes.
import { ORPCError } from '@orpc/server'
import {
  DEFAULT_SMS_SENDER,
  emailDomain,
  FEATURES,
  type PageQuery,
  pageOffset,
  toPage,
} from '@vento/shared'
import type { GroupDetail, GroupRow } from '@vento/shared/admin'
import { and, asc, count, desc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { groupSuspensions } from '../db/schema/platform.ts'
import { properties } from '../db/schema/tenancy.ts'
import { listGroupFeatures } from '../features/switches.ts'
import { listActivity } from './activity.ts'

// The group's first owner (Better Auth's creator), by joining date.
const ownerOf = sql<
  string | null
>`(select u.name from ${members} m join ${users} u on u.id = m.user_id where m.organization_id = ${organizations}.id and m.role = 'owner' order by m.created_at limit 1)`
const ownerEmailOf = sql<
  string | null
>`(select u.email from ${members} m join ${users} u on u.id = m.user_id where m.organization_id = ${organizations}.id and m.role = 'owner' order by m.created_at limit 1)`

export async function listGroups(db: Database, query: PageQuery & { q?: string | undefined }) {
  const text = query.q?.trim().toLowerCase()
  const pattern = text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : undefined
  const where = pattern
    ? sql`(lower(${organizations.name}) like ${pattern} or lower(${organizations.slug}) like ${pattern} or lower(coalesce(${ownerEmailOf}, '')) like ${pattern}
      or exists (select 1 from ${properties} p where p.organization_id = ${organizations}.id
        and (lower(p.name) like ${pattern} or lower(p.booking_prefix) like ${pattern})))`
    : undefined
  const [rows, [total], [all]] = await Promise.all([
    db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        ownerName: ownerOf,
        ownerEmail: ownerEmailOf,
        hotels: sql<number>`(select count(*)::int from ${properties} p where p.organization_id = ${organizations}.id and p.archived_at is null)`,
        suspended: sql<boolean>`exists (select 1 from ${groupSuspensions} s where s.organization_id = ${organizations}.id)`,
      })
      .from(organizations)
      .where(where)
      .orderBy(desc(organizations.createdAt), asc(organizations.id))
      .limit(query.pageSize)
      .offset(pageOffset(query)),
    db.select({ n: count() }).from(organizations).where(where),
    db.select({ n: count() }).from(organizations),
  ])
  const items: GroupRow[] = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      modulesOn: (await listGroupFeatures(db, row.id)).filter((f) => f.on).length,
    })),
  )
  // Every group on Vento, so a search that finds none still shows how many there are.
  return { ...toPage(items, total?.n ?? 0, query), allGroups: all?.n ?? 0 }
}

const missing = () => new ORPCError('NOT_FOUND', { message: 'No such hotel group.' })

export async function getGroup(
  db: Database,
  id: string,
  everythingOnHere: boolean,
  email: { verifiedDomains: ReadonlySet<string>; sendingDomain: string | null },
): Promise<GroupDetail> {
  const [group] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      createdAt: organizations.createdAt,
      ownerName: ownerOf,
      ownerEmail: ownerEmailOf,
    })
    .from(organizations)
    .where(eq(organizations.id, id))
  if (!group) throw missing()
  const [hotels, features, activity, suspension, owners] = await Promise.all([
    db
      .select({
        id: properties.id,
        name: properties.name,
        bookingPrefix: properties.bookingPrefix,
        state: properties.state,
        liveSince: properties.liveSince,
        archivedAt: properties.archivedAt,
        smsSender: guestMessageSettings.smsSenderId,
        emailFromAddress: properties.emailFromAddress,
        emailSender: properties.emailSender,
      })
      .from(properties)
      .leftJoin(guestMessageSettings, eq(guestMessageSettings.propertyId, properties.id))
      .where(eq(properties.organizationId, id))
      .orderBy(asc(properties.archivedAt), asc(properties.name)),
    listGroupFeatures(db, id),
    listActivity(db, { organizationId: id, page: 1, pageSize: 10 }),
    db
      .select({
        at: groupSuspensions.suspendedAt,
        staffName: groupSuspensions.staffName,
        reason: groupSuspensions.reason,
      })
      .from(groupSuspensions)
      .where(eq(groupSuspensions.organizationId, id)),
    // Every owner, for "Help an owner sign in" (decision 0052): name, email, two-step, nothing more.
    db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        emailConfirmed: users.emailVerified,
        twoStep: users.twoFactorEnabled,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, id), eq(members.role, 'owner')))
      .orderBy(asc(members.createdAt)),
  ])
  return {
    ...group,
    createdAt: group.createdAt.toISOString(),
    hotels: hotels.map(({ archivedAt, smsSender, ...hotel }) => ({
      emailVerified: hotel.emailFromAddress
        ? email.verifiedDomains.has(emailDomain(hotel.emailFromAddress))
        : null,
      sharedAddress: email.sendingDomain ? `${hotel.emailSender}@${email.sendingDomain}` : null,
      ...hotel,
      archived: archivedAt !== null,
      smsSender: smsSender ?? DEFAULT_SMS_SENDER,
    })),
    features: features.map((f) => {
      const module = (FEATURES[f.feature] as { module?: keyof typeof FEATURES }).module
      return { ...f, addOnOf: module ? FEATURES[module].label : null }
    }),
    suspension: suspension[0] ? { ...suspension[0], at: suspension[0].at.toISOString() } : null,
    owners: owners.map((owner) => ({ ...owner, twoStep: Boolean(owner.twoStep) })),
    recentActivity: activity.items,
    everythingOnHere,
  }
}
