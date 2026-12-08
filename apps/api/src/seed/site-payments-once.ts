// Adds Stage 4 brick 2's demo (Victoria Island's site asking a 30% deposit, Ngozi Eze's paid site
// booking, Bayo Adeyemi's released one) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/site-payments-once.ts   (from apps/api)
// Needs brick 1's booking site (src/seed/booking-site-once.ts) and Demo Paystack (seeded since
// brick 11b). Safe to run twice: a site already asking for payment is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedSitePayments } from './site-payments.ts'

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
    const [vi] = await db
      .select({ id: properties.id, businessDate: properties.businessDate })
      .from(properties)
      .where(
        and(eq(properties.organizationId, org.id), eq(properties.name, 'Kora Victoria Island')),
      )
    if (!vi) throw new Error('The demo needs Kora Victoria Island')
    const [site] = await db
      .select({ payment: bookingSites.payment })
      .from(bookingSites)
      .where(eq(bookingSites.propertyId, vi.id))
    if (!site) throw new Error('No booking site yet: run src/seed/booking-site-once.ts first.')
    if (site.payment !== 'hotel') {
      console.log('✓ The site already asks for payment. Nothing to add.')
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
      seedSitePayments(tx, {
        organizationId: org.id,
        groupSlug: slug,
        vi: vi.id,
        businessDate: vi.businessDate,
        actor: { organizationId: org.id, ...owner, userName: owner.name },
      }),
    )
    console.log('✓ Site payments loaded for Kora Victoria Island.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
