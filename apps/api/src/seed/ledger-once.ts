// Adds Stage 5 brick 1's demo (the three companies' charts, opening balances as of go-live, the
// month before locked, Kunle's accrual waiting for Adaeze) to a database seeded before it, without
// starting over:
//   node --env-file=../../.env src/seed/ledger-once.ts   (from apps/api)
// Safe to run twice: a group whose companies already have opening balances is left as it is. Never
// in production.
import { addDays } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { ledgerJournals } from '../db/schema/ledger.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { LIVE_DAYS_AGO } from './demo.ts'
import { seedLedger } from './ledger.ts'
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
    const [already] = await db
      .select({ id: ledgerJournals.id })
      .from(ledgerJournals)
      .where(and(eq(ledgerJournals.organizationId, org.id), eq(ledgerJournals.source, 'opening')))
      .limit(1)
    if (already) {
      console.log('✓ The ledger demo is already here. Nothing to add.')
      return
    }
    const company = async (name: string) => {
      const [row] = await db
        .select({ id: entities.id })
        .from(entities)
        .where(and(eq(entities.organizationId, org.id), eq(entities.name, name)))
      if (!row) throw new Error(`The demo needs ${name}`)
      return row.id
    }
    const hotels = await db
      .select({
        id: properties.id,
        name: properties.name,
        businessDate: properties.businessDate,
        liveSince: properties.liveSince,
      })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found
    }
    const vi = hotel('Kora Victoria Island')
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
    const kunle = await person('Kunle Ade')
    const adaeze = await person('Adaeze Okafor')
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    // One connection: everything read before the transaction opens.
    const companies = {
      hospitality: await company('Kora Hospitality Ltd'),
      abuja: await company('Kora Hotels Abuja Ltd'),
      ph: await company('Kora PH Ltd'),
    }
    const lines = await db.transaction(async (tx) =>
      seedLedger(tx, {
        // The hotel's own business date (the night audit may have moved it past the calendar's).
        businessDate: vi.businessDate,
        asOf: addDays(vi.liveSince ?? addDays(vi.businessDate, -LIVE_DAYS_AGO), -1),
        companies,
        hotels: {
          hospitality: vi.id,
          abuja: hotel('Kora Abuja').id,
          ph: hotel('Kora Port Harcourt').id,
        },
        kunle: {
          ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        adaezeMemberId: adaeze.memberId,
      }),
    )
    console.log('✓ Ledgers loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
