// Adds Stage 4 brick 7's demo (Instagram in the guest inbox at Kora Victoria Island: Demo Instagram
// as @korahotels_vi, @tolu.travels's unread DM and @ngozi.eats's handled by Chiamaka) to a database
// seeded before it, without starting over:
//   node --env-file=../../.env src/seed/instagram-inbox-once.ts   (from apps/api)
// Needs Victoria Island's guest message settings (run guest-messages-once.ts first on an older
// database). Safe to run twice: a hotel that already has Instagram chats is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedInstagramInbox } from './instagram-inbox.ts'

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
    const [settings] = await db
      .select({ id: guestMessageSettings.id, account: guestMessageSettings.instagramAccountId })
      .from(guestMessageSettings)
      .where(eq(guestMessageSettings.propertyId, vi.id))
    if (!settings) {
      throw new Error(
        'Kora Victoria Island has no guest message settings: run guest-messages-once.ts first.',
      )
    }
    if (settings.account) {
      console.log('✓ Kora Victoria Island is on a real Instagram account. Nothing to add.')
      return
    }
    const [already] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.propertyId, vi.id), eq(conversations.channel, 'instagram')))
      .limit(1)
    if (already) {
      console.log('✓ Kora Victoria Island already has Instagram chats. Nothing to add.')
      return
    }
    const [chiamaka] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(users.name, 'Chiamaka Eze')))
      .limit(1)
    if (!chiamaka) throw new Error('The demo needs Chiamaka Eze')
    const lines = await db.transaction((tx) =>
      seedInstagramInbox(tx, {
        organizationId: org.id,
        vi: vi.id,
        chiamaka: {
          organizationId: org.id,
          userId: chiamaka.userId,
          memberId: chiamaka.memberId,
          userName: chiamaka.name,
        },
      }),
    )
    console.log('✓ Instagram chats loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
