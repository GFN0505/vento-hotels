// Adds Stage 4 brick 6's demo (the guest inbox at Kora Victoria Island: Ada Okafor's unread chat,
// Mr Mensah's handled by Chiamaka, five quick replies and the follow-up template approved) to a
// database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/whatsapp-inbox-once.ts   (from apps/api)
// Needs Victoria Island on Demo WhatsApp (run guest-messages-once.ts first on an older database).
// Safe to run twice: a hotel that already has chats is left as it is. Never in production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { guestMessageSettings } from '../db/schema/guest-messages.ts'
import { conversations } from '../db/schema/inbox.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedWhatsAppInbox } from './whatsapp-inbox.ts'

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
      .select({ demo: guestMessageSettings.whatsappDemo })
      .from(guestMessageSettings)
      .where(eq(guestMessageSettings.propertyId, vi.id))
    if (!settings?.demo) {
      throw new Error(
        'Kora Victoria Island isn’t on Demo WhatsApp: run guest-messages-once.ts first.',
      )
    }
    const [already] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.propertyId, vi.id))
      .limit(1)
    if (already) {
      console.log('✓ Kora Victoria Island already has guest chats. Nothing to add.')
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
      seedWhatsAppInbox(tx, {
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
    console.log('✓ Guest inbox loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
