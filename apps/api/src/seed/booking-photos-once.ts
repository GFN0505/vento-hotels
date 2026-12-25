// Puts real demo photos on the demo group's booking sites in a database seeded before there were any
// (they replace the coloured stand-ins), without starting over:
//   node --env-file=../../.env src/seed/booking-photos-once.ts   (from apps/api)
// Skips a hotel whose room types already have more than one photo. Never in production.
import { eq } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { organizations } from '../db/schema/auth.ts'
import { bookingSiteRoomTypes, bookingSites } from '../db/schema/booking-site.ts'
import { properties } from '../db/schema/tenancy.ts'
import { S3StorageProvider } from '../providers/storage.ts'
import { type SitePhotoFile, seedPhotos, writeSitePhotos } from './booking-site.ts'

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
    const storage = storageFromEnv()
    if (!storage) throw new Error('Storage settings missing: run pnpm db:up and fill .env')
    const sites = await db
      .select({ propertyId: bookingSites.propertyId, name: properties.name })
      .from(bookingSites)
      .innerJoin(properties, eq(properties.id, bookingSites.propertyId))
      .where(eq(bookingSites.organizationId, org.id))
    for (const site of sites) {
      const rows = await db
        .select({ photos: bookingSiteRoomTypes.photos })
        .from(bookingSiteRoomTypes)
        .where(eq(bookingSiteRoomTypes.propertyId, site.propertyId))
      if (rows.some((row) => row.photos.length > 1)) {
        console.log(`✓ ${site.name} already has its photos.`)
        continue
      }
      const files: SitePhotoFile[] = []
      await db.transaction((tx) =>
        seedPhotos(tx, { organizationId: org.id, propertyId: site.propertyId }, files),
      )
      await writeSitePhotos(storage, files)
      console.log(`✓ Photos added to ${site.name}'s booking site.`)
    }
  } finally {
    await close()
  }
}

await main()
