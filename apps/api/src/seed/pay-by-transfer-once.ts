// Adds the pay-by-transfer demo (Kora Abuja's booking site asking the first night by transfer, two
// bookings waiting for theirs, one released) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/pay-by-transfer-once.ts   (from apps/api)
// Safe to run twice: a Kora Abuja that already has a booking site is left as it is. Never in
// production.
import { and, eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { S3StorageProvider } from '../providers/storage.ts'
import { writeSitePhotos } from './booking-site.ts'
import { seedPayByTransfer } from './pay-by-transfer.ts'

function storageFromEnv(): S3StorageProvider | undefined {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET } = process.env
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_BUCKET) return undefined
  return new S3StorageProvider({
    endpoint: S3_ENDPOINT,
    region: S3_REGION ?? 'us-east-1',
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    bucket: S3_BUCKET,
  })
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
    const [abuja] = await db
      .select({ id: properties.id, businessDate: properties.businessDate })
      .from(properties)
      .where(and(eq(properties.organizationId, org.id), eq(properties.name, 'Kora Abuja')))
    if (!abuja) throw new Error('The demo needs Kora Abuja')
    const [site] = await db
      .select({ id: bookingSites.id })
      .from(bookingSites)
      .where(eq(bookingSites.propertyId, abuja.id))
    if (site) {
      console.log('✓ Kora Abuja already has a booking site. Nothing to add.')
      return
    }
    const [owner] = await db
      .select({ userId: users.id, name: users.name, memberId: members.id })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.organizationId, org.id))
      .orderBy(members.createdAt)
      .limit(1)
    if (!owner) throw new Error('The demo needs its owner')
    const storage = storageFromEnv()
    const result = await db.transaction((tx) =>
      seedPayByTransfer(tx, {
        organizationId: org.id,
        groupSlug: slug,
        abuja: abuja.id,
        businessDate: abuja.businessDate,
        actor: { organizationId: org.id, ...owner, userName: owner.name },
        withPhotos: Boolean(storage),
      }),
    )
    await writeSitePhotos(storage, result.files)
    console.log('✓ Pay by transfer loaded for Kora Abuja.\n')
    for (const line of result.lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
