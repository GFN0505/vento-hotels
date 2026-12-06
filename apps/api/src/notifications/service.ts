// Reading and marking notifications (spec: docs/specs/stage-2-notifications.md). Always the
// signed-in member's own rows, in their organization, at hotels they can see now; the hotel switch
// only narrows. Marking read is personal state and isn't audited; the events that send
// notifications are.

import { ORPCError } from '@orpc/server'
import {
  type ListNotificationsInput,
  listNotificationsSchema,
  type NotificationView,
  notificationSubjectSchema,
  type Page,
  pageOffset,
  toPage,
} from '@vento/shared'
import { and, count, desc, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { notifications } from '../db/schema/notifications.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, requireListableHotel, scopeToProperties } from '../tenancy/access.ts'

type Reader = Pick<Database, 'select'>
type Writer = Pick<Database, 'select' | 'update'>

const notFound = () =>
  new ORPCError('NOT_FOUND', {
    message: "We couldn't find that notification",
    data: { code: 'NOTIFICATION_NOT_FOUND' },
  })

function mine(access: Access, propertyId: string | undefined): SQL {
  return and(
    eq(notifications.organizationId, access.organizationId),
    eq(notifications.memberId, access.memberId),
    scopeToProperties(access, notifications.propertyId),
    propertyId ? eq(notifications.propertyId, propertyId) : undefined,
  ) as SQL
}

async function narrowTo(db: Reader, access: Access, propertyId: string | undefined) {
  if (propertyId) await requireListableHotel(db, access, propertyId)
}

export async function listNotifications(
  db: Reader,
  access: Access,
  raw: ListNotificationsInput,
): Promise<Page<NotificationView> & { unread: number; needsAction: number }> {
  const input = listNotificationsSchema.parse(raw)
  await narrowTo(db, access, input.propertyId)
  const base = mine(access, input.propertyId)
  // Needs action means still open: unread alerts of a kind that needs someone to act.
  const open = and(eq(notifications.needsAction, true), isNull(notifications.readAt))
  const where = input.needsAction ? and(base, open) : base
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: notifications.id,
        propertyId: notifications.propertyId,
        hotelName: properties.name,
        subject: notifications.subject,
        needsAction: notifications.needsAction,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .innerJoin(properties, eq(properties.id, notifications.propertyId))
      .where(where)
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db
      .select({
        total: input.needsAction
          ? sql<number>`count(*) filter (where ${open})`.mapWith(Number)
          : count(),
        unread: sql<number>`count(*) filter (where ${notifications.readAt} is null)`.mapWith(
          Number,
        ),
        needsAction: sql<number>`count(*) filter (where ${open})`.mapWith(Number),
      })
      .from(notifications)
      .where(base),
  ])
  const items = rows.map((row) => ({
    id: row.id,
    propertyId: row.propertyId,
    hotelName: row.hotelName,
    subject: notificationSubjectSchema.parse(row.subject),
    needsAction: row.needsAction,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  }))
  return {
    ...toPage(items, totals?.total ?? 0, input),
    unread: totals?.unread ?? 0,
    needsAction: totals?.needsAction ?? 0,
  }
}

export async function countUnread(
  db: Reader,
  access: Access,
  input: { propertyId?: string | undefined },
): Promise<{ unread: number }> {
  await narrowTo(db, access, input.propertyId)
  const [row] = await db
    .select({ value: count() })
    .from(notifications)
    .where(and(mine(access, input.propertyId), isNull(notifications.readAt)))
  return { unread: row?.value ?? 0 }
}

export async function markRead(
  db: Writer,
  access: Access,
  input: { id: string },
): Promise<{ ok: true }> {
  const [row] = await db
    .select({ id: notifications.id, readAt: notifications.readAt })
    .from(notifications)
    .where(and(mine(access, undefined), eq(notifications.id, input.id)))
  if (!row) throw notFound()
  if (!row.readAt) {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, row.id), isNull(notifications.readAt)))
  }
  return { ok: true }
}

export async function markAllRead(
  db: Writer,
  access: Access,
  input: { propertyId?: string | undefined },
): Promise<{ marked: number }> {
  await narrowTo(db, access, input.propertyId)
  const marked = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(mine(access, input.propertyId), isNull(notifications.readAt)))
    .returning({ id: notifications.id })
  return { marked: marked.length }
}
