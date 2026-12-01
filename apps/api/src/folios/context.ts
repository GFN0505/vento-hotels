// What every folio, payment, deposit and check-out procedure shares: the feature switch and the
// permission, the money frame (one transaction, the command's key lock, the replay of an earlier
// result), and the locks in the order of reservations/locks.ts: the hotel FOR SHARE (2), the
// reservation row FOR UPDATE (2b: one money change per booking at a time), the taker's cashier
// shift FOR SHARE (2c, payments only), then the stay's folio rows FOR UPDATE in id order (2d).
import { createHash } from 'node:crypto'
import { FOLIO_READERS, type FolioLetter } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { folioCommands, folios } from '../db/schema/folios.ts'
import { guests } from '../db/schema/reservations.ts'
import { stayHotel } from '../reservations/assign/assign.ts'
import { type Loaded, loadForChange, type StayRow } from '../reservations/change/load.ts'
import { type BookingHotel, holdBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { idempotencyConflict, noPermission, READ_ONLY } from './errors.ts'

export type Reader = Pick<Database, 'select' | 'execute'>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
// The database, or a transaction (the demo seed runs commands inside its own; each is a savepoint).
export type MoneyDb = Pick<Database, 'transaction' | 'select' | 'execute'>
export type FolioRow = typeof folios.$inferSelect

export function requireFolioRead(access: Access): void {
  requireFeature(access, 'front_desk')
  if (!FOLIO_READERS.some((permission) => can(access, permission))) throw noPermission(READ_ONLY)
}

export function requireMoney(
  access: Access,
  permission: Parameters<typeof can>[1],
  message: string,
) {
  requireFeature(access, 'front_desk')
  if (!can(access, permission)) throw noPermission(message)
}

export function hashOf(input: Record<string, unknown>): string {
  const { idempotencyKey: _key, occurredAt: _at, ...rest } = input
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

async function receipt(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select({
      kind: folioCommands.kind,
      hash: folioCommands.requestHash,
      result: folioCommands.result,
    })
    .from(folioCommands)
    .where(
      and(
        eq(folioCommands.organizationId, access.organizationId),
        eq(folioCommands.idempotencyKey, key),
      ),
    )
  return row
}

// One money command: the key lock (twins of one request queue here, so the second finds the first's
// receipt), the replay check, the work, and the receipt in the same transaction. The work returns
// what to keep (ids); the caller builds the view from it after the transaction.
const DEVICE_IDS = new Set(['payments_pkey', 'folio_postings_pkey'])

export async function inMoneyTransaction<T extends Record<string, unknown>>(
  db: MoneyDb,
  access: Access,
  command: { key: string; kind: string; hash: string },
  work: (tx: Tx) => Promise<{ propertyId: string; result: T }>,
): Promise<T> {
  const replay = (row: Awaited<ReturnType<typeof receipt>>) => {
    if (!row) return null
    if (row.kind !== command.kind || row.hash !== command.hash) throw idempotencyConflict()
    return row.result as T
  }
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`money:${access.organizationId}:${command.key}`}, 0))`,
      )
      const done = replay(await receipt(tx, access, command.key))
      if (done) return done
      const { propertyId, result } = await work(tx)
      await tx.insert(folioCommands).values({
        organizationId: access.organizationId,
        propertyId,
        idempotencyKey: command.key,
        kind: command.kind,
        requestHash: command.hash,
        result,
        byMemberId: access.memberId,
      })
      return result
    })
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === 'folio_commands_key_unique') {
      const done = replay(await receipt(db, access, command.key))
      if (done) return done
    }
    // A payment or posting id the device made twice, under another key: already saved.
    if (isUniqueViolation(error) && DEVICE_IDS.has(violatedConstraint(error) ?? '')) {
      throw idempotencyConflict()
    }
    throw error
  }
}

export type MoneyStay = { hotel: BookingHotel; loaded: Loaded; stay: StayRow }

// Steps 2 and 2b for a stay: the hotel FOR SHARE (not archived, its business date can't roll), then
// the reservation row FOR UPDATE.
export async function holdStay(tx: Tx, access: Access, stayId: string): Promise<MoneyStay> {
  const where = await stayHotel(tx, access, stayId)
  const hotel = await holdBookingHotel(tx, access, where.propertyId)
  const loaded = await loadForChange(tx, access, where.reservationId, true)
  const stay = loaded.stays.find((s) => s.id === stayId)
  if (!stay) throw new Error('stay vanished under its reservation lock')
  // A group room's guest is its own, not the group's contact (brick 14); "Name to come" rooms go by
  // the group's name.
  if (loaded.reservation.groupName) {
    const [guest] = stay.nameToCome
      ? [{ firstName: loaded.reservation.groupName, lastName: '', nationality: 'NG' }]
      : await tx
          .select({
            firstName: guests.firstName,
            lastName: guests.lastName,
            nationality: guests.nationality,
          })
          .from(guests)
          .where(eq(guests.id, stay.guestId))
    if (guest) return { hotel, loaded: { ...loaded, guest }, stay }
  }
  return { hotel, loaded, stay }
}

// Step 2d: the stay's folios FOR UPDATE in id order.
export async function lockFolios(tx: Tx, stayId: string): Promise<FolioRow[]> {
  return tx
    .select()
    .from(folios)
    .where(eq(folios.stayId, stayId))
    .orderBy(asc(folios.id))
    .for('update')
}

// A group's master folio (brick 14, decision 0038): Folio M of the reservation, FOR UPDATE. The
// caller holds the reservation row (2b), which is the whole group, so taking it after the stay's own
// folios keeps the lock order.
export async function masterFolioOf(tx: Tx, reservationId: string): Promise<FolioRow | null> {
  const [row] = await tx
    .select()
    .from(folios)
    .where(and(eq(folios.reservationId, reservationId), eq(folios.letter, 'M')))
    .for('update')
  return row ?? null
}

// A stay's own folios: everything but its group's master folio, which sits on the group's first stay.
export const ownFolios = <T extends { letter: string }>(rows: readonly T[]): T[] =>
  rows.filter((row) => row.letter !== 'M')

// Folio A on first use (a deposit, a charge, a payment, a penalty, check-out), in the caller's
// transaction, which holds the reservation lock, so two can't make it at once. Locked when returned.
export async function ensureFolio(
  tx: Tx,
  access: Pick<Access, 'organizationId'>,
  money: { stay: Pick<StayRow, 'id' | 'propertyId' | 'reservationId'>; number: string },
  letter: FolioLetter,
  payerName: string | null = null,
): Promise<FolioRow> {
  await tx
    .insert(folios)
    .values({
      organizationId: access.organizationId,
      propertyId: money.stay.propertyId,
      reservationId: money.stay.reservationId,
      stayId: money.stay.id,
      letter,
      number: `${money.number}-${letter}`,
      payerName,
    })
    .onConflictDoNothing({ target: [folios.stayId, folios.letter] })
  const [row] = await tx
    .select()
    .from(folios)
    .where(and(eq(folios.stayId, money.stay.id), eq(folios.letter, letter)))
    .for('update')
  if (!row) throw new Error('folio not written')
  return row
}

// The folio's balance from its postings, read under its lock.
export async function balanceOf(db: Reader, folioId: string): Promise<string> {
  const [row] = await db
    .execute<{ balance: string }>(
      sql`select coalesce(sum(gross), 0)::numeric(14,2)::text as balance from folio_postings where folio_id = ${folioId}::uuid`,
    )
    .then((r) => r.rows)
  return row?.balance ?? '0.00'
}

export const guestNameOf = (loaded: Pick<Loaded, 'guest'>) =>
  `${loaded.guest.firstName} ${loaded.guest.lastName}`.trim()
