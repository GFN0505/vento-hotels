// Finance › Bank (spec: "Reconciliation", "Sign off"): the company bank accounts a member can
// reconcile, one account's month, the statement's closing balance typed, and Sign off (one click and
// the PIN). A signed month keeps its figures and items as they were and is locked (months.ts).
// Sign off needs, in order: the account mapped and in naira, a statement for the month, its closing
// balance, every earlier month with a statement signed, the month over (the company's latest
// business date past it), no statement line left unexplained, and a difference of ₦0.00.
import {
  type BankAccounts,
  bankDifferenceWords,
  dec,
  importFirstWords,
  monthLastDay,
  notOverWords,
  type ReconciliationFigures,
  type ReconciliationView,
  reconciliationFiguresSchema,
  type SetClosingInput,
  type SignOffInput,
  setClosingSchema,
  signEarlierWords,
  signOffSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { lockPin, pinFailure } from '../approvals/service.ts'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { bankReconciliations, bankStatementBalances } from '../db/schema/bank.ts'
import { pinBlocked, tryPin } from '../devices/pin-counter.ts'
import { hashOf, inMoneyTransaction, type MoneyDb } from '../folios/context.ts'
import { idempotencyConflict } from '../folios/errors.ts'
import { holdLedger } from '../ledger/context.ts'
import type { Access } from '../tenancy/access.ts'
import { currentClosing } from './balances.ts'
import {
  type BankAccount,
  loadAccount,
  type Reader,
  reconcilableAccounts,
  requireBank,
} from './context.ts'
import {
  alreadySigned,
  CLOSING_WORDS,
  closingMissing,
  differenceLeft,
  earlierMonth,
  FOREIGN_WORDS,
  foreignAccount,
  linesWaiting,
  linesWaitingWords,
  monthNotOver,
  monthSigned,
  needsOwnPin,
  noStatement,
  notMapped,
} from './errors.ts'
import { type Figures, figuresFor } from './figures.ts'
import { openingDateOf } from './months.ts'

type Mapped = BankAccount & { ledgerAccountId: string }
type Signed = typeof bankReconciliations.$inferSelect

// Months with a statement line after the company's opening balances, oldest first.
async function statementMonths(
  db: Reader,
  accountId: string,
  opening: string | null,
): Promise<string[]> {
  const rows = await db.execute<{ month: string }>(sql`
    select distinct to_char(line_date, 'YYYY-MM') as month from statement_lines
    where bank_account_id = ${accountId}::uuid and kind = 'bank' and status <> 'undone'
      and line_date > ${opening ?? '1900-01-01'}::date
    order by 1`)
  return rows.rows.map((r) => r.month)
}

async function signedOf(db: Reader, accountId: string): Promise<Signed[]> {
  const rows = await db
    .select()
    .from(bankReconciliations)
    .where(eq(bankReconciliations.bankAccountId, accountId))
  return rows.sort((a, b) => a.month.localeCompare(b.month))
}

// The month the page opens on: the first with a statement not signed, else the latest.
function defaultMonth(months: string[], signed: Set<string>): string | null {
  return months.find((m) => !signed.has(m)) ?? months[months.length - 1] ?? null
}

export async function listBankAccounts(db: Reader, access: Access): Promise<BankAccounts> {
  requireBank(access)
  const rows = await db.execute<{
    id: string
    entity_id: string
    bank_name: string
    account_number: string
    currency: string
  }>(sql`
    select id, entity_id, bank_name, account_number, currency from bank_accounts
    where organization_id = ${access.organizationId}::uuid and archived_at is null
    order by bank_name, account_number`)
  const visible = await reconcilableAccounts(
    db,
    access,
    rows.rows.map((r) => r.id),
  )
  const items: BankAccounts['items'] = []
  for (const row of rows.rows) {
    if (!visible.has(row.id)) continue
    const account = await loadAccount(db, access, row.id)
    const opening = await openingDateOf(db, account.company.id)
    const months = await statementMonths(db, account.id, opening)
    const signed = await signedOf(db, account.id)
    const last = signed[signed.length - 1]
    const waiting = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from statement_lines
      where bank_account_id = ${account.id}::uuid and kind = 'bank' and status = 'unmatched'
        and not exists (select 1 from bank_line_links k where k.statement_line_id = statement_lines.id
          and k.released_at is null)`)
    items.push({
      id: account.id,
      label: account.label,
      short: account.short,
      companyId: account.company.id,
      companyName: account.company.name,
      currency: account.currency,
      ledgerAccount: account.ledgerAccountLabel,
      lastSigned: last
        ? { month: last.month, byName: last.signedByName, at: last.signedAt.toISOString() }
        : null,
      month: defaultMonth(months, new Set(signed.map((s) => s.month))),
      waiting: waiting.rows[0]?.n ?? 0,
    })
  }
  return { items }
}

type State = {
  account: BankAccount
  month: string
  months: string[]
  signed: Signed[]
  mine: Signed | null
  opening: string | null
  notice: string | null
  figures: Figures | null
  blockers: string[]
}

// Everything the page and Sign off read, computed the same way for both.
async function stateOf(
  db: Reader,
  access: Access,
  bankAccountId: string,
  month: string | undefined,
): Promise<State> {
  const account = await loadAccount(db, access, bankAccountId)
  const opening = await openingDateOf(db, account.company.id)
  const months = await statementMonths(db, account.id, opening)
  const signed = await signedOf(db, account.id)
  const signedSet = new Set(signed.map((s) => s.month))
  const chosen = month ?? defaultMonth(months, signedSet) ?? account.company.latestDate.slice(0, 7)
  const mine = signed.find((s) => s.month === chosen) ?? null
  const base = { account, month: chosen, months, signed, mine, opening }
  if (account.currency !== 'NGN') {
    return { ...base, notice: FOREIGN_WORDS, figures: null, blockers: [FOREIGN_WORDS] }
  }
  if (!account.ledgerAccountId) {
    const words = `Map ${account.short} to a ledger account first.`
    return { ...base, notice: words, figures: null, blockers: [words] }
  }
  if (!months.includes(chosen) && !mine) {
    const words = importFirstWords(chosen)
    return { ...base, notice: words, figures: null, blockers: [words] }
  }
  const figures = await figuresFor(db, access.organizationId, account as Mapped, chosen, opening)
  const blockers: string[] = []
  if (figures.closing.balance === null) blockers.push(CLOSING_WORDS)
  const earlier = months.find((m) => m < chosen && !signedSet.has(m))
  if (earlier) blockers.push(signEarlierWords(earlier))
  if (account.company.latestDate <= monthLastDay(chosen)) blockers.push(notOverWords(chosen))
  if (figures.waiting > 0) blockers.push(linesWaitingWords(figures.waiting))
  if (figures.difference !== null && !dec(figures.difference).isZero()) {
    blockers.push(bankDifferenceWords(figures.difference))
  }
  return { ...base, notice: null, figures, blockers }
}

function viewOf(access: Access, state: State): ReconciliationView {
  const { account, mine } = state
  const stored = mine ? reconciliationFiguresSchema.parse(mine.figures) : null
  const figures: ReconciliationFigures | null = stored ?? stripWaiting(state.figures)
  return {
    account: {
      id: account.id,
      label: account.label,
      short: account.short,
      currency: account.currency,
      companyId: account.company.id,
      companyName: account.company.name,
      ledgerAccount: account.ledgerAccountLabel,
    },
    month: state.month,
    months: [...new Set([...state.months, ...state.signed.map((s) => s.month)])]
      .sort()
      .reverse()
      .map((m) => ({ month: m, signed: state.signed.some((s) => s.month === m) })),
    notice: mine ? null : state.notice,
    figures,
    signed: mine ? { byName: mine.signedByName, at: mine.signedAt.toISOString() } : null,
    blockers: mine ? [] : state.blockers,
    can: {
      setClosing: !mine && state.notice === null && !access.deviceId,
      signOff: !mine && state.notice === null && state.blockers.length === 0,
    },
  }
}

function stripWaiting(figures: Figures | null): ReconciliationFigures | null {
  if (!figures) return null
  const { waiting: _waiting, ...rest } = figures
  return rest
}

export async function getReconciliation(
  db: Reader,
  access: Access,
  input: { bankAccountId: string; month?: string | undefined },
): Promise<ReconciliationView> {
  requireBank(access)
  return viewOf(access, await stateOf(db, access, input.bankAccountId, input.month))
}

// A hotel of the company for the command log (the sign off and the closing balance are company-wide).
const anyHotel = (account: BankAccount) => account.company.hotels[0]?.id ?? ''

export async function setClosing(
  db: MoneyDb,
  access: Access,
  raw: SetClosingInput,
): Promise<ReconciliationView> {
  requireBank(access)
  const input = setClosingSchema.parse(raw)
  const account = await loadAccount(db, access, input.bankAccountId)
  if (account.currency !== 'NGN') throw foreignAccount()
  if (!account.ledgerAccountId) throw notMapped(account.short)
  const balance = toAmount(input.balance)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'bank_closing', hash: hashOf(input) },
    async (tx) => {
      await holdLedger(tx, account.company.id)
      const [signed] = await tx
        .select({ id: bankReconciliations.id })
        .from(bankReconciliations)
        .where(
          and(
            eq(bankReconciliations.bankAccountId, account.id),
            eq(bankReconciliations.month, input.month),
          ),
        )
      if (signed) throw monthSigned(input.month)
      const before = await currentClosing(tx, access.organizationId, account.id, input.month)
      // Typed for the month's last day: it is the statement's balance at month end.
      await tx.insert(bankStatementBalances).values({
        organizationId: access.organizationId,
        bankAccountId: account.id,
        month: input.month,
        balanceDate: monthLastDay(input.month),
        balance,
        source: 'typed',
        byMemberId: access.memberId,
        byName: access.userName,
      })
      await recordAudit(tx, access, {
        action: 'bank_statement.closing_set',
        entityType: 'bank_account',
        entityId: account.id,
        before: before
          ? { balance: before.balance, date: before.date, source: before.source }
          : null,
        after: {
          account: account.short,
          companyName: account.company.name,
          month: input.month,
          balance,
          date: monthLastDay(input.month),
        },
      })
      return { propertyId: anyHotel(account), result: { ok: true } }
    },
  )
  return getReconciliation(db, access, { bankAccountId: account.id, month: input.month })
}

// The PIN, in its own transaction so a wrong try counts even though nothing is signed.
async function checkPin(db: MoneyDb, access: Access, account: BankAccount, pin: string) {
  const hotel = account.company.hotels[0]
  const error = await db.transaction(async (tx) => {
    const row = await lockPin(tx, access.organizationId, access.memberId)
    if (!row) throw needsOwnPin()
    const blocked = pinBlocked(row)
    if (blocked)
      return pinFailure(blocked, access.userName, hotel?.timeZone ?? 'Africa/Lagos', true)
    const checked = await tryPin(tx, row, pin, {
      organizationId: access.organizationId,
      propertyId: hotel?.id ?? '',
      deviceId: null,
      deviceName: null,
      actorLabel: 'Bank reconciliation',
      actor: access,
    })
    if (!('ok' in checked)) {
      return pinFailure(checked, access.userName, hotel?.timeZone ?? 'Africa/Lagos', true)
    }
    return null
  })
  if (error) throw error
}

export async function signOff(
  db: MoneyDb,
  access: Access,
  raw: SignOffInput,
): Promise<ReconciliationView> {
  requireBank(access)
  const input = signOffSchema.parse(raw)
  const replay = await db
    .select()
    .from(bankReconciliations)
    .where(
      and(
        eq(bankReconciliations.organizationId, access.organizationId),
        eq(bankReconciliations.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (replay[0]) {
    // The same key for another account or month is a different request, never a replay.
    if (replay[0].bankAccountId !== input.bankAccountId || replay[0].month !== input.month) {
      throw idempotencyConflict()
    }
    return getReconciliation(db, access, {
      bankAccountId: replay[0].bankAccountId,
      month: replay[0].month,
    })
  }
  const account = await loadAccount(db, access, input.bankAccountId)
  await checkPin(db, access, account, input.pin)
  try {
    await db.transaction(async (tx) => {
      // The company's ledger lock: no journal posts while the figures are read and stored.
      await holdLedger(tx, account.company.id)
      const state = await stateOf(tx, access, account.id, input.month)
      if (state.mine) throw alreadySigned(input.month, state.mine.signedByName)
      refuse(state)
      const figures = stripWaiting(state.figures) as ReconciliationFigures
      const ledgerAccountId = account.ledgerAccountId as string
      const [row] = await tx
        .insert(bankReconciliations)
        .values({
          organizationId: access.organizationId,
          entityId: account.company.id,
          bankAccountId: account.id,
          month: input.month,
          ledgerAccountId,
          closingBalance: figures.closing.balance ?? '0.00',
          ledgerBalance: figures.ledgerBalance,
          figures,
          signedByMemberId: access.memberId,
          signedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: bankReconciliations.id })
      await recordAudit(tx, access, {
        action: 'bank_reconciliation.signed',
        entityType: 'bank_account',
        entityId: account.id,
        after: {
          reconciliationId: row?.id ?? null,
          account: account.short,
          companyName: account.company.name,
          month: input.month,
          closing: figures.closing.balance,
          ledgerBalance: figures.ledgerBalance,
          moneyIn: figures.moneyIn.total,
          moneyOut: figures.moneyOut.total,
          later: figures.later.total,
          difference: figures.difference,
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const view = await getReconciliation(db, access, {
        bankAccountId: account.id,
        month: input.month,
      })
      if (view.signed) throw alreadySigned(input.month, view.signed.byName)
    }
    throw error
  }
  return getReconciliation(db, access, { bankAccountId: account.id, month: input.month })
}

// The first blocker, as its error.
function refuse(state: State): void {
  const { account, figures } = state
  if (account.currency !== 'NGN') throw foreignAccount()
  if (!account.ledgerAccountId) throw notMapped(account.short)
  if (!figures) throw noStatement(state.month)
  if (figures.closing.balance === null) throw closingMissing()
  const signed = new Set(state.signed.map((s) => s.month))
  const earlier = state.months.find((m) => m < state.month && !signed.has(m))
  if (earlier) throw earlierMonth(earlier)
  if (account.company.latestDate <= monthLastDay(state.month)) throw monthNotOver(state.month)
  if (figures.waiting > 0) throw linesWaiting(figures.waiting)
  if (figures.difference !== null && !dec(figures.difference).isZero()) {
    throw differenceLeft(figures.difference)
  }
}
