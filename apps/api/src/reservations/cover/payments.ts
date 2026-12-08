// The money side of a stay's cover, from its folios: charges posted (the folios' balance plus every
// payment less refunds), what the hotel has received (a bank transfer counts once confirmed or
// matched; one only typed at the desk is listed and left out, as is its void), Folio B's balance
// and the nights already posted.
import { dec, maskReference, toAmount } from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  folioPostings,
  paymentConfirmations,
  payments,
  roomNightCharges,
} from '../../db/schema/folios.ts'
import { paymentMatches } from '../../db/schema/matching.ts'
import { stayNights } from '../../db/schema/reservations.ts'
import type { Reader } from '../../folios/context.ts'

type Method =
  | 'cash'
  | 'bank_transfer'
  | 'pos_terminal'
  | 'paystack'
  | 'city_ledger'
  | 'brought_forward'

export type CoverMoney = {
  charges: string
  received: string
  bBalance: string
  counted: {
    id: string
    amount: string
    method: Method
    deposit: boolean
    how: 'matched' | 'confirmed' | null
  }[]
  unconfirmed: {
    paymentId: string
    amount: string
    reference: string | null
    byName: string
    businessDate: string
  }[]
  // Dates of the stay's nights already charged (an unreversed room night charge).
  postedNights: Set<string>
}

// Reads for many stays at once (the Arrivals list) or one (the check-in): the posted nights, each
// folio's balance and every payment, in one query each.
export async function moneyRows(
  db: Reader,
  stayIds: readonly string[],
  folioIds: readonly string[],
) {
  const posted = stayIds.length
    ? await db
        .select({ stayId: roomNightCharges.stayId, date: stayNights.date })
        .from(roomNightCharges)
        .innerJoin(stayNights, eq(stayNights.id, roomNightCharges.stayNightId))
        .where(
          and(
            inArray(roomNightCharges.stayId, [...stayIds]),
            isNull(roomNightCharges.reversalPostingId),
          ),
        )
    : []
  if (folioIds.length === 0) return { posted, balances: [], rows: [] }
  const balances = await db
    .select({
      folioId: folioPostings.folioId,
      balance: sql<string>`coalesce(sum(${folioPostings.gross}), 0)::numeric(14,2)::text`,
    })
    .from(folioPostings)
    .where(inArray(folioPostings.folioId, [...folioIds]))
    .groupBy(folioPostings.folioId)
  const rows = await db
    .select({
      id: payments.id,
      folioId: payments.folioId,
      direction: payments.direction,
      method: payments.method,
      amountNgn: payments.amountNgn,
      deposit: payments.deposit,
      reversesId: payments.reversesId,
      reference: payments.reference,
      byName: payments.byName,
      businessDate: payments.businessDate,
      confirmed: sql<boolean>`exists (select 1 from ${paymentConfirmations} c where c.payment_id = ${payments}.id)`,
      matched: sql<boolean>`exists (select 1 from ${paymentMatches} m where m.payment_id = ${payments}.id and m.unmatched_at is null)`,
    })
    .from(payments)
    .where(inArray(payments.folioId, [...folioIds]))
    .orderBy(payments.occurredAt, payments.id)
  return { posted, balances, rows }
}

export type MoneyRows = Awaited<ReturnType<typeof moneyRows>>

// One stay's money from the rows read: pure.
export function moneyOfStay(
  read: MoneyRows,
  stayId: string,
  folioIds: readonly string[],
  bFolioId: string | null,
): CoverMoney {
  const postedNights = new Set(read.posted.filter((p) => p.stayId === stayId).map((p) => p.date))
  const mine = new Set(folioIds)
  const balances = read.balances.filter((b) => mine.has(b.folioId))
  const rows = read.rows.filter((r) => r.folioId !== null && mine.has(r.folioId))
  const balance = balances.reduce((sum, row) => sum.plus(row.balance), dec('0'))
  const bBalance = balances.find((row) => row.folioId === bFolioId)?.balance ?? '0.00'
  const signed = (row: (typeof rows)[number]) =>
    row.direction === 'in' ? dec(row.amountNgn) : dec(row.amountNgn).negated()
  const net = rows.reduce((sum, row) => sum.plus(signed(row)), dec('0'))
  const voided = new Set(rows.map((row) => row.reversesId).filter(Boolean))
  const pending = new Set(
    rows
      .filter(
        (row) =>
          row.direction === 'in' &&
          row.method === 'bank_transfer' &&
          !row.confirmed &&
          !row.matched,
      )
      .map((row) => row.id),
  )
  const received = rows
    .filter((row) => !pending.has(row.id) && !(row.reversesId && pending.has(row.reversesId)))
    .reduce((sum, row) => sum.plus(signed(row)), dec('0'))
  const live = rows.filter((row) => row.direction === 'in' && !voided.has(row.id))
  return {
    // Balance = charges − payments in + payments out, so charges = balance + net payments.
    charges: toAmount(balance.plus(net)),
    received: toAmount(received),
    bBalance: toAmount(bBalance),
    counted: live
      .filter((row) => !pending.has(row.id))
      .map((row) => ({
        id: row.id,
        amount: toAmount(row.amountNgn),
        method: row.method,
        deposit: row.deposit,
        how: row.method === 'bank_transfer' ? (row.matched ? 'matched' : 'confirmed') : null,
      })),
    unconfirmed: live
      .filter((row) => pending.has(row.id))
      .map((row) => ({
        paymentId: row.id,
        amount: toAmount(row.amountNgn),
        reference: row.reference ? maskReference(row.reference) : null,
        byName: row.byName,
        businessDate: row.businessDate,
      })),
    postedNights,
  }
}

export async function paymentsOf(
  db: Reader,
  stayId: string,
  folioIds: readonly string[],
  bFolioId: string | null,
): Promise<CoverMoney> {
  return moneyOfStay(await moneyRows(db, [stayId], folioIds), stayId, folioIds, bFolioId)
}
