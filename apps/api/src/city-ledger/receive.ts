// Receive to city ledger from an imported bank line, Undo, Reverse, the suggestions, the preview and
// the account page's receivable lines (spec: "Receive to city ledger", owner's answer to question 4:
// from a bank line only). A receipt is per company: the company is the line's bank account's, and
// the receiver must work at every active hotel that company owns. Never automatic: the matching run
// never receives a line, because a receipt changes what a company owes. Lock order: the receipt's
// hotel FOR SHARE (2), the account row (2e), then the line FOR UPDATE, then the receipt (undo and
// reverse). Since Stage 5 brick 3 a receipt is allocated when received (allocate.ts): to the
// invoices the Allocate panel names, else oldest first; Undo and Reverse release its allocations
// and WHT with it.
import {
  type AccountSuggestion,
  dec,
  formatAccountNumber,
  MATCH_UNDO_SECONDS,
  namesSender,
  newId,
  parseAccountNumber,
  type ReceiptView,
  type ReceivableLine,
  type ReceiveInput,
  type ReceivePreview,
  receiveSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { requireLinesOpen } from '../bank/months.ts'
import { cityLedgerInvoices, cityLedgerReceipts } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { statementLines } from '../db/schema/matching.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import {
  hashOf,
  inMoneyTransaction,
  type MoneyDb,
  type Reader,
  type Tx,
} from '../folios/context.ts'
import { noPermission } from '../folios/errors.ts'
import { idIn, loadLines, type PoolLine, shortAccount } from '../matching/pool.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import {
  appliedNow,
  auditAllocation,
  companyLedger,
  oldestFirst,
  openInvoicesFor,
  receiptSource,
  releaseReceiptRows,
  writeAllocation,
} from './allocate.ts'
import { invoiceLabel, receiptAllocation } from './balances.ts'
import {
  accountArchived,
  accountNotFound,
  companyAccessRequired,
  hotelNotOfCompany,
  lineNotFound,
  lineNotNaira,
  lineNotUnmatched,
  notACompanyLine,
  notYourReceipt,
  RECEIVE_ONLY,
  receiptNotFound,
  receiptReversed,
  receiptUndoExpired,
} from './errors.ts'

// A second of grace for the network, as brick 11's match undo.
const UNDO_GRACE_SECONDS = 2

export function requireReceive(access: Access): void {
  requireFeature(access, 'front_desk')
  // `city_ledger.receive` is never allowed in a PIN session (tenancy/access.ts).
  if (!can(access, 'city_ledger.receive')) throw noPermission(RECEIVE_ONLY)
}

// --- Companies ---------------------------------------------------------------------------------------

export type Company = {
  id: string
  name: string
  hotels: { id: string; name: string; businessDate: string; timeZone: string; live: boolean }[]
}

export async function companyOf(
  db: Reader,
  organizationId: string,
  entityId: string,
): Promise<Company> {
  const [entity] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, organizationId)))
  if (!entity) throw lineNotFound()
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
      liveSince: properties.liveSince,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, organizationId),
        eq(properties.entityId, entityId),
        isNull(properties.archivedAt),
      ),
    )
  return {
    ...entity,
    hotels: hotels.map((h) => ({ ...h, live: h.liveSince !== null })),
  }
}

// Receiving and statements need every active hotel the company owns (as brick 3's bank accounts).
export const worksAtEvery = (access: Access, company: Company) =>
  access.allProperties || company.hotels.every((h) => access.propertyIds.includes(h.id))

export function requireCompanyAccess(access: Access, company: Company): void {
  if (!worksAtEvery(access, company)) throw companyAccessRequired(company.name)
}

// Each bank account's company.
async function entityOfAccounts(db: Reader, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const rows = await db
    .select({ id: bankAccounts.id, entityId: bankAccounts.entityId })
    .from(bankAccounts)
    .where(and(eq(bankAccounts.organizationId, organizationId), inArray(bankAccounts.id, [...ids])))
  return new Map(rows.map((row) => [row.id, row.entityId]))
}

