// Adds Stage 4 brick 1's demo (Victoria Island and Ikeja on the booking site, their texts and
// photos, Ada Okafor's booking from the site) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/booking-site-once.ts   (from apps/api)
// Safe to run twice: a group whose Victoria Island already has a booking site is left as it is.
// Never in production.
import { eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { S3StorageProvider } from '../providers/storage.ts'
import { seedBookingSite, writeSitePhotos } from './booking-site.ts'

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
    const hotels = await db
      .select({ id: properties.id, name: properties.name, businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const vi = hotels.find((h) => h.name === 'Kora Victoria Island')
    const ikeja = hotels.find((h) => h.name === 'Kora Ikeja GRA')
    if (!vi || !ikeja) throw new Error('The demo needs Kora Victoria Island and Kora Ikeja GRA')
    const [existing] = await db
      .select({ id: bookingSites.id })
      .from(bookingSites)
      .where(eq(bookingSites.propertyId, vi.id))
    if (existing) {
      console.log('✓ The booking site is already there. Nothing to add.')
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
      seedBookingSite(tx, {
        organizationId: org.id,
        groupSlug: slug,
        hotels: { vi: vi.id, ikeja: ikeja.id },
        businessDate: vi.businessDate,
        actor: { organizationId: org.id, ...owner, userName: owner.name },
        withPhotos: Boolean(storage),
      }),
    )
    await writeSitePhotos(storage, result.files)
    console.log(
      `✓ Booking site loaded for Kora Victoria Island and Kora Ikeja${storage ? '' : ' (no photos: storage settings missing)'}.\n`,
    )
    for (const line of result.lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
