// Guest profiles (Stage 4 brick 9, spec: docs/specs/stage-4-guest-profiles.md): dated notes on a
// profile, and the history of its blacklist. Both are group data (no hotel): every hotel of the
// group sees the same profile.
import { sql } from 'drizzle-orm'
import { check, foreignKey, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { archivedAt, id, timestamps } from '../columns.ts'
import { members, organizations } from './auth.ts'
import { guests } from './reservations.ts'

const organizationId = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

// Append-only, but an author may archive their own note (it is then hidden). Merging moves notes
// to the kept profile.
export const guestNotes = pgTable(
  'guest_notes',
  {
    id: id(),
    organizationId: organizationId(),
    guestId: uuid().notNull(),
    body: text().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    // A snapshot of the author's name.
    byName: text().notNull(),
    archivedAt: archivedAt(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'guest_notes_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.guestId, t.createdAt),
    index().on(t.byMemberId),
    check('guest_notes_body', sql`char_length(${t.body}) between 1 and 1000`),
  ],
)

export const blacklistActionEnum = pgEnum('blacklist_action', ['blacklisted', 'lifted'])

// Every blacklist and lift with its reason, never changed (trigger in the migration). A merged
// profile's events stay on it and are read through the kept profile's `mergedIntoId` links.
export const guestBlacklistEvents = pgTable(
  'guest_blacklist_events',
  {
    id: id(),
    organizationId: organizationId(),
    guestId: uuid().notNull(),
    action: blacklistActionEnum().notNull(),
    reason: text().notNull(),
    byMemberId: uuid()
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    byName: text().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'guest_blacklist_events_guest_fk',
      columns: [t.organizationId, t.guestId],
      foreignColumns: [guests.organizationId, guests.id],
    }).onDelete('restrict'),
    index().on(t.organizationId, t.guestId, t.createdAt),
    index().on(t.byMemberId),
    check('guest_blacklist_events_reason', sql`char_length(${t.reason}) between 5 and 500`),
  ],
)
