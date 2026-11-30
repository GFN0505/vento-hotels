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

type Method = 'cash' | 'bank_transfer' | 'pos_terminal' | 'paystack' | 'city_ledger'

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

export async function paymentsOf(
  db: Reader,
  stayId: string,
  folioIds: readonly string[],
  bFolioId: string | null,
): Promise<CoverMoney> {
  const posted = await db
    .select({ date: stayNights.date })
    .from(roomNightCharges)
    .innerJoin(stayNights, eq(stayNights.id, roomNightCharges.stayNightId))
    .where(and(eq(roomNightCharges.stayId, stayId), isNull(roomNightCharges.reversalPostingId)))
  const postedNights = new Set(posted.map((row) => row.date))
  if (folioIds.length === 0) {
    return {
      charges: '0.00',
      received: '0.00',
      bBalance: '0.00',
      counted: [],
      unconfirmed: [],
      postedNights,
    }
  }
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