async function lineOf(db: Reader, access: Access, lineId: string) {
  const [line] = await loadLines(db, access.organizationId, sql`l.id = ${lineId}::uuid`)
  if (!line) throw lineNotFound()
  if (line.kind !== 'bank' || !line.bankAccountId || line.direction !== 'in')
    throw notACompanyLine()
  const entityId = (await entityOfAccounts(db, access.organizationId, [line.bankAccountId])).get(
    line.bankAccountId,
  )
  if (!entityId) throw notACompanyLine()
  return { line, entityId }
}

// --- Labels --------------------------------------------------------------------------------------

export { invoiceLabel } from './balances.ts'

// --- Suggestions ---------------------------------------------------------------------------------

type AccountLite = { id: string; number: number; name: string }

const INVOICE_NUMBER = /\b([A-Z]{2,5})[\s-]?(\d{6})\b/g

function invoiceNumbersIn(text: string): string[] {
  return [...text.toUpperCase().matchAll(INVOICE_NUMBER)].map((m) => `${m[1]}-${m[2]}`)
}

const textOf = (line: Pick<PoolLine, 'narration' | 'reference'>) =>
  [line.narration, line.reference].filter(Boolean).join(' ')

// For each line, the account it most likely pays and why: its account number, an issued invoice
// number of the line's company, or the account's name. Only suggested, never received by itself.
export async function suggestionsFor(
  db: Reader,
  organizationId: string,
  lines: readonly (Pick<PoolLine, 'id' | 'narration' | 'reference'> & { entityId: string })[],
): Promise<Map<string, AccountSuggestion>> {
  const out = new Map<string, AccountSuggestion>()
  if (lines.length === 0) return out
  const accounts: AccountLite[] = await db
    .select({
      id: corporateAccounts.id,
      number: corporateAccounts.number,
      name: corporateAccounts.name,
    })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, organizationId),
        isNull(corporateAccounts.archivedAt),
      ),
    )
  if (accounts.length === 0) return out
  const wanted = [...new Set(lines.flatMap((line) => invoiceNumbersIn(textOf(line))))]
  const invoices = wanted.length
    ? await db
        .select({
          numberText: cityLedgerInvoices.numberText,
          entityId: cityLedgerInvoices.entityId,
          accountId: cityLedgerInvoices.accountId,
        })
        .from(cityLedgerInvoices)
        .where(
          and(
            eq(cityLedgerInvoices.organizationId, organizationId),
            eq(cityLedgerInvoices.kind, 'stay'),
            eq(cityLedgerInvoices.status, 'issued'),
            inArray(cityLedgerInvoices.numberText, wanted),
          ),
        )
    : []
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const byNumber = new Map(accounts.map((a) => [a.number, a]))
  const view = (account: AccountLite, reason: AccountSuggestion['reason']): AccountSuggestion => ({
    accountId: account.id,
    number: formatAccountNumber(account.number),
    name: account.name,
    reason,
  })
  for (const line of lines) {
    const text = textOf(line)
    const number = parseAccountNumber(text)
    const byAccount = number !== null ? byNumber.get(number) : undefined
    if (byAccount) {
      out.set(line.id, view(byAccount, 'account_number'))
      continue
    }
    const numbers = invoiceNumbersIn(text)
    const invoice = invoices.find(
      (i) => numbers.includes(i.numberText) && i.entityId === line.entityId,
    )
    const invoiced = invoice ? byId.get(invoice.accountId) : undefined
    if (invoiced) {
      out.set(line.id, view(invoiced, 'invoice_number'))
      continue
    }
    const named = accounts.find((a) => namesSender(a.name, line.narration))
    if (named) out.set(line.id, view(named, 'name'))
  }
  return out
}

export async function suggestAccounts(
  db: Reader,
  access: Access,
  input: { lineId: string },
): Promise<{ items: AccountSuggestion[] }> {
  requireReceive(access)
  const { line, entityId } = await lineOf(db, access, input.lineId)
  requireCompanyAccess(access, await companyOf(db, access.organizationId, entityId))
  const found = await suggestionsFor(db, access.organizationId, [{ ...line, entityId }])
  const one = found.get(line.id)
  return { items: one ? [one] : [] }
}

