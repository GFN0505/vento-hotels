// The expected totals (brick 9's seam, filled by brick 10). What a shift should hold, by line: the
// opening float on the naira cash line, plus the shift's payments and cash refunds, read in
// `shiftPayments`; everything else (the snapshot at submit, the differences, the blind count) stays
// as brick 9 made it. Submit locks the shift FOR UPDATE, payments take it FOR SHARE (lock 2c), so a
// payment is either in the snapshot or refused.
//
// Nothing may call this for a shift that isn't being submitted: a running total for an open shift
// would end the blind count.
import { dec, toAmount } from '@vento/shared'
import { and, eq, ne } from 'drizzle-orm'
import { payments } from '../../db/schema/folios.ts'
import type { Reader } from '../context.ts'

export type LineKey = {
  kind: 'cash' | 'pos_terminal' | 'bank_transfer'
  currency: 'NGN' | 'USD' | 'GBP' | 'EUR'
  posTerminalId: string | null
}

export const keyOf = (line: LineKey) => `${line.kind}:${line.currency}:${line.posTerminalId ?? ''}`

// A payment or refund on the shift, as brick 10 will read it.
export type ShiftPayment = {
  method: 'cash' | 'pos_terminal' | 'bank_transfer'
  // A cash refund paid out of the drawer is 'out'.
  direction: 'in' | 'out'
  currency: LineKey['currency']
  amount: string
  posTerminalId: string | null
}

export type ExpectedLine = LineKey & { expected: string }

// The lines given, each with what it should hold; plus a line for anything a payment used that
// isn't among them (a terminal that isn't at the drawer, a foreign transfer).
export function expectedFromPayments(
  shift: { openingFloat: string },
  lines: readonly LineKey[],
  payments: readonly ShiftPayment[],
): ExpectedLine[] {
  const totals = new Map<string, { line: LineKey; total: ReturnType<typeof dec> }>()
  for (const line of lines) totals.set(keyOf(line), { line, total: dec('0') })
  const cashNgn = keyOf({ kind: 'cash', currency: 'NGN', posTerminalId: null })
  const opening = totals.get(cashNgn)
  if (opening) opening.total = opening.total.plus(shift.openingFloat)
  for (const payment of payments) {
    const line: LineKey = {
      kind: payment.method,
      currency: payment.currency,
      posTerminalId: payment.method === 'pos_terminal' ? payment.posTerminalId : null,
    }
    const key = keyOf(line)
    const entry = totals.get(key) ?? { line, total: dec('0') }
    entry.total =
      payment.direction === 'in'
        ? entry.total.plus(payment.amount)
        : entry.total.minus(payment.amount)
    totals.set(key, entry)
  }
  return [...totals.values()].map(({ line, total }) => ({ ...line, expected: toAmount(total) }))
}

// The shift's payment rows as lines: cash in naira (applied), foreign notes in their currency with
// the change given back in naira out of the drawer, POS per terminal, transfers per currency, and
// cash refunds out (never a city ledger settlement, brick 12). A void's row has the opposite direction, so it cancels its original. Transfer
// refunds have no shift and never appear here.
export async function shiftPayments(db: Reader, shiftId: string): Promise<ShiftPayment[]> {
  const rows = await db
    .select({
      method: payments.method,
      direction: payments.direction,
      currency: payments.currency,
      amount: payments.amount,
      amountNgn: payments.amountNgn,
      changeNgn: payments.changeNgn,
      posTerminalId: payments.posTerminalId,
    })
    .from(payments)
    // Paystack money is never in the drawer (brick 11b): never counted.
    .where(and(eq(payments.shiftId, shiftId), ne(payments.method, 'paystack')))
  const out: ShiftPayment[] = []
  for (const row of rows) {
    // A city ledger settlement never has a shift (a check on payments); never counted if one did.
    if (row.method === 'city_ledger') continue
    const currency = row.currency as LineKey['currency']
    const opposite = row.direction === 'in' ? 'out' : 'in'
    if (row.method === 'cash' && currency !== 'NGN') {
      out.push({
        method: 'cash',
        direction: row.direction,
        currency,
        amount: row.amount,
        posTerminalId: null,
      })
      if (dec(row.changeNgn).greaterThan(0)) {
        out.push({
          method: 'cash',
          direction: opposite,
          currency: 'NGN',
          amount: row.changeNgn,
          posTerminalId: null,
        })
      }
      continue
    }
    out.push({
      method: row.method as ShiftPayment['method'],
      direction: row.direction,
      currency,
      // A foreign transfer is counted in its own currency; everything else in naira.
      amount: row.method === 'bank_transfer' ? row.amount : row.amountNgn,
      posTerminalId: row.posTerminalId,
    })
  }
  return out
}

export async function expectedFor(
  db: Reader,
  shift: { id: string; openingFloat: string },
  lines: readonly LineKey[],
): Promise<ExpectedLine[]> {
  return expectedFromPayments(shift, lines, await shiftPayments(db, shift.id))
}
