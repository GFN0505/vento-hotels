// Brings a database seeded before every opening invoice named a hotel (owner, 15 Dec 2026; spec:
// stage-5-finance-home.md, "As built") to what a fresh seed has, without starting over: after
// migration 0081 (pnpm db:migrate) has given Kora PH Ltd's opening invoices Kora Port Harcourt, Acme
// Energy's two opening invoices with Kora Hospitality Ltd go to Kora Victoria Island
// (opening-invoice-hotels.ts). Then each hotel's Owed to us adds up to All hotels. Nothing in the
// ledger changes: the trial balance already holds them.
//   node --env-file=../../.env src/seed/opening-invoice-hotels-once.ts   (from apps/api)
// Safe to run twice: an invoice that has its hotel is left alone. Never in production.
import { eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { HOTELS, type HotelKey, personAccess } from './once.ts'
import { assignOpeningInvoiceHotels } from './opening-invoice-hotels.ts'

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
    const rows = await db
      .select({ id: properties.id, name: properties.name })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const keys = Object.keys(HOTELS) as HotelKey[]
    const hotelIds = Object.fromEntries(
      keys.map((k) => {
        const found = rows.find((h) => h.name === HOTELS[k])
        if (!found) throw new Error(`The demo needs ${HOTELS[k]}`)
        return [k, found.id]
      }),
    ) as Record<HotelKey, string>
    const result = await db.transaction(async (tx) => {
      const owner = await personAccess(tx, org.id, hotelIds, { role: 'owner' })
      return assignOpeningInvoiceHotels(tx, { organizationId: org.id, vi: hotelIds.vi, owner })
    })
    console.log(
      result.assigned.length
        ? '✓ Opening invoices given their hotels.\n'
        : '✓ Nothing to change: every opening invoice the seed added names a hotel.',
    )
    for (const a of result.assigned) console.log(`  · ${a.legacy} → ${a.hotel}`)
    for (const why of result.skipped) console.log(`  · Left without a hotel: ${why}`)
  } finally {
    await close()
  }
}

await main()
