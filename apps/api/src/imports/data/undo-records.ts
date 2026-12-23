// Undoing what one row created (spec: "Behind the scenes", Undo): each record is first assessed
// (kept, and why, when someone has used it since) and then removed the way its own screens would:
// a room or guest with no history deleted, a company archived, a reservation's deposit reversed and
// the booking cancelled without penalty with its nights released, an opening invoice voided.
// Nothing is deleted from the money tables.
import { dec, guestName, maskReference, newId, toAmount } from '@vento/shared'
import { and, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { type AuditEvent, recordAudit, recordAuditMany } from '../../audit/record.ts'
import { voidInvoice } from '../../city-ledger/invoices.ts'
import { takeOutOpeningInvoice } from '../../city-ledger/opening.ts'
import { isForeignKeyViolation } from '../../db/errors.ts'
import { pastFigures } from '../../db/schema/analytics.ts'
import { cityLedgerInvoices, cityLedgerReceipts } from '../../db/schema/city-ledger.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { folioPostings, folios, payments } from '../../db/schema/folios.ts'
import { guests, reservationChanges, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { properties } from '../../db/schema/tenancy.ts'
import { writeReversal } from '../../folios/write.ts'
import { holdLedger } from '../../ledger/context.ts'
import type { MatchingHotel } from '../../matching/context.ts'
import { nightKeysOf, releaseCounts } from '../../reservations/change/rules.ts'
import { addBooked, lockInventory } from '../../reservations/locks.ts'
import { settleOverbooked } from '../../reservations/overbooked.ts'
import { hasHistory } from '../../rooms/history.ts'
import type { Access } from '../../tenancy/access.ts'
import { assessEmployeeRow, removeEmployeeRow } from './kinds/employees.ts'
import { assessLedgerOpening, reverseLedgerOpening } from './kinds/ledger-opening.ts'
import { assessStockRow, removeStockRow } from './kinds/stock-items.ts'
import { assessSupplierRow, removeSupplierRow } from './kinds/suppliers.ts'
import type { Created, Tx } from './kinds/types.ts'

export type UndoContext = {
  tx: Tx
  access: Access
  hotel: MatchingHotel
  jobId: string
  appliedAt: Date
  reason: string
}

type Assessed = { keep: string | null; money?: string }

const count = (rows: { n: number }[]) => rows[0]?.n ?? 0

async function assessRoom(c: UndoContext, id: string): Promise<Assessed> {
  const [room] = await c.tx.select().from(rooms).where(eq(rooms.id, id))
  if (!room) return { keep: null }
  if (await hasHistory(c.tx, id)) return { keep: `Room ${room.number} has a stay` }
  if (room.updatedAt > c.appliedAt) return { keep: `Room ${room.number} was changed since` }
  return { keep: null }
}

async function guestInUse(tx: Tx, id: string) {
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(reservations)
    .where(eq(reservations.guestId, id))
  const others = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(stays)
    .where(eq(stays.guestId, id))
  return count(rows) + count(others) > 0
}

async function assessGuest(c: UndoContext, id: string): Promise<Assessed> {
  const [guest] = await c.tx.select().from(guests).where(eq(guests.id, id))
  if (!guest) return { keep: null }
  if (await guestInUse(c.tx, id)) return { keep: `${guestName(guest)} has a booking` }
  if (guest.updatedAt > c.appliedAt) return { keep: `${guestName(guest)} was changed since` }
  return { keep: null }
}

async function assessCompany(c: UndoContext, record: Created): Promise<Assessed> {
  const [account] = await c.tx
    .select()
    .from(corporateAccounts)
    .where(eq(corporateAccounts.id, record.id))
  if (!account || account.archivedAt) return { keep: null }
  if (account.version !== (record.version ?? 1))
    return { keep: `${account.name} was changed since` }
  const booked = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(reservations)
    .where(eq(reservations.corporateAccountId, account.id))
  const billed = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(cityLedgerInvoices)
    .where(eq(cityLedgerInvoices.accountId, account.id))
  const folio = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(folios)
    .where(eq(folios.corporateAccountId, account.id))
  if (count(booked) > 0) return { keep: `${account.name} has bookings` }
  if (count(billed) + count(folio) > 0) return { keep: `${account.name} has invoices` }
  return { keep: null }
}

async function depositOf(tx: Tx, id: string | undefined) {
  if (!id) return undefined
  const [payment] = await tx.select().from(payments).where(eq(payments.id, id))
  return payment
}

async function assessReservation(c: UndoContext, records: Created[]): Promise<Assessed> {
  const id = records.find((r) => r.kind === 'reservation')?.id ?? ''
  const [reservation] = await c.tx
    .select()
    .from(reservations)
    .where(eq(reservations.id, id))
    .for('update')
  if (!reservation) return { keep: null }
  const [guest] = await c.tx.select().from(guests).where(eq(guests.id, reservation.guestId))
  const label = `${reservation.number} · ${guest?.lastName ?? ''}`
  if (reservation.status === 'cancelled' || reservation.status === 'no_show') {
    return {
      keep: `${label} was ${reservation.status === 'cancelled' ? 'cancelled' : 'marked a no-show'}`,
    }
  }
  if (reservation.status !== 'confirmed') return { keep: `${label} was checked in` }
  const changed = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(reservationChanges)
    .where(eq(reservationChanges.reservationId, id))
  const its = await c.tx.select().from(stays).where(eq(stays.reservationId, id))
  if (count(changed) > 0 || its.some((s) => s.version !== 1))
    return { keep: `${label} was changed since` }
  if (its.some((s) => s.roomId)) return { keep: `${label} has a room assigned` }
  const deposit = await depositOf(c.tx, records.find((r) => r.kind === 'deposit')?.id)
  const others = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(folioPostings)
    .innerJoin(folios, eq(folios.id, folioPostings.folioId))
    .where(
      and(
        eq(folios.reservationId, id),
        deposit
          ? or(isNull(folioPostings.paymentId), ne(folioPostings.paymentId, deposit.id))
          : undefined,
      ),
    )
  if (count(others) > 0) return { keep: `${label} was paid against or charged since` }
  return { keep: null, money: deposit?.amountNgn ?? '0.00' }
}

async function assessOpening(c: UndoContext, id: string): Promise<Assessed> {
  const [invoice] = await c.tx
    .select()
    .from(cityLedgerInvoices)
    .where(eq(cityLedgerInvoices.id, id))
  if (!invoice || invoice.status === 'void') return { keep: null }
  const [account] = await c.tx
    .select({ name: corporateAccounts.name })
    .from(corporateAccounts)
    .where(eq(corporateAccounts.id, invoice.accountId))
  const received = await c.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(cityLedgerReceipts)
    .where(
      and(
        eq(cityLedgerReceipts.accountId, invoice.accountId),
        eq(cityLedgerReceipts.entityId, invoice.entityId),
        isNull(cityLedgerReceipts.reversedAt),
        gt(cityLedgerReceipts.createdAt, c.appliedAt),
      ),
    )
  if (count(received) > 0) {
    return { keep: `${invoice.numberText} · ${account?.name ?? ''} has a payment received since` }
  }
  return { keep: null, money: invoice.amount }
}

// Whether a row's records can go, and the money that would be reversed or voided.
export async function assessRow(c: UndoContext, records: Created[]): Promise<Assessed> {
  const first = records[0]
  if (!first) return { keep: null }
  switch (first.kind) {
    case 'room':
      return assessRoom(c, first.id)
    case 'guest':
      return assessGuest(c, first.id)
    case 'company':
      return assessCompany(c, first)
    case 'reservation':
      return assessReservation(c, records)
    case 'opening_invoice':
      return assessOpening(c, first.id)
    case 'ledger_opening':
      return assessLedgerOpening(c.tx, first.id)
    case 'supplier':
    case 'opening_bill':
      return assessSupplierRow(c, records)
    case 'store_item':
      return assessStockRow(c, records)
    case 'employee':
      return assessEmployeeRow(c, first)
    default:
      return { keep: null }
  }
}

const at = (c: UndoContext) => ({ propertyId: c.hotel.id, businessDate: c.hotel.businessDate })
const why = (c: UndoContext) => `Import undone: ${c.reason}`

// A room or guest with nothing pointing at it: deleted for good, inside a savepoint, so a row a
// later brick added (a foreign key) keeps it instead of failing the undo.
async function deleteRow(
  c: UndoContext,
  run: (sp: Tx) => Promise<void>,
  kept: string,
): Promise<string | null> {
  try {
    await c.tx.transaction(run)
    return null
  } catch (error) {
    if (isForeignKeyViolation(error)) return kept
    throw error
  }
}

async function removeRoom(c: UndoContext, id: string) {
  const [room] = await c.tx.select().from(rooms).where(eq(rooms.id, id))
  if (!room) return null
  return deleteRow(
    c,
    async (sp) => {
      await sp.delete(rooms).where(eq(rooms.id, id))
      await recordAudit(sp, c.access, {
        action: 'room.deleted',
        entityType: 'room',
        entityId: id,
        ...at(c),
        reason: why(c),
        before: { number: room.number, floor: room.floor, roomTypeId: room.roomTypeId },
        after: { importJobId: c.jobId },
      })
    },
    `Room ${room.number} is in use`,
  )
}

async function removeGuest(c: UndoContext, id: string) {
  const [guest] = await c.tx.select().from(guests).where(eq(guests.id, id))
  if (!guest) return null
  return deleteRow(
    c,
    async (sp) => {
      await sp.delete(guests).where(eq(guests.id, id))
      // NDPA: the guest's data goes with the profile; the event keeps the name only.
      await recordAudit(sp, c.access, {
        action: 'guest.deleted',
        entityType: 'guest',
        entityId: id,
        ...at(c),
        reason: why(c),
        before: { name: guestName(guest) },
        after: { importJobId: c.jobId },
      })
    },
    `${guestName(guest)} is in use`,
  )
}

async function archiveCompany(c: UndoContext, id: string) {
  const [account] = await c.tx
    .update(corporateAccounts)
    .set({
      archivedAt: new Date(),
      version: sql`${corporateAccounts.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(corporateAccounts.id, id), isNull(corporateAccounts.archivedAt)))
    .returning({ name: corporateAccounts.name, number: corporateAccounts.number })
  if (!account) return
  await recordAudit(c.tx, c.access, {
    action: 'corporate_account.archived',
    entityType: 'corporate_account',
    entityId: id,
    reason: why(c),
    before: { archived: false },
    after: { archived: true, name: account.name, importJobId: c.jobId },
  })
}

async function reverseDeposit(c: UndoContext, paymentId: string, reservationNumber: string) {
  const payment = await depositOf(c.tx, paymentId)
  if (!payment) return
  const [posting] = await c.tx
    .select()
    .from(folioPostings)
    .where(eq(folioPostings.paymentId, paymentId))
  // Payments and postings move together: a deposit without its posting fails the undo whole.
  if (!posting) throw new Error(`deposit ${payment.id} has no posting`)
  const id = newId()
  await c.tx.insert(payments).values({
    id,
    organizationId: payment.organizationId,
    propertyId: payment.propertyId,
    folioId: payment.folioId,
    shiftId: null,
    direction: 'out',
    method: 'brought_forward',
    currency: 'NGN',
    amount: payment.amount,
    amountNgn: payment.amountNgn,
    reference: payment.reference,
    reversesId: payment.id,
    deposit: true,
    importJobId: c.jobId,
    receivedOn: payment.receivedOn,
    byMemberId: c.access.memberId,
    byName: c.access.userName,
    deviceId: c.access.deviceId,
    businessDate: c.hotel.businessDate,
    occurredAt: new Date(),
  })
  await writeReversal(c.tx, c.access, at(c), posting, {
    kind: 'void',
    reason: why(c),
    paymentId: id,
  })
  await recordAudit(c.tx, c.access, {
    action: 'payment.reversed',
    entityType: 'folio',
    entityId: payment.folioId,
    ...at(c),
    reason: why(c),
    after: {
      paymentId: id,
      reversesId: payment.id,
      reservationNumber,
      method: 'brought_forward',
      amount: payment.amountNgn,
      reference: payment.reference ? maskReference(payment.reference) : null,
      importJobId: c.jobId,
    },
  })
}

async function cancelReservation(c: UndoContext, id: string) {
  const [reservation] = await c.tx.select().from(reservations).where(eq(reservations.id, id))
  if (!reservation) return
  const its = await c.tx.select().from(stays).where(eq(stays.reservationId, id))
  const scope = { organizationId: c.access.organizationId, propertyId: c.hotel.id }
  const keys = its.flatMap((stay) => nightKeysOf(stay))
  await lockInventory(c.tx, scope, keys)
  const now = new Date()
  await c.tx
    .update(stays)
    .set({ status: 'cancelled', version: sql`${stays.version} + 1`, updatedAt: now })
    .where(
      inArray(
        stays.id,
        its.map((s) => s.id),
      ),
    )
  await c.tx
    .update(reservations)
    .set({
      status: 'cancelled',
      endedAt: now,
      endedByMemberId: c.access.memberId,
      endedByName: c.access.userName,
      endedOnBusinessDate: c.hotel.businessDate,
      endReason: 'other',
      endReasonText: why(c).slice(0, 200),
      updatedAt: now,
    })
    .where(eq(reservations.id, id))
  await addBooked(c.tx, scope, releaseCounts(keys))
  // Stage 4 brick 5: an overbooked OTA booking on these nights may fit now.
  await settleOverbooked(c.tx, c.access, c.hotel, { released: keys })
  const events: AuditEvent[] = [
    {
      action: 'reservation.cancelled',
      entityType: 'reservation',
      entityId: id,
      ...at(c),
      reason: why(c),
      before: { status: reservation.status },
      after: {
        status: 'cancelled',
        reservationNumber: reservation.number,
        nightsReleased: keys.length,
        penalty: { none: 'import_undone' },
        importJobId: c.jobId,
        liveProperty: c.hotel.live,
      },
    },
  ]
  await recordAuditMany(c.tx, c.access, events)
  return reservation.number
}

// Voided, then taken out of the ledger (city-ledger/opening.ts): its own journal reversed, or the
// correction of what the trial balance held, under the company's ledger lock, taken before the
// invoice row (ledger → row, as adding one). Dated by the invoice's own hotel (it may be another
// hotel of the company than the import's), or the import's hotel for one with no hotel.
async function voidOpening(c: UndoContext, id: string) {
  const [found] = await c.tx
    .select({ entityId: cityLedgerInvoices.entityId })
    .from(cityLedgerInvoices)
    .where(eq(cityLedgerInvoices.id, id))
  if (!found) return
  await holdLedger(c.tx, found.entityId)
  const [invoice] = await c.tx
    .select()
    .from(cityLedgerInvoices)
    .where(eq(cityLedgerInvoices.id, id))
    .for('update')
  if (invoice?.status !== 'issued') return
  const [own] = invoice.propertyId
    ? await c.tx
        .select({ id: properties.id, businessDate: properties.businessDate })
        .from(properties)
        .where(eq(properties.id, invoice.propertyId))
    : []
  const hotel = own ?? { id: c.hotel.id, businessDate: c.hotel.businessDate }
  await voidInvoice(c.tx, c.access, invoice, hotel, why(c), {
    by: 'an import undo',
    heldHotels: new Set([hotel.id]),
  })
  await takeOutOpeningInvoice(c.tx, c.access, invoice, {
    date: hotel.businessDate,
    reason: why(c),
  })
}

// Removes a row's records; returns why one was kept after all (a foreign key found meanwhile).
export async function removeRow(c: UndoContext, records: Created[]): Promise<string | null> {
  const first = records[0]
  if (!first) return null
  switch (first.kind) {
    case 'room':
      return removeRoom(c, first.id)
    case 'guest':
      return removeGuest(c, first.id)
    case 'company':
      await archiveCompany(c, first.id)
      return null
    case 'reservation': {
      const [row] = await c.tx
        .select({ number: reservations.number })
        .from(reservations)
        .where(eq(reservations.id, first.id))
      const deposit = records.find((r) => r.kind === 'deposit')
      if (deposit) await reverseDeposit(c, deposit.id, row?.number ?? '')
      // The guest profile the row added stays: the cancelled booking still names them.
      await cancelReservation(c, first.id)
      return null
    }
    case 'opening_invoice':
      await voidOpening(c, first.id)
      return null
    case 'ledger_opening':
      await reverseLedgerOpening(c.tx, c.access, first.id, why(c))
      return null
    case 'supplier':
    case 'opening_bill':
      return removeSupplierRow(c, records, why(c))
    case 'store_item':
      return removeStockRow(c, records, why(c))
    case 'employee':
      return removeEmployeeRow(c, first, why(c))
    // Past figures: nothing hangs off a day, so undo takes it out (the job's audit keeps the count).
    case 'past_day':
      await c.tx
        .delete(pastFigures)
        .where(
          and(
            eq(pastFigures.id, first.id),
            eq(pastFigures.organizationId, c.access.organizationId),
          ),
        )
      return null
    default:
      return null
  }
}

export const moneyTotal = (amounts: string[]) =>
  toAmount(amounts.reduce((sum, amount) => sum.plus(amount), dec('0')))
