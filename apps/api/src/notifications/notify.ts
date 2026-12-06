// Sending a notification (spec: docs/specs/stage-2-notifications.md): called inside the
// transaction of the event that causes it, so an alert never outlives a rollback. Who gets it comes
// from NOTIFICATION_RULES: members of the kind's roles who can see the hotel, or the person the
// event names (still only if they can see the hotel). The same event never reaches anyone twice.
import {
  GROUP_ADMIN_ROLES,
  NOTIFICATION_RULES,
  type NotificationSubject,
  notificationSubjectSchema,
} from '@vento/shared'
import { and, eq, exists, inArray, isNull, like, or, type SQL } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members } from '../db/schema/auth.ts'
import { notifications } from '../db/schema/notifications.ts'
import { memberProperties } from '../db/schema/tenancy.ts'
import { reportError } from '../observability/errors.ts'

type Writer = Pick<Database, 'select' | 'insert'>
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type Notice = {
  organizationId: string
  propertyId: string
  // The event, e.g. a night audit run and its version: one notification per person per event.
  eventKey: string
  subject: NotificationSubject
  // For kinds sent to a named person (the attendant whose room it is).
  memberIds?: readonly string[]
  // When it happened, if not now (the demo seed's 01:12 close). Never in the future.
  at?: Date
}

// Members who can see the hotel: owners and group admins, members given every hotel, or members
// given this one. Mirrors loadAccess, so a notification never lands where its reader can't look.
function seesHotel(db: Writer, propertyId: string): SQL {
  return or(
    inArray(members.role, [...GROUP_ADMIN_ROLES]),
    eq(members.allProperties, true),
    exists(
      db
        .select({ id: memberProperties.id })
        .from(memberProperties)
        .where(
          and(
            eq(memberProperties.memberId, members.id),
            eq(memberProperties.propertyId, propertyId),
          ),
        ),
    ),
  ) as SQL
}

export async function notify(db: Writer, notice: Notice): Promise<number> {
  const subject = notificationSubjectSchema.parse(notice.subject)
  const rule = NOTIFICATION_RULES[subject.kind]
  const who =
    'roles' in rule.audience
      ? inArray(members.role, [...rule.audience.roles])
      : inArray(members.id, [...(notice.memberIds ?? [])])
  if (!('roles' in rule.audience) && !notice.memberIds?.length) return 0
  const recipients = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(eq(members.organizationId, notice.organizationId), who, seesHotel(db, notice.propertyId)),
    )
  if (recipients.length === 0) return 0
  const now = new Date()
  const at = notice.at && notice.at < now ? notice.at : now
  const written = await db
    .insert(notifications)
    .values(
      recipients.map((r) => ({
        organizationId: notice.organizationId,
        propertyId: notice.propertyId,
        memberId: r.id,
        kind: subject.kind,
        eventKey: notice.eventKey,
        subject,
        needsAction: rule.needsAction,
        createdAt: at,
        updatedAt: at,
      })),
    )
    .onConflictDoNothing({
      target: [notifications.memberId, notifications.kind, notifications.eventKey],
    })
    .returning({ id: notifications.id })
  return written.length
}

// For events that must not fail over an alert (night audit's close): the alert is written in a
// savepoint of the event's transaction, so a rollback of the event still removes it, but a problem
// with the alert alone is reported and the event goes on.
export async function notifyInEvent(tx: Pick<Tx, 'transaction'>, notice: Notice): Promise<number> {
  try {
    return await tx.transaction((savepoint) => notify(savepoint, notice))
  } catch (error) {
    reportError(error, `notifications.notify ${notice.subject.kind}`)
    return 0
  }
}

// An event that settles earlier alerts (a resumed night audit finishing): they no longer need
// action, so they're marked read for everyone who has them.
export async function settleAlerts(
  tx: Pick<Database, 'update'>,
  where: { organizationId: string; kind: 'night_audit_stopped'; eventKeyPrefix: string },
): Promise<void> {
  await tx
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.organizationId, where.organizationId),
        eq(notifications.kind, where.kind),
        like(notifications.eventKey, `${where.eventKeyPrefix}%`),
        isNull(notifications.readAt),
      ),
    )
}
