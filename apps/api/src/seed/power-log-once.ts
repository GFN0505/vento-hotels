// Adds brick 12's demo (Victoria Island's generators, a week of power and diesel readings, the
// target) to a database seeded before it, without starting over:
//   node --env-file=../../.env src/seed/power-log-once.ts   (from apps/api)
// Safe to run twice: a hotel that already has generators is left as it is. Never in production.
import { featuresOn } from '@vento/shared'
import { and, eq, like } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, effectiveRules } from '../tenancy/access.ts'
import { seedPowerLog } from './power-log.ts'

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
    const [vi] = await db
      .select({ id: properties.id, businessDate: properties.businessDate })
      .from(properties)
      .where(
        and(eq(properties.organizationId, org.id), eq(properties.name, 'Kora Victoria Island')),
      )
    if (!vi) throw new Error('The demo needs Kora Victoria Island')
    const accessOf = async (email: string): Promise<Access> => {
      const [row] = await db
        .select({ userId: users.id, name: users.name, memberId: members.id, role: members.role })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), like(users.email, `${email}@%`)))
      if (!row) throw new Error(`The demo needs ${email}`)
      return {
        organizationId: org.id,
        userId: row.userId,
        userName: row.name,
        memberId: row.memberId,
        role: row.role as Access['role'],
        allProperties: false,
        propertyIds: [vi.id],
        rules: await effectiveRules(db, org.id, row.role as Access['role']),
        features: featuresOn(new Map(), true),
        deviceId: null,
      }
    }
    const sani = await accessOf('sani')
    const tunde = await accessOf('tunde')
    const lines = await db.transaction((tx) =>
      seedPowerLog(tx, {
        organizationId: org.id,
        vi: vi.id,
        businessDate: vi.businessDate,
        sani,
        tunde,
      }),
    )
    console.log('✓ Power and diesel log loaded for Kora Victoria Island.\n')
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
