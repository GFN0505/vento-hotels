// matching.run (spec: "Automatic matching"): after an import is applied, and after every transfer
// or POS payment is recorded (offline syncs included), for the accounts and terminals involved.
// Each pairing is written in its own transaction, in the lock order of a person's match (the
// reservation, the payment, then the line, SKIP LOCKED: a line someone is matching is left to
// them), so the run never holds one booking's lock while waiting for another. Then bank lines equal
// to a terminal's settled day are set aside as terminal settlements. Idempotent: re-running finds
// nothing new.
import { inArray, sql } from 'drizzle-orm'
import { posTerminals } from '../db/schema/finance.ts'
import type { MoneyDb } from '../folios/context.ts'
import { logger } from '../observability/log.ts'
import { paystackDays } from '../paystack/settlements.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { settingsFor } from './context.ts'
import { accessibleHotels } from './hotel-pool.ts'
import { matchInTx } from './match.ts'
import { idIn, loadLines, loadPayments, notMatched } from './pool.ts'
import { autoPairs, settlementPairs } from './rules.ts'
import { setAsideInTx, terminalDays } from './set-aside.ts'

export type RunScope = { accountIds: string[]; terminalIds: string[]; importJobId: string | null }
export type RunResult = { matched: number; settlements: number; paystack: number }

export async function runMatching(
  db: MoneyDb,
  access: Access,
  scope: RunScope,
): Promise<RunResult> {
  const accounts = [...new Set(scope.accountIds)]
  const terminals = [...new Set(scope.terminalIds)]
  const result: RunResult = { matched: 0, settlements: 0, paystack: 0 }
  if (accounts.length === 0 && terminals.length === 0) return result
  // One after another: callers may run this inside their transaction (one client).
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.status = 'unmatched' and l.direction = 'in' and ((l.kind = 'bank' and ${idIn('l.bank_account_id', accounts)})
        or (l.kind = 'terminal' and ${idIn('l.pos_terminal_id', terminals)}))`,
  )
  const payments = await loadPayments(
    db,
    access.organizationId,
    sql`${notMatched} and ${accessibleHotels(access)} and (
        (p.method = 'bank_transfer' and ${idIn('p.bank_account_id', accounts)})
        or (p.method = 'pos_terminal' and ${idIn('p.pos_terminal_id', terminals)}))`,
  )
  const settings = await settingsFor(
    db,
    payments.map((p) => p.propertyId),
  )
  const pairs = autoPairs(lines, payments, { settings, timeZone: 'Africa/Lagos' }).filter(
    (pair) => !pair.held,
  )
  for (const pair of pairs) {
    try {
      const id = await db.transaction((tx) =>
        matchInTx(tx, access, {
          paymentId: pair.payment.id,
          lineIds: [pair.line.id],
          how: 'auto',
          rule: pair.rule,
          confidence:
            pair.rule === 'rrn'
              ? 'high_rrn'
              : pair.rule === 'name'
                ? 'high_name'
                : 'high_reference',
          importJobId: scope.importJobId,
          auto: true,
        }),
      )
      if (id) result.matched++
    } catch (error) {
      // An archived hotel, a booking moved meanwhile: left for a person, never a failed import.
      logger.warn({ err: error, paymentId: pair.payment.id }, 'Automatic match skipped')
    }
  }
  result.settlements = await settleTerminals(db, access, accounts, scope.importJobId)
  result.paystack = await settlePaystack(db, access, accounts, scope.importJobId)
  return result
}

// Brick 11b: a bank line equal to a Paystack settlement's net total, on the account it pays into,
// 0 to window days after it: set aside as a Paystack settlement, once per settlement.
async function settlePaystack(
  db: MoneyDb,
  access: Access,
  accounts: string[],
  importJobId: string | null,
): Promise<number> {
  if (accounts.length === 0) return 0
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.status = 'unmatched' and l.direction = 'in' and l.kind = 'bank' and ${idIn('l.bank_account_id', accounts)}`,
  )
  const days = await paystackDays(db, access.organizationId, accounts)
  let count = 0
  for (const { line, day } of settlementPairs(lines, days)) {
    try {
      const done = await db.transaction(async (tx) => {
        const hotel = await holdBookingHotel(tx, access, line.propertyId ?? day.propertyId)
        const locked = await tx.execute<{ status: string }>(
          sql`select status from statement_lines where id = ${line.id}::uuid for update skip locked`,
        )
        if (locked.rows[0]?.status !== 'unmatched') return false
        await setAsideInTx(tx, access, {
          hotelId: hotel.id,
          businessDate: hotel.businessDate,
          live: hotel.live,
          line,
          category: 'paystack_settlement',
          settlement: day,
          providerSettlementId: day.posTerminalId,
          reason: null,
          auto: true,
          importJobId,
        })
        return true
      })
      if (done) count++
    } catch (error) {
      logger.warn({ err: error, lineId: line.id }, 'Automatic Paystack settlement skipped')
    }
  }
  return count
}

async function settleTerminals(
  db: MoneyDb,
  access: Access,
  accounts: string[],
  importJobId: string | null,
): Promise<number> {
  if (accounts.length === 0) return 0
  // One after another: callers may run this inside their transaction (one client).
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.status = 'unmatched' and l.direction = 'in' and l.kind = 'bank' and ${idIn('l.bank_account_id', accounts)}`,
  )
  const days = await terminalDays(db, access.organizationId, accounts)
  let count = 0
  for (const { line, day } of settlementPairs(lines, days)) {
    try {
      const done = await db.transaction(async (tx) => {
        const hotel = await holdBookingHotel(tx, access, day.propertyId)
        const locked = await tx.execute<{ status: string }>(
          sql`select status from statement_lines where id = ${line.id}::uuid for update skip locked`,
        )
        if (locked.rows[0]?.status !== 'unmatched') return false
        await setAsideInTx(tx, access, {
          hotelId: hotel.id,
          businessDate: hotel.businessDate,
          live: hotel.live,
          line,
          category: 'terminal_settlement',
          settlement: day,
          reason: null,
          auto: true,
          importJobId,
        })
        return true
      })
      if (done) count++
    } catch (error) {
      logger.warn({ err: error, lineId: line.id }, 'Automatic settlement skipped')
    }
  }
  return count
}

// After a transfer or POS payment commits (payments.take, a walk-in's Payment card, an offline
// sync): match it if its line is already in. Never fails the payment.
export async function matchAfterPayments(
  db: MoneyDb,
  access: Access,
  paymentIds: readonly string[],
) {
  if (paymentIds.length === 0) return
  try {
    const rows = await loadPayments(db, access.organizationId, idIn('p.id', paymentIds))
    const accountIds = rows
      .filter((p) => p.method === 'bank_transfer' && p.bankAccountId)
      .map((p) => p.bankAccountId as string)
    const terminalIds = rows
      .filter((p) => p.method === 'pos_terminal' && p.posTerminalId)
      .map((p) => p.posTerminalId as string)
    if (accountIds.length === 0 && terminalIds.length === 0) return
    await runMatching(db, access, { accountIds, terminalIds, importJobId: null })
  } catch (error) {
    logger.warn({ err: error }, 'Matching after a payment failed; the next import will match it')
  }
}

// The accounts a terminal report's terminals settle into (for their settlements).
export async function settleAccountsOf(db: MoneyDb, terminalIds: readonly string[]) {
  if (terminalIds.length === 0) return []
  const rows = await db
    .select({ bankAccountId: posTerminals.bankAccountId })
    .from(posTerminals)
    .where(inArray(posTerminals.id, [...terminalIds]))
  return [...new Set(rows.map((row) => row.bankAccountId))]
}