// The Money in row's suggestion and Receive action (matching's lines list): only for readers who
// can receive for the line's company, on unmatched naira bank lines.
export async function receiveHintsFor(
  db: Reader,
  access: Access,
  lines: readonly PoolLine[],
  hotelArchivedNow: boolean,
): Promise<Map<string, { canReceive: boolean; suggestion: AccountSuggestion | null }>> {
  const out = new Map<string, { canReceive: boolean; suggestion: AccountSuggestion | null }>()
  if (!can(access, 'city_ledger.receive') || hotelArchivedNow) return out
  const candidates = lines.filter(
    (l) => l.kind === 'bank' && l.bankAccountId && l.currency === 'NGN' && l.status === 'unmatched',
  )
  const entityOf = await entityOfAccounts(db, access.organizationId, [
    ...new Set(candidates.map((l) => l.bankAccountId as string)),
  ])
  const companies = new Map<string, Company>()
  for (const entityId of new Set(entityOf.values())) {
    companies.set(entityId, await companyOf(db, access.organizationId, entityId))
  }
  const receivable = candidates
    .map((line) => ({ ...line, entityId: entityOf.get(line.bankAccountId as string) ?? '' }))
    .filter((line) => {
      const company = companies.get(line.entityId)
      return company !== undefined && worksAtEvery(access, company)
    })
  const suggestions = await suggestionsFor(db, access.organizationId, receivable)
  for (const line of receivable) {
    out.set(line.id, { canReceive: true, suggestion: suggestions.get(line.id) ?? null })
  }
  return out
}

// --- Preview -------------------------------------------------------------------------------------

export async function accountRow(db: Reader, organizationId: string, accountId: string) {
  const [row] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, organizationId),
      ),
    )
  if (!row) throw accountNotFound()
  return row
}

export async function previewReceipt(
  db: Reader,
  access: Access,
  input: { lineId: string; accountId: string },
): Promise<ReceivePreview> {
  requireReceive(access)
  const { line, entityId } = await lineOf(db, access, input.lineId)
  const company = await companyOf(db, access.organizationId, entityId)
  requireCompanyAccess(access, company)
  if (line.currency !== 'NGN') throw lineNotNaira()
  const account = await accountRow(db, access.organizationId, input.accountId)
  const ledger = await companyLedger(db, access.organizationId, account.id, entityId)
  const balance = ledger.allocation.balance
  return {
    line: {
      id: line.id,
      date: line.date,
      amount: line.amount,
      currency: line.currency,
      account: shortAccount(line.bankName, line.last4),
      narration: line.narration,
    },
    entityName: company.name,
    accountName: account.name,
    owes: toAmount(balance),
    after: toAmount(dec(balance).minus(line.amount)),
    invoices: await openInvoicesFor(db, ledger, {
      ref: null,
      amount: line.amount,
      narration: line.narration,
    }),
  }
}

// --- Receive -------------------------------------------------------------------------------------

// Who holds a line now: a match, a set aside or a receipt.
async function holderOf(db: Reader, lineId: string): Promise<string | null> {
  const [row] = await db
    .execute<{ by_name: string | null }>(sql`
      select coalesce(
        (select m.by_name from payment_match_lines ml join payment_matches m on m.id = ml.match_id
          where ml.statement_line_id = ${lineId}::uuid and ml.released_at is null limit 1),
        (select a.by_name from statement_line_set_asides a
          where a.statement_line_id = ${lineId}::uuid and a.released_at is null limit 1),
        (select r.by_name from city_ledger_receipts r
          where r.statement_line_id = ${lineId}::uuid and r.reversed_at is null limit 1)
      ) as by_name`)
    .then((r) => r.rows)
  return row?.by_name ?? null
}

async function appliedOf(
  db: Reader,
  organizationId: string,
  receipt: { id: string; accountId: string; entityId: string },
) {
  const ledger = await companyLedger(db, organizationId, receipt.accountId, receipt.entityId)
  const byId = new Map(ledger.invoices.map((i) => [i.id, i]))
  const mine = receiptAllocation(ledger, receipt.id)
  return {
    balance: ledger.allocation.balance,
    applied: mine.applied.map((a) => {
      const invoice = byId.get(a.invoiceId)
      return { label: invoice ? invoiceLabel(invoice) : '', amount: a.amount }
    }),
    unallocated: mine.unallocated,
  }
}

