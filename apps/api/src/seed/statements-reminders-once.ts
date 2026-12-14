// Adds Stage 5 brick 4's demo (Kora Hospitality Ltd's Send reminders on, Acme's log with last
// month's statement Delivered and a reminder Failed) to a database seeded before it, without
// starting over:
//   node --env-file=../../.env src/seed/statements-reminders-once.ts   (from apps/api)
// Safe to run twice: a group whose Acme log already has a letter is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { cityLedgerMessages } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { accessFor } from './reservations.ts'
import { seedStatementsReminders } from './statements-reminders.ts'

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
    const hotels = await db
      .select({ id: properties.id, name: properties.name })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found
    }
    const [acme] = await db
      .select({ id: corporateAccounts.id })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.organizationId, org.id),
          eq(corporateAccounts.name, 'Acme Energy Ltd'),
        ),
      )
    const [hospitality] = await db
      .select({ id: entities.id })
      .from(entities)
      .where(and(eq(entities.organizationId, org.id), eq(entities.name, 'Kora Hospitality Ltd')))
    if (!acme || !hospitality) throw new Error('The demo needs Acme and Kora Hospitality Ltd')
    const [already] = await db
      .select({ id: cityLedgerMessages.id })
      .from(cityLedgerMessages)
      .where(
        and(
          eq(cityLedgerMessages.organizationId, org.id),
          eq(cityLedgerMessages.accountId, acme.id),
        ),
      )
      .limit(1)
    if (already) {
      console.log('✓ The statements and reminders demo is already here. Nothing to add.')
      return
    }
    const [kunle] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(users.name, 'Kunle Ade')))
      .limit(1)
    if (!kunle) throw new Error('The demo needs Kunle Ade')
    const booking = {
      organizationId: org.id,
      hotels: { vi: hotel('Kora Victoria Island').id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const lines = await db.transaction(async (tx) =>
      seedStatementsReminders(tx, {
        organizationId: org.id,
        hospitalityId: hospitality.id,
        acmeId: acme.id,
        kunle: {
          ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
      }),
    )
    console.log('✓ Statements and reminders loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
