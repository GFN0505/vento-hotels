// Adds Stage 5 brick 9's demo (Musa Danladi, storekeeper at Victoria Island; its five stores agreeing
// with the ledger, a kitchen count posted and a bar count waiting for Tunde) to a database seeded
// before it, without starting over:
//   node --env-file=../../.env src/seed/stores-once.ts   (from apps/api)
// Safe to run twice: a group with stores is left as it is. Never in production.
import { newId } from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { and, eq, like, sql } from 'drizzle-orm'
import { createDatabase } from '../db/client.ts'
import { accounts, members, organizations, users } from '../db/schema/auth.ts'
import { memberPins, memberProperties, properties } from '../db/schema/tenancy.ts'
import { makeOfflineKey } from '../devices/offline-key.ts'
import { accessFor } from './reservations.ts'
import { seedStores } from './stores.ts'

// Musa's demo PIN, as the seed sets it (demo.ts PEOPLE).
const MUSA = { name: 'Musa Danladi', email: 'musa', pin: '3164' } as const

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
    const [stocked] = (
      await db.execute<{ id: string }>(sql`select id from stores
        where organization_id = ${org.id}::uuid limit 1`)
    ).rows
    if (stocked) {
      console.log('✓ The stores demo is already here. Nothing to add.')
      return
    }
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
    const [owner] = await db
      .select({ email: users.email })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, org.id), eq(members.role, 'owner')))
      .limit(1)
    const domain = owner?.email.split('@')[1]
    if (!domain) throw new Error('The demo needs its owner')
    const passwordHash = await hashPassword(password)
    const pinHash = await hashPassword(MUSA.pin)
    const offlineKey = await makeOfflineKey(MUSA.pin)
    const lines = await db.transaction(async (tx) => {
      const email = `${MUSA.email}@${domain}`
      let [musa] = await tx
        .select({ userId: users.id, memberId: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, org.id), like(users.email, email)))
      if (!musa) {
        const userId = newId()
        const memberId = newId()
        await tx.insert(users).values({ id: userId, name: MUSA.name, email, emailVerified: true })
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
          role: 'storekeeper',
          allProperties: false,
        })
        await tx
          .insert(memberProperties)
          .values({ organizationId: org.id, memberId, propertyId: vi })
        await tx
          .insert(memberPins)
          .values({ organizationId: org.id, memberId, pinHash, offlineKey })
        musa = { userId, memberId }
      }
      const booking = { organizationId: org.id, hotels: { vi, ikeja: hotel('Kora Ikeja GRA') } }
      const access = {
        ...(await accessFor(tx, booking, {
          userId: musa.userId,
          memberId: musa.memberId,
          name: MUSA.name,
          role: 'storekeeper',
        })),
        propertyIds: [vi],
      }
      return seedStores(tx, { vi, musa: access, musaPin: MUSA.pin })
    })
    console.log(`✓ Stores loaded. Sign in as ${MUSA.email}@${domain} (PIN ${MUSA.pin}).\n`)
    for (const line of lines) console.log(`  · ${line}`)
  } finally {
    await close()
  }
}

await main()
