// Past figures (spec: docs/specs/stage-6-past-figures.md): one row per hotel per business date
// before its go-live, from the old system through the past_figures import, read by Analytics as a
// day close without channels or on the books. Net naira. Undo deletes a job's rows (within 24
// hours, as every import); nothing else writes here.
import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, pgTable, unique, uuid } from 'drizzle-orm/pg-core'
import { amount, calendarDate, currency, id, timestamps } from '../columns.ts'
import { organizations } from './auth.ts'
import { importJobs } from './matching.ts'
import { properties } from './tenancy.ts'

export const pastFigures = pgTable(
  'past_figures',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    propertyId: uuid().notNull(),
    businessDate: calendarDate().notNull(),
    roomsAvailable: integer().notNull(),
    roomsOccupied: integer().notNull(),
    roomRevenue: amount().notNull(),
    foodDrinkRevenue: amount().notNull(),
    otherRevenue: amount().notNull(),
    currency: currency(),
    // The import that brought it; null for the demo seed's rows.
    importJobId: uuid().references(() => importJobs.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId, t.propertyId, t.businessDate),
    index().on(t.importJobId),
    unique('past_figures_one_per_date').on(t.propertyId, t.businessDate),
    foreignKey({
      name: 'past_figures_property_fk',
      columns: [t.organizationId, t.propertyId],
      foreignColumns: [properties.organizationId, properties.id],
    }).onDelete('restrict'),
    check('past_figures_currency', sql`${t.currency} = 'NGN'`),
    check(
      'past_figures_rooms',
      sql`${t.roomsAvailable} >= 0 and ${t.roomsOccupied} >= 0 and ${t.roomsOccupied} <= ${t.roomsAvailable}`,
    ),
    check(
      'past_figures_amounts',
      sql`${t.roomRevenue} >= 0 and ${t.foodDrinkRevenue} >= 0 and ${t.otherRevenue} >= 0`,
    ),
  ],
)
