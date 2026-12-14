// Adds Stage 5 brick 3's demo (Halden short-paid by WHT with the certificate Awaited, Tunde's
// ₦73,500.00 credit note on KHL-000118 waiting for Kunle, Skyline Travel & Tours billed through its
// own corporate account) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/allocation-credit-notes-once.ts   (from apps/api)
// The migration already froze Acme's receipt as stored allocations. Safe to run twice: a group with
// Halden's GTBank transfer already imported is left as it is. Never in production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { statementLines } from '../db/schema/matching.ts'
import { properties } from '../db/schema/tenancy.ts'
import { HALDEN_NARRATION, seedAllocationCreditNotes } from './allocation-credit-notes.ts'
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
    const hotels = await db
      .select({ id: properties.id, name: properties.name, businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found
    }
    const vi = hotel('Kora Victoria Island')
    const ikeja = hotel('Kora Ikeja GRA')
    const ph = hotel('Kora Port Harcourt')
    const [halden] = await db
      .select({ id: corporateAccounts.id })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.organizationId, org.id),
          eq(corporateAccounts.name, 'Halden Oil Services'),
        ),
      )
    if (!halden) throw new Error('The demo needs Halden Oil Services')
    const [already] = await db
      .select({ id: statementLines.id })
      .from(statementLines)
      .where(
        and(
          eq(statementLines.organizationId, org.id),
          eq(statementLines.narration, HALDEN_NARRATION),
        ),
      )
      .limit(1)
    if (already) {
      console.log('✓ The allocation and credit notes demo is already here. Nothing to add.')
      return
    }
    const person = async (name: string) => {
      const [row] = await db
        .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), eq(users.name, name)))
        .limit(1)
      if (!row) throw new Error(`The demo needs ${name}`)
      return row
    }
    const kunle = await person('Kunle Ade')
    const tunde = await person('Tunde Bello')
    const booking = { organizationId: org.id, hotels: { vi: vi.id, ikeja: ikeja.id } }
    const lines = await db.transaction(async (tx) =>
      seedAllocationCreditNotes(tx, {
        organizationId: org.id,
        // Port Harcourt's own business date (the night audit may have moved it past the calendar's).
        businessDate: ph.businessDate,
        ph: ph.id,
        haldenId: halden.id,
        kunle: {
          ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        tunde: await accessFor(tx, booking, { ...tunde, role: 'general_manager' }),
      }),
    )
    console.log('✓ Allocation and credit notes loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
