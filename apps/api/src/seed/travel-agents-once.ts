// Adds Stage 4 brick 10's demo (Skyline Travel & Tours with Agent net and two bookings, Harmattan
// Holidays) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/travel-agents-once.ts   (from apps/api)
// Safe to run twice: a group that already has Skyline Travel & Tours is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { travelAgents } from '../db/schema/travel-agents.ts'
import { accessFor } from './reservations.ts'
import { seedTravelAgents } from './travel-agents.ts'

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
        .select({ id: properties.id, businessDate: properties.businessDate })
        .from(properties)
        .where(and(eq(properties.organizationId, org.id), eq(properties.name, name)))
      if (!row) throw new Error(`The demo needs ${name}`)
      return row
    }
    const vi = await hotel('Kora Victoria Island')
    const ikeja = await hotel('Kora Ikeja GRA')
    const [already] = await db
      .select({ id: travelAgents.id })
      .from(travelAgents)
      .where(
        and(
          eq(travelAgents.organizationId, org.id),
          eq(travelAgents.name, 'Skyline Travel & Tours'),
        ),
      )
      .limit(1)
    if (already) {
      console.log('✓ The travel agents demo is already here. Nothing to add.')
      return
    }
    const person = async (name: string) => {
      const [row] = await db
        .select({ userId: users.id, name: users.name, memberId: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), eq(users.name, name)))
        .limit(1)
      if (!row) throw new Error(`The demo needs ${name}`)
      return row
    }
    const tunde = await person('Tunde Bello')
    const chiamaka = await person('Chiamaka Eze')
    const booking = { organizationId: org.id, hotels: { vi: vi.id, ikeja: ikeja.id } }
    const lines = await db.transaction(async (tx) =>
      seedTravelAgents(tx, {
        organizationId: org.id,
        vi: vi.id,
        // The hotel's own business date (the night audit may have moved it past the calendar's).
        businessDate: vi.businessDate,
        tunde: await accessFor(tx, booking, { ...tunde, role: 'general_manager' }),
        chiamaka: await accessFor(tx, booking, { ...chiamaka, role: 'front_desk' }),
      }),
    )
    console.log('✓ Travel agents loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
