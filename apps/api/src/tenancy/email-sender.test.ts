// Every hotel's own email sender (decision 0049): the naming rule, migration 0100's backfill, and
// new hotels across groups against the real test database.
import { readFileSync } from 'node:fs'
import type { Property } from '@vento/shared'
import { eq } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { properties } from '../db/schema/tenancy.ts'
import { createTestApp } from '../test/harness.ts'
import { emailSenderFrom, firstFreeSender, fromHotel } from './email-sender.ts'
import { type Kora, koraGroup } from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe('the sender rule', () => {
  it('slugs the hotel name', () => {
    expect(emailSenderFrom('Kora Victoria Island')).toBe('kora-victoria-island')
    expect(emailSenderFrom("  Mama Cass's Café & Suites ")).toBe('mama-cass-s-cafe-suites')
  })

  it('pads a short name and never takes a role address', () => {
    expect(emailSenderFrom('K')).toBe('k-hotel')
    expect(emailSenderFrom('No Reply')).toBe('no-reply-hotel')
    expect(emailSenderFrom('Support')).toBe('support-hotel')
  })

  it('puts the hotel’s own domain on its emails when the Vento team set one', () => {
    const hotel = { name: 'Kora Ikeja GRA', emailSender: 'kora-ikeja-gra', emailFromAddress: null }
    expect(fromHotel(hotel)).toEqual({
      fromName: 'Kora Ikeja GRA',
      fromLocalPart: 'kora-ikeja-gra',
    })
    expect(fromHotel({ ...hotel, emailFromAddress: 'ikeja@korahotels.com' })).toEqual({
      fromName: 'Kora Ikeja GRA',
      fromLocalPart: 'kora-ikeja-gra',
      fromAddress: 'ikeja@korahotels.com',
    })
  })

  it('adds -2, -3 when the sender is taken', () => {
    expect(firstFreeSender('grand', new Set())).toBe('grand')
    expect(firstFreeSender('grand', new Set(['grand']))).toBe('grand-2')
    expect(firstFreeSender('grand', new Set(['grand', 'grand-2', 'grand-3']))).toBe('grand-4')
  })
})

// Runs the migration's own backfill against temporary tables that shadow the real ones, in a
// transaction that is rolled back, so the shared test database is never touched.
async function backfill(
  hotels: { id: number; name: string; slug?: string }[],
): Promise<Record<number, string>> {
  const migration = readFileSync(
    new URL('../../drizzle/0100_hotel_email_sender.sql', import.meta.url),
    'utf8',
  )
  const block = migration.slice(migration.indexOf('DO $$'), migration.indexOf('END $$;') + 7)
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('begin')
    await client.query(
      'create temp table properties (id int, organization_id int, name text, created_at timestamptz, email_sender text)',
    )
    await client.query(
      'create temp table booking_sites (organization_id int, property_id int, slug text)',
    )
    for (const h of hotels) {
      await client.query(
        `insert into properties values ($1::int, 1, $2, now() + make_interval(secs => $1::int), null)`,
        [h.id, h.name],
      )
      if (h.slug) await client.query('insert into booking_sites values (1, $1, $2)', [h.id, h.slug])
    }
    await client.query(block)
    const { rows } = await client.query<{ id: number; email_sender: string }>(
      'select id, email_sender from properties',
    )
    return Object.fromEntries(rows.map((r) => [r.id, r.email_sender]))
  } finally {
    await client.query('rollback')
    await client.end()
  }
}

describe.skipIf(!url)('the backfill', () => {
  it('keeps a booking-site slug and slugs the name of a hotel without one', async () => {
    const senders = await backfill([
      { id: 1, name: 'Kora Victoria Island', slug: 'kora-vi' },
      { id: 2, name: 'Kora Ikeja' },
    ])
    expect(senders).toEqual({ 1: 'kora-vi', 2: 'kora-ikeja' })
  })

  it('adds -2, -3 on a collision, oldest hotel first, after the booking-site slugs', async () => {
    const senders = await backfill([
      { id: 1, name: 'Grand Hotel' },
      { id: 2, name: 'Grand Hotel' },
      { id: 3, name: 'Elsewhere', slug: 'grand-hotel' },
      { id: 4, name: 'Grand Hotel!' },
    ])
    expect(senders).toEqual({
      1: 'grand-hotel-2',
      2: 'grand-hotel-3',
      3: 'grand-hotel',
      4: 'grand-hotel-4',
    })
  })

  it('pads short names and keeps role addresses for Vento', async () => {
    const senders = await backfill([
      { id: 1, name: 'K' },
      { id: 2, name: 'No Reply' },
      { id: 3, name: 'Support', slug: 'support' },
    ])
    expect(senders).toEqual({ 1: 'k-hotel', 2: 'no-reply-hotel', 3: 'support-hotel' })
  })
})

describe.skipIf(!url)('new hotels', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let first: Kora
  let second: Kora
  const senderOf = async (id: string) => {
    const [row] = await t.db
      .select({ sender: properties.emailSender })
      .from(properties)
      .where(eq(properties.id, id))
    return row?.sender
  }

  beforeAll(async () => {
    first = await koraGroup(t)
    second = await koraGroup(t)
  })

  it('gives every hotel its own sender, unique across groups', async () => {
    const a = await senderOf(first.vi.id)
    const b = await senderOf(second.vi.id)
    expect(a).toMatch(/^kora-victoria-island(-\d+)?$/)
    expect(b).toMatch(/^kora-victoria-island-\d+$/)
    expect(a).not.toBe(b)
  })

  it('refuses a second hotel with the same sender in the database', async () => {
    const taken = (await senderOf(first.vi.id)) ?? ''
    await expect(
      t.db.update(properties).set({ emailSender: taken }).where(eq(properties.id, second.vi.id)),
    ).rejects.toMatchObject({ cause: expect.objectContaining({ code: '23505' }) })
  })

  it('keeps the sender when the hotel is renamed', async () => {
    const before = await senderOf(first.abuja.id)
    const current = await t.rpc<Property>(first.owner.cookie, 'properties/get', {
      id: first.abuja.id,
    })
    const renamed = await t.rpc<Property>(first.owner.cookie, 'properties/update', {
      id: first.abuja.id,
      version: current.data.version,
      name: 'Kora Abuja Central',
    })
    expect(renamed.status).toBe(200)
    expect(await senderOf(first.abuja.id)).toBe(before)
  })

  it('records the sender on the hotel’s audit event', async () => {
    const page = await t.rpc<{ items: { action: string; after: Record<string, unknown> }[] }>(
      first.owner.cookie,
      'audit/list',
      { entityType: 'property', entityId: first.vi.id },
    )
    const created = page.data.items.find((e) => e.action === 'property.created')
    expect(created?.after.emailSender).toBe(await senderOf(first.vi.id))
  })
})
