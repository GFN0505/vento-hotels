// Adds Stage 5 brick 16's demo (Chiamaka's annual leave next week, approved; Tolu's unpaid day
// yesterday, approved) to a database seeded before it, without starting over:
//   ALLOW_DEV_GUEST_DATA_KEY=true node --env-file=../../.env src/seed/leave-once.ts   (from apps/api)
// Safe to run twice: a group that already has leave is left as it is. Never in production.
import type { MemberRole } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { seedLeave } from './leave.ts'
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
    const booking = {
      organizationId: org.id,
      hotels: { vi: vi.id, ikeja: hotel('Kora Ikeja GRA').id },
    }
    const grace = await person('Grace Akpan')
    const yetunde = await person('Yetunde Ogunleye')
    const tunde = await person('Tunde Bello')
    const lines = await db.transaction(async (tx) => {
      const [any] = (
        await tx.execute<{ id: string }>(sql`select id from leave_requests
          where organization_id = ${org.id}::uuid limit 1`)
      ).rows
      if (any) return null
      return seedLeave(tx, {
        vi: vi.id,
        grace: { ...(await accessFor(tx, booking, grace)), propertyIds: [vi.id] },
        yetunde: {
          ...(await accessFor(tx, booking, yetunde)),
          allProperties: true,
          propertyIds: hotels.map((h) => h.id),
        },
        tunde: { ...(await accessFor(tx, booking, tunde)), propertyIds: [vi.id] },
        businessDate: vi.businessDate,
      })
    })
    if (!lines) {
      console.log('✓ The leave demo is already here. Nothing to add.')
      return
    }
    console.log('✓ Leave loaded.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
