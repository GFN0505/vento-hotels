// Adds Stage 4 brick 3's demo (templates on at every hotel, Demo WhatsApp and a message log at
// Victoria Island) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/guest-messages-once.ts   (from apps/api)
// Best after the booking site and site payments one-offs (Ada Okafor and Ngozi Eze's bookings).
// Safe to run twice: a group that already has message templates is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { guestMessageTemplates } from '../db/schema/guest-messages.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedGuestMessages } from './guest-messages.ts'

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
    const [already] = await db
      .select({ id: guestMessageTemplates.id })
      .from(guestMessageTemplates)
      .where(eq(guestMessageTemplates.organizationId, org.id))
      .limit(1)
    if (already) {
      console.log('✓ Guest messages are already set up. Nothing to add.')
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
      seedGuestMessages(tx, {
        organizationId: org.id,
        vi: vi.id,
        actor: { organizationId: org.id, ...owner, userName: owner.name },
      }),
    )
    console.log('✓ Guest messages loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
