// Adds Stage 5 brick 14's demo (Rosters & attendance on, Victoria Island's Rooms rostered and
// published, clock-in PINs, clock-ins from HR-VI-01 with one late and one corrected) to a database
// seeded before it, without starting over:
//   ALLOW_DEV_GUEST_DATA_KEY=true node --env-file=../../.env src/seed/rosters-once.ts   (from apps/api)
// Safe to run twice: a group that already has a roster is left as it is. Never in production.
import { createHash, randomBytes } from 'node:crypto'
import { type MemberRole, newId } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { devices, properties } from '../db/schema/tenancy.ts'
import { accessFor } from './reservations.ts'
import { seedRosters } from './rosters.ts'

const DEVICE = 'HR-VI-01'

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
    const person = async (name: string) => {
      const [found] = await db
        .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), eq(users.name, name)))
        .limit(1)
      if (!found) throw new Error(`The demo needs ${name}`)
      return { ...found, role: found.role as MemberRole }
    }
    const grace = await person('Grace Akpan')
    const yetunde = await person('Yetunde Ogunleye')
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const lines = await db.transaction(async (tx) => {
      const [rostered] = (
        await tx.execute<{ id: string }>(sql`select id from rosters
          where organization_id = ${org.id}::uuid limit 1`)
      ).rows
      if (rostered) return null
      let [device] = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.organizationId, org.id), eq(devices.name, DEVICE)))
      if (!device) {
        const id = newId()
        await tx.insert(devices).values({
          id,
          organizationId: org.id,
          propertyId: vi.id,
          name: DEVICE,
          kind: 'housekeeping',
          tokenHash: createHash('sha256')
            .update(randomBytes(32).toString('base64url'))
            .digest('hex'),
          lastSeenAt: new Date(),
        })
        device = { id }
      }
      return seedRosters(tx, {
        vi: vi.id,
        grace: { ...(await accessFor(tx, booking, grace)), propertyIds: [vi.id] },
        yetunde: {
          ...(await accessFor(tx, booking, yetunde)),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        deviceId: device.id,
        deviceName: DEVICE,
        businessDate: vi.businessDate,
      })
    })
    if (!lines) {
      console.log('✓ The rosters demo is already here. Nothing to add.')
      return
    }
    console.log('✓ Rosters and attendance loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
