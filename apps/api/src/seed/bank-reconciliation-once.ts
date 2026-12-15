// Adds Stage 5 brick 7's demo (Zenith ••••4471's money out matched and posted, its closing balance
// typed) to a database seeded before it, without starting over, and gives terminal and Paystack
// settlements already set aside their settlement journal:
//   node --env-file=../../.env src/seed/bank-reconciliation-once.ts   (from apps/api)
// Safe to run twice: a group whose Zenith account already has money out tied to Vento only gets its
// closing balance retyped if it no longer agrees, and a settlement with a journal is skipped. Never in production.
import { and, eq, sql } from 'drizzle-orm'
import { postSettlement } from '../bank/settlement.ts'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { statementLineSetAsides } from '../db/schema/matching.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { loadLines } from '../matching/pool.ts'
import { seedBankReconciliation, typeDemoClosing } from './bank-reconciliation.ts'
import { zenithAccount } from './matching.ts'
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
    const [hospitality] = await db
      .select({ id: entities.id })
      .from(entities)
      .where(and(eq(entities.organizationId, org.id), eq(entities.name, 'Kora Hospitality Ltd')))
    if (!hospitality) throw new Error('The demo needs Kora Hospitality Ltd')
    const [kunle] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(users.name, 'Kunle Ade')))
      .limit(1)
    if (!kunle) throw new Error('The demo needs Kunle Ade')
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const access = await db.transaction(async (tx) => ({
      ...(await accessFor(tx, booking, { ...kunle, role: 'finance' })),
      allProperties: true,
      propertyIds: hotels.map((h) => h.id),
    }))

    // Settlements set aside before this brick: their journal (Dr bank, Dr card fees, Cr clearing).
    const bare = await db
      .select()
      .from(statementLineSetAsides)
      .where(
        and(
          eq(statementLineSetAsides.organizationId, org.id),
          sql`${statementLineSetAsides.category} in ('terminal_settlement', 'paystack_settlement')`,
          sql`${statementLineSetAsides.journalId} is null`,
          sql`${statementLineSetAsides.releasedAt} is null`,
        ),
      )
    let posted = 0
    for (const aside of bare) {
      await db.transaction(async (tx) => {
        const [line] = await loadLines(tx, org.id, sql`l.id = ${aside.statementLineId}::uuid`)
        if (!line) return
        const journalId = await postSettlement(tx, access, line, {
          category: aside.category as 'terminal_settlement' | 'paystack_settlement',
          posTerminalId: aside.category === 'terminal_settlement' ? aside.posTerminalId : null,
          date: aside.settlementDate,
          propertyId: aside.propertyId,
        })
        if (!journalId) return
        await tx
          .update(statementLineSetAsides)
          .set({ journalId })
          .where(eq(statementLineSetAsides.id, aside.id))
        posted += 1
      })
    }
    console.log(
      `✓ Settlement journals: ${posted} posted, ${bare.length - posted} left as they were.`,
    )

    const zenith = await db.transaction((tx) => zenithAccount(tx, org.id))
    const [already] = (
      await db.execute<{ id: string }>(sql`select id from bank_line_links
        where organization_id = ${org.id}::uuid and bank_account_id = ${zenith}::uuid limit 1`)
    ).rows
    if (already) {
      // Brick 7's first cut typed the closing balance with the difference's signs the wrong way
      // round; retype it when it no longer leaves the month at ₦0.00.
      const [demoMonth] = (
        await db.execute<{
          month: string
        }>(sql`select max(month) as month from bank_statement_balances
          where bank_account_id = ${zenith}::uuid and source = 'typed'`)
      ).rows
      const month = demoMonth?.month ?? vi.businessDate.slice(0, 7)
      const typed = await db.transaction((tx) => typeDemoClosing(tx, org.id, access, zenith, month))
      console.log(
        typed
          ? '✓ The bank reconciliation demo is already here. Its closing balance is retyped.'
          : '✓ The bank reconciliation demo is already here. Nothing to add.',
      )
      return
    }
    const lines = await db.transaction(async (tx) =>
      seedBankReconciliation(tx, {
        organizationId: org.id,
        vi: vi.id,
        hospitalityId: hospitality.id,
        businessDate: vi.businessDate,
        kunle: access,
      }),
    )
    console.log('✓ Bank reconciliation loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
