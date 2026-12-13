// Adds Stage 4 brick 8's demo (the booking assistant on at Kora Victoria Island with the mock model,
// a WhatsApp chat answered with prices and a booking link, an Instagram discount ask handed over) to
// a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/booking-assistant-once.ts   (from apps/api)
// Needs Victoria Island's booking site, Demo WhatsApp and Demo Instagram (run the earlier *-once.ts
// scripts first on an older database). Safe to run twice: a hotel whose assistant is already set up
// is left as it is. Never in production; never calls Anthropic (the mock model answers).
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { assistantSettings } from '../db/schema/assistant.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedBookingAssistant } from './booking-assistant.ts'

async function main() {
  if (process.env.DEPLOY_ENV === 'production' || process.env.NODE_ENV === 'production') {
    throw new Error('The demo seed never runs in production')
  }
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set. Run with --env-file=../../.env')
  const slug = process.env.DEMO_SLUG ?? 'kora-hotels-group'
  const { db, close } = createDatabase(url, { max: 2 })
  try {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
    if (!org) throw new Error(`No ${slug} here yet: run pnpm db:seed instead.`)
    const [vi] = await db
      .select({ id: properties.id })
      .from(properties)
      .where(
        and(eq(properties.organizationId, org.id), eq(properties.name, 'Kora Victoria Island')),
      )
    if (!vi) throw new Error('The demo needs Kora Victoria Island')
    const [already] = await db
      .select({ id: assistantSettings.id })
      .from(assistantSettings)
      .where(eq(assistantSettings.propertyId, vi.id))
    if (already) {
      console.log('✓ Kora Victoria Island’s booking assistant is already set up. Nothing to add.')
      return
    }
    const [tunde] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(users.name, 'Tunde Bello')))
      .limit(1)
    if (!tunde) throw new Error('The demo needs Tunde Bello')
    const lines = await seedBookingAssistant(db, {
      organizationId: org.id,
      vi: vi.id,
      tunde: {
        organizationId: org.id,
        userId: tunde.userId,
        memberId: tunde.memberId,
        userName: tunde.name,
      },
    })
    console.log('✓ Booking assistant loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
