// Adds the booking-rules demo (decision 0056: Victoria Island's site working without Paystack, Kora
// Abuja's busy dates and a room reserved free) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/booking-rules-once.ts   (from apps/api)
// Run pay-by-transfer-once.ts first when Kora Abuja has no booking site yet. Safe to run twice.
// Never in production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedBookingRules } from './booking-rules.ts'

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
    const hotel = async (name: string) => {
      const [row] = await db
        .select({
          id: properties.id,
          businessDate: properties.businessDate,
          transferOn: bookingSites.transferOn,
        })
        .from(properties)
        .innerJoin(bookingSites, eq(bookingSites.propertyId, properties.id))
        .where(and(eq(properties.organizationId, org.id), eq(properties.name, name)))
      if (!row)
        throw new Error(`${name} has no booking site yet: run pay-by-transfer-once.ts first.`)
      return row
    }
    const [vi, abuja] = [await hotel('Kora Victoria Island'), await hotel('Kora Abuja')]
    if (vi.transferOn) {
      console.log('✓ The booking rules demo is already here. Nothing to add.')
      return
    }
    const [owner] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.organizationId, org.id))
      .orderBy(members.createdAt)
      .limit(1)
    if (!owner) throw new Error('The demo needs its owner')
    const lines = await db.transaction((tx) =>
      seedBookingRules(tx, {
        organizationId: org.id,
        groupSlug: slug,
        vi: vi.id,
        abuja: abuja.id,
        businessDate: abuja.businessDate,
        actor: { organizationId: org.id, ...owner, userName: owner.name },
      }),
    )
    console.log('✓ Booking rules loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