export async function lockAccount(tx: Tx, organizationId: string, accountId: string) {
  const [row] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, organizationId),
      ),
    )
    // Lock 2e, as a settlement takes it (city-ledger/settle.ts).
    .for('no key update')
  if (!row) throw accountNotFound()
  return row
}

async function lockLine(tx: Tx, lineId: string) {
  const [row] = await tx
    .select({ status: statementLines.status })
    .from(statementLines)
    .where(eq(statementLines.id, lineId))
    .for('update')
  return row
}

export async function receive(
  db: MoneyDb,
  access: Access,
  raw: ReceiveInput,
): Promise<ReceiptView> {
  requireReceive(access)
  const input = receiveSchema.parse(raw)
  const { line, entityId } = await lineOf(db, access, input.lineId)
  const company = await companyOf(db, access.organizationId, entityId)
  requireCompanyAccess(access, company)
  const hotel = company.hotels.find((h) => h.id === input.propertyId)
  if (!hotel) {
    const [other] = await db
      .select({ name: properties.name, archivedAt: properties.archivedAt })
      .from(properties)
      .where(
        and(
          eq(properties.id, input.propertyId),
          eq(properties.organizationId, access.organizationId),
        ),
      )
    if (!other) throw hotelNotFound()
    if (other.archivedAt) throw hotelArchived()
    throw hotelNotOfCompany(other.name, company.name)
  }
  const account = await accountRow(db, access.organizationId, input.accountId)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'city_ledger_receive', hash: hashOf(input) },
    async (tx) => {
      // Step 2 (WHT posts on this hotel's business date), 2e, then the line.
      const held = await holdBookingHotel(tx, access, hotel.id)
      const locked = await lockAccount(tx, access.organizationId, account.id)
      if (locked.archivedAt) throw accountArchived(locked.name)
      const state = await lockLine(tx, line.id)
      if (!state) throw lineNotFound()
      if (state.status !== 'unmatched') throw lineNotUnmatched(await holderOf(tx, line.id))
      if (line.currency !== 'NGN') throw lineNotNaira()
      const id = newId()
      const [receipt] = await tx
        .insert(cityLedgerReceipts)
        .values({
          id,
          organizationId: access.organizationId,
          entityId,
          accountId: account.id,
          statementLineId: line.id,
          bankAccountId: line.bankAccountId as string,
          amount: line.amount,
          receivedOn: line.date,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          byMemberId: access.memberId,
          byName: access.userName,
          deviceId: access.deviceId,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!receipt) throw new Error('receipt not written')
      await tx
        .update(statementLines)
        .set({ status: 'matched' })
        .where(eq(statementLines.id, line.id))
      // Under the account's lock: the panel's rows, else oldest first.
      const ledger = await companyLedger(tx, access.organizationId, account.id, entityId)
      const rows =
        input.allocations ??
        oldestFirst(
          await openInvoicesFor(tx, ledger, {
            ref: null,
            amount: line.amount,
            narration: line.narration,
          }),
        )
      const change = await writeAllocation(tx, access, {
        source: receiptSource(receipt),
        ledger,
        rows,
        businessDate: held.businessDate,
        atReceive: true,
        reason: null,
        now: new Date(),
      })
      const after = await appliedOf(tx, access.organizationId, {
        id,
        accountId: account.id,
        entityId,
      })
      await recordAudit(tx, access, {
        action: 'city_ledger.received',
        entityType: 'city_ledger_receipt',
        entityId: id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          receiptId: id,
          lineId: line.id,
          lineDate: line.date,
          bankAccount: shortAccount(line.bankName, line.last4),
          accountId: account.id,
          accountName: account.name,
          accountNumber: formatAccountNumber(account.number),
          entityId,
          entityName: company.name,
          amount: line.amount,
          appliedTo: after.applied,
          unallocated: after.unallocated,
          balanceAfter: after.balance,
        },
      })
      await auditAllocation(tx, access, {
        source: receiptSource(receipt),
        account,
        entityName: company.name,
        businessDate: held.businessDate,
        reason: null,
        before: null,
        change,
      })
      return { propertyId: hotel.id, result: { receiptId: id } }
    },
  )
  return receiptView(db, access, result.receiptId)
}

