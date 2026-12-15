// Adds Stage 5 brick 11's demo (RQ-VI-0001 raised by Tunde, approved by Femi and issued by Musa;
// Ikeja's Main store and TR-VI-0001 received short by Adaeze) to a database seeded before it,
// without starting over:
//   node --env-file=../../.env src/seed/requisitions-once.ts   (from apps/api)
// Needs the stores demo (stores-once.ts) first. Safe to run twice: a group with a requisition or a
// transfer is left as it is. Never in production.
import type { MemberRole } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedRequisitions } from './requisitions.ts'
import { accessFor } from './reservations.ts'

// The demo PINs, as the seed sets them (demo.ts PEOPLE).
const PINS = { musa: '3164', femi: '7430', adaeze: '8391' } as const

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
    const [done] = (
      await db.execute<{ id: string }>(sql`
        select id from requisitions where organization_id = ${org.id}::uuid
        union all
        select id from stock_transfers where organization_id = ${org.id}::uuid
        limit 1`)
    ).rows
    if (done) {
      console.log('✓ The requisitions demo is already here. Nothing to add.')
      return
    }
    const [stocked] = (
      await db.execute<{ id: string }>(sql`select id from stores
        where organization_id = ${org.id}::uuid limit 1`)
    ).rows
    if (!stocked) throw new Error('Load the stores demo first: src/seed/stores-once.ts')
    const hotels = await db
      .select({ id: properties.id, name: properties.name })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found.id
    }
    const vi = hotel('Kora Victoria Island')
    const ikeja = hotel('Kora Ikeja GRA')
    const person = async (local: string, name: string, role: MemberRole) => {
      const [found] = await db
        .select({ userId: users.id, memberId: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), sql`${users.email} like ${`${local}@%`}`))
      if (!found) throw new Error(`The demo needs ${name}`)
      return { ...found, name, role }
    }
    const tunde = await person('tunde', 'Tunde Bello', 'general_manager')
    const femi = await person('femi', 'Femi Adeyemi', 'fnb_manager')
    const musa = await person('musa', 'Musa Danladi', 'storekeeper')
    const adaeze = await person('adaeze', 'Adaeze Okafor', 'owner')
    const result = await db.transaction(async (tx) => {
      const booking = { organizationId: org.id, hotels: { vi, ikeja } }
      return seedRequisitions(tx, {
        vi,
        ikeja,
        tunde: await accessFor(tx, booking, tunde),
        femi: await accessFor(tx, booking, femi),
        femiPin: PINS.femi,
        musa: { ...(await accessFor(tx, booking, musa)), propertyIds: [vi] },
        musaPin: PINS.musa,
        adaeze: {
          ...(await accessFor(tx, booking, adaeze)),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        adaezePin: PINS.adaeze,
      })
    })
    console.log('✓ Requisitions and transfers loaded.\n')
    for (const line of result.lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
