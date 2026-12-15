// Brings a database seeded before the opening checks (spec: stage-5-finance-home.md, "As built:
// accounting check") to what a fresh seed has, without starting over:
// - each company's open bills behind its trial balance's accounts payable, with no journal (the
//   trial balance posted them);
// - every business date since go-live with activity and no day close (Kora Victoria Island's D−6,
//   Mr Okonkwo's check-out and Acme's KHL-000118) closed by its usual closer and posted to the ledger
//   by the backfill;
// - Kora Abuja's and Kora Port Harcourt's main stores, holding their companies' opening stock.
// Then the city ledger, payables and stock agree with 1220, 2010 and 1310/1320 for every company,
// apart from what is recorded on the open business date.
//   node --env-file=../../.env src/seed/opening-checks-once.ts   (from apps/api)
// Safe to run twice: each part is skipped where it is already there. Never in production.
import { memberRoleSchema } from '@vento/shared'
import { and, eq, like } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { createDatabase } from '../db/client.ts'
import { members, organizations, users } from '../db/schema/auth.ts'
import { properties } from '../db/schema/tenancy.ts'
import { backfillLedger } from '../ledger/backfill.ts'
import type { Access } from '../tenancy/access.ts'
import { seedEarlierCloses } from './night-audit.ts'
import { addOpeningBillsBehindLedger } from './opening-bills.ts'
import { accessFor } from './reservations.ts'
import { seedHotelStores } from './stores.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

const HOTELS = {
  vi: 'Kora Victoria Island',
  ikeja: 'Kora Ikeja GRA',
  abuja: 'Kora Abuja',
  ph: 'Kora Port Harcourt',
} as const
type HotelKey = keyof typeof HOTELS

async function personAccess(
  tx: Tx,
  organizationId: string,
  hotelIds: Record<HotelKey, string>,
  where: { role?: string; email?: string },
): Promise<Access> {
  const [row] = await tx
    .select({
      userId: users.id,
      memberId: members.id,
      name: users.name,
      role: members.role,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, organizationId),
        where.role ? eq(members.role, where.role) : undefined,
        where.email ? like(users.email, `${where.email}@%`) : undefined,
      ),
    )
    .limit(1)
  if (!row) throw new Error(`The demo needs ${where.email ?? where.role}`)
  const access = await accessFor(
    tx,
    { organizationId, hotels: hotelIds },
    { ...row, role: memberRoleSchema.parse(row.role) },
  )
  return { ...access, allProperties: true, propertyIds: Object.values(hotelIds) }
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
    const rows = await db
      .select({
        id: properties.id,
        name: properties.name,
        entityId: properties.entityId,
        businessDate: properties.businessDate,
      })
      .from(properties)
      .where(eq(properties.organizationId, org.id))
    const hotel = (key: HotelKey) => {
      const found = rows.find((h) => h.name === HOTELS[key])
      if (!found) throw new Error(`The demo needs ${HOTELS[key]}`)
      return found
    }
    const keys = Object.keys(HOTELS) as HotelKey[]
    const hotelIds = Object.fromEntries(keys.map((k) => [k, hotel(k).id])) as Record<
      HotelKey,
      string
    >
    const entityOf = Object.fromEntries(keys.map((k) => [k, hotel(k).entityId])) as Record<
      HotelKey,
      string
    >
    const businessDate = hotel('vi').businessDate
    const result = await db.transaction(async (tx) => {
      const owner = await personAccess(tx, org.id, hotelIds, { role: 'owner' })
      const ibrahim = await personAccess(tx, org.id, hotelIds, { email: 'ibrahim' })
      const bills = await addOpeningBillsBehindLedger(tx, {
        businessDate,
        hotels: hotelIds,
        entityOf,
        owner,
      })
      const closed = await seedEarlierCloses(tx, {
        organizationId: org.id,
        before: businessDate,
        hotels: [
          { id: hotelIds.vi, closer: ibrahim, at: '01:10' },
          { id: hotelIds.ikeja, closer: owner, at: '00:48' },
          { id: hotelIds.abuja, closer: owner, at: '00:52' },
          { id: hotelIds.ph, closer: owner, at: '00:55' },
        ],
      })
      const posted = await backfillLedger(
        tx as unknown as Database,
        { organizationId: org.id },
        { force: true },
      )
      const stores = await seedHotelStores(tx, {
        hotels: { abuja: hotelIds.abuja, ph: hotelIds.ph },
        owner,
      })
      return { bills, closed, posted: posted.posted, stores }
    })
    if (
      !result.bills.added &&
      !result.bills.skipped.length &&
      !result.closed.length &&
      !result.posted &&
      !result.stores
    ) {
      console.log('✓ The opening checks are already in place. Nothing to change.')
      return
    }
    const names = new Map(rows.map((h) => [h.id, h.name]))
    console.log('✓ Opening checks brought in.\n')
    console.log(`  · Opening bills added behind accounts payable: ${result.bills.added}`)
    for (const why of result.bills.skipped) console.log(`  · Opening bills skipped for ${why}`)
    for (const entry of result.closed) {
      const [id, date] = entry.split(' ')
      console.log(`  · Closed ${names.get(id ?? '') ?? id} ${date}`)
    }
    console.log(`  · Night audit journals posted: ${result.posted}`)
    console.log(`  · Main stores added (Kora Abuja, Kora Port Harcourt): ${result.stores}`)
  } finally {
    await close()
  }
}

await main()
