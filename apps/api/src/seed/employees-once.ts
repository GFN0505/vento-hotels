// Adds Stage 5 brick 12's demo (Yetunde Ogunleye, the group's HR member; 25 employees at Victoria
// Island with pay and tax to October; Peter's bank change on Adaeze's report) to a database seeded
// before it, without starting over:
//   node --env-file=../../.env src/seed/employees-once.ts   (from apps/api)
// Safe to run twice: Yetunde is added only if she is missing, and a group with employees is left as
// it is. Never in production.
import { newId } from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { and, eq, like, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { accounts, members, organizations, users } from '../db/schema/auth.ts'
import { entities, memberPins, properties } from '../db/schema/tenancy.ts'
import { makeOfflineKey } from '../devices/offline-key.ts'
import { seedEmployees } from './employees.ts'
import { accessFor } from './reservations.ts'

// Yetunde's demo PIN, as the seed sets it (demo.ts PEOPLE).
const YETUNDE = { name: 'Yetunde Ogunleye', email: 'yetunde', pin: '5814' } as const
const LINKED = [
  'tunde',
  'chiamaka',
  'ibrahim',
  'blessing',
  'peter',
  'grace',
  'sani',
  'emeka',
  'halima',
  'femi',
  'musa',
]

async function main() {
  if (process.env.DEPLOY_ENV === 'production' || process.env.NODE_ENV === 'production') {
    throw new Error('The demo seed never runs in production')
  }
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set. Run with --env-file=../../.env')
  const password = process.env.DEMO_PASSWORD
  if (!password) throw new Error('DEMO_PASSWORD is not set. Copy it from .env.example into .env.')
  const slug = process.env.DEMO_SLUG ?? 'kora-hotels-group'
  const { db, close } = createDatabase(url, { max: 1 })
  try {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
    if (!org) throw new Error(`No ${slug} here yet: run pnpm db:seed instead.`)
    const [owner] = await db
      .select({ email: users.email })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(members.role, 'owner')))
      .limit(1)
    const domain = owner?.email.split('@')[1]
    if (!domain) throw new Error('The demo needs its owner')
    const hotels = await db
      .select({ id: properties.id, name: properties.name, businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (name: string) => {
      const found = hotels.find((h) => h.name === name)
      if (!found) throw new Error(`The demo needs ${name}`)
      return found.id
    }
    const vi = hotel('Kora Victoria Island')
    const viDate = hotels.find((h) => h.id === vi)?.businessDate ?? ''
    const [company] = await db
      .select({ id: entities.id })
      .from(entities)
      .where(and(eq(entities.organizationId, org.id), eq(entities.name, 'Kora Hospitality Ltd')))
    if (!company) throw new Error('The demo needs Kora Hospitality Ltd')
    const passwordHash = await hashPassword(password)
    const pinHash = await hashPassword(YETUNDE.pin)
    const offlineKey = await makeOfflineKey(YETUNDE.pin)
    const result = await db.transaction(async (tx) => {
      const email = `${YETUNDE.email}@${domain}`
      let [yetunde] = await tx
        .select({ userId: users.id, memberId: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), like(users.email, email)))
      const added = !yetunde
      if (!yetunde) {
        const userId = newId()
        const memberId = newId()
        await tx
          .insert(users)
          .values({ id: userId, name: YETUNDE.name, email, emailVerified: true })
        await tx.insert(accounts).values({
          id: newId(),
          userId,
          providerId: 'credential',
          accountId: userId,
          password: passwordHash,
        })
        await tx.insert(members).values({
          id: memberId,
          organizationId: org.id,
          userId,
          role: 'hr',
          allProperties: true,
        })
        await tx
          .insert(memberPins)
          .values({ organizationId: org.id, memberId, pinHash, offlineKey })
        yetunde = { userId, memberId }
      }
      const [staffed] = (
        await tx.execute<{ id: string }>(sql`select id from employees
          where organization_id = ${org.id}::uuid limit 1`)
      ).rows
      if (staffed) return { added, lines: null }
      const linked = await tx
        .select({ memberId: members.id, email: users.email })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.organizationId, org.id))
      const booking = { organizationId: org.id, hotels: { vi, ikeja: hotel('Kora Ikeja GRA') } }
      const access = {
        ...(await accessFor(tx, booking, {
          userId: yetunde.userId,
          memberId: yetunde.memberId,
          name: YETUNDE.name,
          role: 'hr',
        })),
        allProperties: true,
        propertyIds: hotels.map((h) => h.id),
      }
      const seeded = await seedEmployees(tx, {
        vi,
        entityId: company.id,
        yetunde: access,
        members: Object.fromEntries(
          linked
            .map((m) => [m.email.split('@')[0] ?? '', m.memberId] as const)
            .filter(([local]) => LINKED.includes(local)),
        ),
        taxYear: Number(viDate.slice(0, 4)),
      })
      return { added, lines: seeded.lines }
    })
    if (result.added) {
      console.log(`✓ Added ${YETUNDE.name}: ${YETUNDE.email}@${domain} (PIN ${YETUNDE.pin}).`)
    }
    if (!result.lines) {
      console.log('✓ The employees demo is already here. Nothing to add.')
      return
    }
    console.log('✓ Employees loaded.\n')
    for (const line of result.lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
