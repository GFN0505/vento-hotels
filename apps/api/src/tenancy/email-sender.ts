// Every hotel's own email sender (decision 0049): "Kora Victoria Island
// <kora-victoria-island@ventohotels.com>". Chosen once, when the hotel is added, and never changed
// by a rename or a booking-site link, so the address guests and suppliers know stays put. Unique
// across every group: two hotels never share an address.
import { and, eq, like, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { properties } from '../db/schema/tenancy.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Reader = Pick<Database, 'select'>

// Role and shared addresses on the sending domain are never a hotel's (a hotel called "Support"
// becomes support-hotel). Migration 0099 holds the same list.
export const RESERVED_EMAIL_SENDERS: readonly string[] = [
  'no-reply',
  'noreply',
  'bookings',
  'postmaster',
  'abuse',
  'hostmaster',
  'webmaster',
  'mailer-daemon',
  'admin',
  'support',
  'info',
  'hello',
  'billing',
  'security',
  'root',
  'vento',
  'vento-hotels',
]

// "Kora Victoria Island" → "kora-victoria-island": a booking-site slug's shape, 3 to 50 long.
export function emailSenderFrom(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  const padded = base.length >= 3 ? base : `${base}-hotel`.replace(/^-/, '')
  return RESERVED_EMAIL_SENDERS.includes(padded) ? `${padded}-hotel` : padded
}

// The first of base, base-2, base-3… no hotel in any group has. `taken` holds the senders that
// start with base.
export function firstFreeSender(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  const stem = base.slice(0, 56).replace(/-+$/, '')
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`
}

// A free sender for a new hotel, inside its creating transaction. The lock makes two groups adding
// "Grand Hotel" at once take turns, so neither fails on the unique index; adding hotels is rare.
export async function chooseEmailSender(tx: Tx, name: string): Promise<string> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('properties.email_sender', 0))`,
  )
  const base = emailSenderFrom(name)
  // Across every group by design (the address is global); only the sender column is read.
  const rows = await tx
    .select({ sender: properties.emailSender })
    .from(properties)
    .where(like(properties.emailSender, `${base.slice(0, 56).replace(/-+$/, '')}%`))
  return firstFreeSender(base, new Set(rows.map((row) => row.sender)))
}

// The demo seed runs in one long transaction, so it never takes chooseEmailSender's lock: that
// would hold every hotel being added (browser tests sign groups up beside a seeding) for the whole
// seed. A seeded copy for tests takes the name plus its group's id, which no other hotel has; the
// dev database's one demo group takes the plain name, with nothing else adding hotels meanwhile.
export async function demoEmailSender(
  tx: Tx,
  name: string,
  organizationId: string,
  copy: boolean,
): Promise<string> {
  const base = emailSenderFrom(name)
  if (copy)
    return `${base.slice(0, 51).replace(/-+$/, '')}-${organizationId.slice(-8).toLowerCase()}`
  const rows = await tx
    .select({ sender: properties.emailSender })
    .from(properties)
    .where(like(properties.emailSender, `${base.slice(0, 56).replace(/-+$/, '')}%`))
  return firstFreeSender(base, new Set(rows.map((row) => row.sender)))
}

export type HotelSender = { name: string; emailSender: string; emailFromAddress: string | null }

// The hotel's name and sender for an email about it, read in this group only.
export async function hotelSender(
  db: Reader,
  organizationId: string,
  propertyId: string,
): Promise<HotelSender | null> {
  const [row] = await db
    .select({
      name: properties.name,
      emailSender: properties.emailSender,
      emailFromAddress: properties.emailFromAddress,
    })
    .from(properties)
    .where(and(eq(properties.organizationId, organizationId), eq(properties.id, propertyId)))
  return row ?? null
}

// What an email about one hotel carries: its name and its own address, on its own domain when
// the Vento team has set one (white-label).
export const fromHotel = (
  hotel: HotelSender,
): { fromName: string; fromLocalPart: string; fromAddress?: string } => ({
  fromName: hotel.name,
  fromLocalPart: hotel.emailSender,
  ...(hotel.emailFromAddress ? { fromAddress: hotel.emailFromAddress } : {}),
})
