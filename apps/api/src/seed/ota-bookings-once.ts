// Adds Stage 4 brick 5's demo (OTA bookings at Kora Victoria Island from Demo channels: a new one,
// one changed, one cancelled and one overbooked arrival under Needs attention) to a database seeded
// before it, without starting over:
//   node --env-file=../../.env src/seed/ota-bookings-once.ts   (from apps/api)
// Needs Victoria Island on Demo channels (run channels-once.ts first on an older database). Safe to
// run twice: a hotel that already has channel bookings is left as it is. Never in production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { channelConnections, channelEvents } from '../db/schema/channels.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedOtaBookings } from './ota-bookings.ts'
import { accessFor } from './reservations.ts'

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
      .select({ id: properties.id })
      .from(properties)
      .where(
        and(eq(properties.organizationId, org.id), eq(properties.name, 'Kora Victoria Island')),
      )
    if (!vi) throw new Error('The demo needs Kora Victoria Island')
    const [connection] = await db
      .select({ provider: channelConnections.provider, connected: channelConnections.connected })
      .from(channelConnections)
      .where(eq(channelConnections.propertyId, vi.id))
    if (connection?.provider !== 'demo' || !connection.connected) {
      throw new Error('Kora Victoria Island isn’t on Demo channels: run channels-once.ts first.')
    }
    const [already] = await db
      .select({ id: channelEvents.id })
      .from(channelEvents)
      .where(eq(channelEvents.propertyId, vi.id))
      .limit(1)
    if (already) {
      console.log('✓ Kora Victoria Island already has channel bookings. Nothing to add.')
      return
    }
    const [gm] = await db
      .select({
        userId: users.id,
        name: users.name,
        memberId: members.id,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(members.role, 'general_manager')))
      .orderBy(members.createdAt)
      .limit(1)
    if (!gm) throw new Error('The demo needs its GM')
    const lines = await db.transaction(async (tx) =>
      seedOtaBookings(tx, {
        vi: vi.id,
        access: await accessFor(
          tx,
          { organizationId: org.id, hotels: { vi: vi.id, ikeja: vi.id } },
          // The member found is a GM (filtered on the role above).
          { ...gm, role: 'general_manager' },
        ),
      }),
    )
    console.log('✓ OTA bookings loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
