// Adds Stage 5 brick 8's demo (Kora Hospitality Ltd's November VAT, before go-live, filed, paid from
// Zenith ••••4471 and matched; the closing balance retyped) to a database seeded before it, without
// starting over:
//   node --env-file=../../.env src/seed/tax-returns-once.ts   (from apps/api)
// Safe to run twice: a group with a filed return is left as it is. Never in production.
import { and, eq, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { accessFor } from './reservations.ts'
import { seedTaxReturns } from './tax-returns.ts'

// Kunle's demo PIN, as the seed sets it (demo.ts PEOPLE).
const KUNLE_PIN = '2671'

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
    const [filed] = (
      await db.execute<{ id: string }>(sql`select id from tax_returns
        where organization_id = ${org.id}::uuid limit 1`)
    ).rows
    if (filed) {
      console.log('✓ The tax returns demo is already here. Nothing to add.')
      return
    }
    const hotels = await db
      .select({ id: properties.id, name: properties.name, businessDate: properties.businessDate })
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
    const [kunle] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(users.name, 'Kunle Ade')))
      .limit(1)
    if (!kunle) throw new Error('The demo needs Kunle Ade')
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const lines = await db.transaction(async (tx) => {
      const access = {
        ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
        allProperties: true,
        propertyIds: hotels.map((h) => h.id),
      }
      return seedTaxReturns(tx, {
        organizationId: org.id,
        vi: vi.id,
        hospitalityId: hospitality.id,
        businessDate: vi.businessDate,
        kunle: access,
        kunlePin: KUNLE_PIN,
      })
    })
    console.log('✓ Tax returns loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
