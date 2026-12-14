// Adds Stage 5 brick 6's demo (Bariga Fresh Fish Ltd and Mainland Diesel Supply Ltd, three bills at
// Victoria Island and its petty cash) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/suppliers-bills-once.ts   (from apps/api)
// Safe to run twice: a group that already has Bariga Fresh Fish Ltd is left as it is. Never in
// production.
import { addDays } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { suppliers } from '../db/schema/payables.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { LIVE_DAYS_AGO } from './demo.ts'
import { accessFor } from './reservations.ts'
import { seedSuppliersBills } from './suppliers-bills.ts'

async function main() {
  if (process.env.DEPLOY_ENV === 'production' || process.env.NODE_ENV === 'production') {
    throw new Error('The demo seed never runs in production')
  }
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set. Run with --env-file=../../.env')
  const slug = process.env.DEMO_SLUG ?? 'kora-hotels-group'
  const { db, close } = createDatabase(url, { max: 1 })
  try {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
    if (!org) throw new Error(`No ${slug} here yet: run pnpm db:seed instead.`)
    const [already] = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.organizationId, org.id), eq(suppliers.name, 'Bariga Fresh Fish Ltd')))
      .limit(1)
    if (already) {
      console.log('✓ The suppliers and bills demo is already here. Nothing to add.')
      return
    }
    const hotels = await db
      .select({
        id: properties.id,
        name: properties.name,
        businessDate: properties.businessDate,
        liveSince: properties.liveSince,
      })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found
    }
    const vi = hotel('Kora Victoria Island')
    const [hospitality] = await db
      .select({ id: entities.id })
      .from(entities)
      .where(and(eq(entities.organizationId, org.id), eq(entities.name, 'Kora Hospitality Ltd')))
    if (!hospitality) throw new Error('The demo needs Kora Hospitality Ltd')
    const person = async (name: string) => {
      const [found] = await db
        .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), eq(users.name, name)))
        .limit(1)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found
    }
    const kunle = await person('Kunle Ade')
    const tunde = await person('Tunde Bello')
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const lines = await db.transaction(async (tx) =>
      seedSuppliersBills(tx, {
        vi: vi.id,
        hospitalityId: hospitality.id,
        businessDate: vi.businessDate,
        // The day before go-live: the ledger's opening month is open from there (ledger-once.ts).
        since: addDays(vi.liveSince ?? addDays(vi.businessDate, -LIVE_DAYS_AGO), -1),
        kunle: {
          ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        tunde: await accessFor(tx, booking, { ...tunde, role: 'general_manager' }),
      }),
    )
    console.log('✓ Suppliers, bills and petty cash loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
