// The Vento admin's own tables (decision 0050): Vento staff, their invitations, the platform
// activity trail, read-only support views and group suspensions (decision 0052). Platform-level by
// design: hotels never write them; only a suspension is read on the hotel side, to refuse it.
import { sql } from 'drizzle-orm'
import {
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns.ts'
import { organizations, users } from './auth.ts'
import { properties } from './tenancy.ts'

const timestamptz = () => timestamp({ withTimezone: true, mode: 'date' })

export const staffStatusEnum = pgEnum('staff_status', ['active', 'removed'])
export const staffInvitationStatusEnum = pgEnum('staff_invitation_status', [
  'pending',
  'accepted',
  'expired',
  'withdrawn',
])
export const supportViewEndEnum = pgEnum('support_view_end', [
  'left',
  'expired',
  'replaced',
  'signed_out',
  'removed',
])

export const staffAccounts = pgTable(
  'staff_accounts',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    email: text().notNull(),
    status: staffStatusEnum().notNull().default('active'),
    // Null for the first staff member, bootstrapped from the command line.
    invitedBy: uuid(),
    joinedAt: timestamptz().notNull().defaultNow(),
    removedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [uniqueIndex('staff_accounts_user_unique').on(t.userId)],
)

export const staffInvitations = pgTable(
  'staff_invitations',
  {
    id: id(),
    email: text().notNull(),
    name: text().notNull(),
    // SHA-256 of the link's token; the token itself is only in the email (or the command's output).
    tokenHash: text().notNull(),
    invitedBy: uuid(),
    status: staffInvitationStatusEnum().notNull().default('pending'),
    expiresAt: timestamptz().notNull(),
    acceptedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('staff_invitations_token_unique').on(t.tokenHash),
    index('staff_invitations_open_index').on(t.email).where(sql`${t.status} = 'pending'`),
  ],
)

// Append-only (trigger in the migration): who at Vento did what, when, to which group, and why.
export const platformActivity = pgTable(
  'platform_activity',
  {
    id: id(),
    // Null only for the bootstrap ("Vento (setup)").
    staffId: uuid(),
    staffName: text().notNull(),
    action: text().notNull(),
    organizationId: uuid().references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().references(() => properties.id, { onDelete: 'restrict' }),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.createdAt.desc()),
    index().on(t.organizationId, t.createdAt.desc()).where(sql`${t.organizationId} is not null`),
  ],
)

export const supportViews = pgTable(
  'support_views',
  {
    id: id(),
    staffId: uuid()
      .notNull()
      .references(() => staffAccounts.id, { onDelete: 'restrict' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid()
      .notNull()
      .references(() => properties.id, { onDelete: 'restrict' }),
    reason: text().notNull(),
    openedAt: timestamptz().notNull().defaultNow(),
    endsAt: timestamptz().notNull(),
    closedAt: timestamptz(),
    closedHow: supportViewEndEnum(),
    ...timestamps,
  },
  (t) => [index('support_views_open_index').on(t.staffId).where(sql`${t.closedAt} is null`)],
)

// A suspended group (decision 0052): one row while suspended, deleted on reactivation. Its history
// is in the group's audit log and the platform activity trail.
export const groupSuspensions = pgTable('group_suspensions', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'restrict' }),
  suspendedAt: timestamptz().notNull().defaultNow(),
  reason: text().notNull(),
  staffId: uuid()
    .notNull()
    .references(() => staffAccounts.id, { onDelete: 'restrict' }),
  staffName: text().notNull(),
  ...timestamps,
})
