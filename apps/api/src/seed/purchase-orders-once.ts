// Adds Stage 5 brick 10's demo (PO-VI-0001 to Bariga Fresh Fish Ltd, raised by Musa, approved by
// Tunde, sent, and part received with GRN-VI-0001) to a database seeded before it, without starting
// over:
//   node --env-file=../../.env src/seed/purchase-orders-once.ts   (from apps/api)
// Needs the stores demo (stores-once.ts) first. Safe to run twice: a group with a purchase order is
// left as it is. Never in production.
import type { MemberRole } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { S3StorageProvider } from '../providers/storage.ts'
import { seedPurchaseOrders, writeReceiptPhotos } from './purchase-orders.ts'
import { accessFor } from './reservations.ts'

// The demo PINs, as the seed sets them (demo.ts PEOPLE).
const PINS = { musa: '3164', tunde: '5072' } as const

// The private bucket for the delivery note photo, as pnpm db:seed finds it; none: the photo is left
// out (the receipt still shows, its link says storage is off).
async function privateBucket() {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET } = process.env
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_BUCKET) return undefined
  const storage = new S3StorageProvider({
    endpoint: S3_ENDPOINT,
    region: S3_REGION ?? 'us-east-1',
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    bucket: process.env.S3_PRIVATE_BUCKET ?? `${S3_BUCKET}-private`,
  })
  try {
    if ((process.env.DEPLOY_ENV ?? 'local') === 'local') {
      await storage.prepareLocalBucket({ cors: false })
    }
    return storage
  } catch {
    return undefined
  }
}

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
    const [ordered] = (
      await db.execute<{ id: string }>(sql`select id from purchase_orders
        where organization_id = ${org.id}::uuid limit 1`)
    ).rows
    if (ordered) {
      console.log('✓ The purchase order demo is already here. Nothing to add.')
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
    const person = async (local: string, name: string, role: MemberRole) => {
      const [found] = await db
        .select({ userId: users.id, memberId: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), sql`${users.email} like ${`${local}@%`}`))
      if (!found) throw new Error(`The demo needs ${name}`)
      return { ...found, name, role }
    }
    const musa = await person('musa', 'Musa Danladi', 'storekeeper')
    const tunde = await person('tunde', 'Tunde Bello', 'general_manager')
    const result = await db.transaction(async (tx) => {
      const booking = { organizationId: org.id, hotels: { vi, ikeja: hotel('Kora Ikeja GRA') } }
      return seedPurchaseOrders(tx, {
        vi,
        musa: { ...(await accessFor(tx, booking, musa)), propertyIds: [vi] },
        musaPin: PINS.musa,
        tunde: await accessFor(tx, booking, tunde),
        tundePin: PINS.tunde,
      })
    })
    await writeReceiptPhotos(await privateBucket(), result.photos)
    console.log('✓ Purchase orders loaded.\n')
    for (const line of result.lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
