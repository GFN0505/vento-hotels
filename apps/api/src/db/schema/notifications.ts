// Notifications (spec: docs/specs/stage-2-notifications.md): one row per recipient, written in the
// transaction of the event that causes it. Only `readAt` ever changes. The kinds and who gets them
// are registered in @vento/shared (NOTIFICATION_KINDS, NOTIFICATION_RULES).
import { sql } from 'drizzle-orm'
import {
  boolean,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { properties } from './tenancy.ts'

// Kept equal to NOTIFICATION_KINDS in @vento/shared (notifications.test.ts checks it).
export const notificationKindEnum = pgEnum('notification_kind', [
  'night_audit_finished',
  'night_audit_stopped',
  'room_sent_back',
  'work_order_reported',
  'room_discrepancy_found',
  'room_check_late',
  'exception_asked',
  'site_booking_received',
  'site_payment_received',
  'site_refund_due',
  'channels_failing',
  'channel_booking_received',
  'channel_overbooked',
  'channel_booking_needs_look',
  'assistant_cap_reached',
  'blacklisted_guest_booked',
  'transfer_said_paid',
])

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    memberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    kind: notificationKindEnum().notNull(),
    // The event it came from, so the same event never notifies the same person twice.
    eventKey: text().notNull(),
    // What the alert shows, snapshotted (validated by notificationSubjectSchema on write).
    subject: jsonb().notNull(),
    needsAction: boolean().notNull(),
    readAt: timestamp({ withTimezone: true, mode: 'date' }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'notifications_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    unique('notifications_event_unique').on(t.memberId, t.kind, t.eventKey),
    index().on(t.organizationId),
    // The bell's count and the list: one member's rows, newest first, unread ones quickly.
    index().on(t.memberId, t.createdAt),
    index('notifications_unread_idx').on(t.memberId, t.propertyId).where(sql`${t.readAt} is null`),
  ],
)
