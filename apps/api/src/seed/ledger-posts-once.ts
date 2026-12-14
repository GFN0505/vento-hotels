// Adds Stage 5 brick 2's demo (every closed business date posted to its company's ledger, Laundry
// left unmapped at Kora Hospitality Ltd so Suspense shows) to a database seeded before it, without
// starting over:
//   node --env-file=../../.env src/seed/ledger-posts-once.ts   (from apps/api)
// Needs brick 1's ledgers (ledger-once.ts). Safe to run twice: dates already posted are skipped and
// Laundry is unmapped only on the first run. Never in production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { ledgerJournals } from '../db/schema/ledger.ts'
import { entities } from '../db/schema/tenancy.ts'
import { seedLedgerPosts } from './ledger.ts'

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
    const [opening] = await db
      .select({ id: ledgerJournals.id })
      .from(ledgerJournals)
      .where(and(eq(ledgerJournals.organizationId, org.id), eq(ledgerJournals.source, 'opening')))
      .limit(1)
    if (!opening) throw new Error('No ledgers here yet: run src/seed/ledger-once.ts first.')
    const [hospitality] = await db
      .select({ id: entities.id })
      .from(entities)
      .where(and(eq(entities.organizationId, org.id), eq(entities.name, 'Kora Hospitality Ltd')))
    if (!hospitality) throw new Error('The demo needs Kora Hospitality Ltd')
    const lines = await db.transaction((tx) =>
      seedLedgerPosts(tx, { organizationId: org.id, hospitality: hospitality.id }),
    )
    console.log('✓ Closed days posted to the ledgers.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