export async function receiptRow(db: Reader, access: Access, receiptId: string) {
  const [row] = await db
    .select()
    .from(cityLedgerReceipts)
    .where(
      and(
        eq(cityLedgerReceipts.id, receiptId),
        eq(cityLedgerReceipts.organizationId, access.organizationId),
      ),
    )
  if (!row) throw receiptNotFound()
  return row
}

async function receiptView(db: Reader, access: Access, receiptId: string): Promise<ReceiptView> {
  const row = await receiptRow(db, access, receiptId)
  const account = await accountRow(db, access.organizationId, row.accountId)
  const company = await companyOf(db, access.organizationId, row.entityId)
  const after = await appliedOf(db, access.organizationId, row)
  const age = (Date.now() - row.createdAt.getTime()) / 1000
  return {
    id: row.id,
    accountId: account.id,
    accountName: account.name,
    accountNumber: formatAccountNumber(account.number),
    entityName: company.name,
    amount: row.amount,
    balanceAfter: toAmount(after.balance),
    applied: after.applied,
    unallocated: after.unallocated,
    undoSeconds:
      row.reversedAt === null && row.byMemberId === access.memberId
        ? Math.max(0, Math.ceil(MATCH_UNDO_SECONDS - age))
        : 0,
  }
}

// --- Undo and reverse ----------------------------------------------------------------------------

type Release = { kind: 'undo' } | { kind: 'reverse'; reason: string }

async function release(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; receiptId: string },
  how: Release,
): Promise<{ ok: boolean }> {
  requireReceive(access)
  const found = await receiptRow(db, access, input.receiptId)
  const company = await companyOf(db, access.organizationId, found.entityId)
  requireCompanyAccess(access, company)
  const hotel = company.hotels.find((h) => h.id === found.propertyId) ?? company.hotels[0]
  const businessDate = hotel?.businessDate ?? found.businessDate
  await inMoneyTransaction(
    db,
    access,
    {
      key: input.idempotencyKey,
      kind: how.kind === 'undo' ? 'city_ledger_receipt_undo' : 'city_ledger_receipt_reverse',
      hash: hashOf({ ...input, ...(how.kind === 'reverse' ? { reason: how.reason } : {}) }),
    },
    async (tx) => {
      if (hotel) await holdBookingHotel(tx, access, hotel.id)
      const account = await lockAccount(tx, access.organizationId, found.accountId)
      await lockLine(tx, found.statementLineId)
      // A line in a signed bank month stays as it was signed (Stage 5 brick 7).
      await requireLinesOpen(tx, [found.statementLineId])
      const [receipt] = await tx
        .select()
        .from(cityLedgerReceipts)
        .where(eq(cityLedgerReceipts.id, found.id))
        .for('update')
      if (!receipt) throw receiptNotFound()
      if (receipt.reversedAt) {
        throw receiptReversed(
          receipt.reversedByName,
          receipt.reversedAt,
          hotel?.timeZone ?? 'Africa/Lagos',
        )
      }
      const now = new Date()
      if (how.kind === 'undo') {
        if (receipt.byMemberId !== access.memberId) throw notYourReceipt()
        const age = (now.getTime() - receipt.createdAt.getTime()) / 1000
        if (age > MATCH_UNDO_SECONDS + UNDO_GRACE_SECONDS) throw receiptUndoExpired()
      }
      const reason = how.kind === 'reverse' ? how.reason.trim() : null
      const before = appliedNow(
        await companyLedger(tx, access.organizationId, receipt.accountId, receipt.entityId),
        { kind: 'receipt', id: receipt.id },
      )
      // Its allocations and WHT go with it (WHT reverses in the ledger on this business date).
      await releaseReceiptRows(
        tx,
        access,
        receipt.id,
        businessDate,
        reason ?? 'Receipt undone',
        now,
      )
      await tx
        .update(cityLedgerReceipts)
        .set({
          releaseKind: how.kind,
          reversedAt: now,
          reversedByMemberId: access.memberId,
          reversedByName: access.userName,
          reverseReason: reason,
          reverseBusinessDate: businessDate,
          updatedAt: now,
        })
        .where(eq(cityLedgerReceipts.id, receipt.id))
      await tx
        .update(statementLines)
        .set({ status: 'unmatched' })
        .where(eq(statementLines.id, receipt.statementLineId))
      const [line] = await loadLines(
        tx,
        access.organizationId,
        idIn('l.id', [receipt.statementLineId]),
      )
      const facts = {
        receiptId: receipt.id,
        lineId: receipt.statementLineId,
        lineDate: receipt.receivedOn,
        bankAccount: line ? shortAccount(line.bankName, line.last4) : null,
        accountId: account.id,
        accountName: account.name,
        accountNumber: formatAccountNumber(account.number),
        entityId: receipt.entityId,
        entityName: company.name,
        amount: receipt.amount,
        receivedBy: receipt.byName,
        released: before,
      }
      await recordAudit(tx, access, {
        action: how.kind === 'undo' ? 'city_ledger.receipt_undone' : 'city_ledger.receipt_reversed',
        entityType: 'city_ledger_receipt',
        entityId: receipt.id,
        propertyId: receipt.propertyId,
        businessDate,
        reason,
        before: { released: false },
        after:
          how.kind === 'undo'
            ? facts
            : {
                ...facts,
                exception: 'match_undone',
                kind: 'city_ledger_receipt',
                liveProperty: hotel?.live ?? false,
              },
      })
      return { propertyId: receipt.propertyId, result: { ok: true } }
    },
  )
  return { ok: true }
}

