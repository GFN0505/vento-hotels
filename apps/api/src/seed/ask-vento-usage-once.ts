// Adds the Ask Vento usage demo (a month of Adaeze's, Tunde's and Kunle's questions) to a database
// seeded before it, without starting over:
//   node --env-file=../../.env src/seed/ask-vento-usage-once.ts   (from apps/api)
// Safe to run twice: a group with any Ask Vento question is left as it is. Never in production.
import { and, eq, like } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { seedAskVentoUsage } from './ask-vento-usage.ts'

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
    const memberOf = async (email: string) => {
      const [row] = await db
        .select({ id: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), like(users.email, `${email}@%`)))
      if (!row) throw new Error(`The demo needs ${email}`)
      return row.id
    }
    const people = {
      adaeze: await memberOf('adaeze'),
      tunde: await memberOf('tunde'),
      kunle: await memberOf('kunle'),
    }
    const lines = await db.transaction((tx) =>
      seedAskVentoUsage(tx, { organizationId: org.id, people }),
    )
    console.log('✓ Ask Vento usage history loaded for Kora Hotels Group.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