export const undoReceipt = (
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; receiptId: string },
) => release(db, access, input, { kind: 'undo' })

export const reverseReceipt = (
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; receiptId: string; reason: string },
) => release(db, access, input, { kind: 'reverse', reason: input.reason })

// --- The account page's Receive payment ----------------------------------------------------------

export async function receivableLines(
  db: Reader,
  access: Access,
  input: { accountId: string; propertyId?: string | undefined },
): Promise<{ items: ReceivableLine[] }> {
  requireReceive(access)
  const account = await accountRow(db, access.organizationId, input.accountId)
  const entityRows = await db
    .select({ id: entities.id })
    .from(entities)
    .where(eq(entities.organizationId, access.organizationId))
  const companies: Company[] = []
  for (const row of entityRows) {
    const company = await companyOf(db, access.organizationId, row.id)
    if (company.hotels.length === 0 || !worksAtEvery(access, company)) continue
    if (input.propertyId && !company.hotels.some((h) => h.id === input.propertyId)) continue
    companies.push(company)
  }
  if (companies.length === 0) return { items: [] }
  const bank = await db
    .select({ id: bankAccounts.id, entityId: bankAccounts.entityId })
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.organizationId, access.organizationId),
        inArray(
          bankAccounts.entityId,
          companies.map((c) => c.id),
        ),
      ),
    )
  const entityOf = new Map(bank.map((b) => [b.id, b.entityId]))
  const lines = await loadLines(
    db,
    access.organizationId,
    sql`l.kind = 'bank' and l.direction = 'in' and l.status = 'unmatched' and l.currency = 'NGN' and ${idIn(
      'l.bank_account_id',
      bank.map((b) => b.id),
    )}`,
    sql`order by l.line_date desc, l.row_number, l.id limit 200`,
  )
  const withEntity = lines.map((line) => ({
    ...line,
    entityId: entityOf.get(line.bankAccountId ?? '') ?? '',
  }))
  const suggestions = await suggestionsFor(db, access.organizationId, withEntity)
  const names = new Map(companies.map((c) => [c.id, c.name]))
  const items = withEntity.map((line) => ({
    id: line.id,
    date: line.date,
    account: shortAccount(line.bankName, line.last4),
    narration: line.narration,
    amount: line.amount,
    entityName: names.get(line.entityId) ?? '',
    suggested: suggestions.get(line.id)?.accountId === account.id,
  }))
  // Suggested for this account first, then newest first (as loaded).
  return { items: [...items.filter((i) => i.suggested), ...items.filter((i) => !i.suggested)] }
}
