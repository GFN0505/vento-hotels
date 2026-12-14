// The ledger posts itself (spec: docs/specs/stage-5-ledger-posts.md, decision 0040): one journal per
// hotel per closed business date, source `night_audit`, in the ledger of the company that owned the
// hotel that day (frozen on the day close), dated the business date, the hotel on every line. Posted
// by the `ledger.post-day` job after night audit's roll commits, and by `ledger.backfill`, never
// inside the roll, so a missing mapping never stops a night: it lands in Suspense instead.
//
// Idempotent: under the company's ledger lock, a journal already there for the company, hotel and
// date is the answer (a unique index backs it). A date in a locked month isn't posted: the exception
// `ledger_post_blocked` names the hotel and date once, and reopening the month and running the job
// again posts it. No approval: the day close is the control. The actor is the job ("Night audit").
import {
  type DayCloseFigures,
  dayCloseMemo,
  journalNumber,
  journalTotals,
  ledgerDateLabel,
  maskAccountNumber,
  monthLabel,
  monthOf,
  newId,
  stateCodeOf,
} from '@vento/shared'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { invoiceCounters } from '../db/schema/city-ledger.ts'
import { bankAccounts, posTerminals, taxes } from '../db/schema/finance.ts'
import { auditEvents } from '../db/schema/governance.ts'
import {
  ledgerAccounts,
  ledgerJournalLines,
  ledgerJournals,
  ledgerMappings,
} from '../db/schema/ledger.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { ensureChart } from './chart.ts'
import { type Company, companyById, holdLedger, type Tx } from './context.ts'
import { type DayInput, dayEntries, type Item, type Resolver, toLines } from './day-lines.ts'
import {
  chargeRows,
  chargeTaxRows,
  creditNoteRows,
  type Day,
  depositsBefore,
  folioPaymentRows,
  guestLedgerRows,
  outletBills,
  outletPaymentRows,
  receiptRows,
  whtRows,
} from './day-rows.ts'
import { nextNumber } from './journals.ts'
import { lockedThrough } from './periods.ts'

export const NIGHT_AUDIT_ACTOR = 'Night audit'

export type PostDayResult =
  | { status: 'posted'; journalId: string; number: string }
  | { status: 'already'; journalId: string }
  | { status: 'blocked'; month: string }
  | { status: 'no_close' | 'finance_off' | 'nothing' | 'no_numbering' | 'before_opening' }

export type PostOptions = {
  // VENTO_ALL_FEATURES (development and browser tests).
  allFeatures?: boolean | undefined
  // The demo seed posts regardless of the switch.
  force?: boolean
}

const systemActor = (organizationId: string): Actor => ({
  organizationId,
  userId: '',
  memberId: '',
  userName: NIGHT_AUDIT_ACTOR,
})

export async function financeOn(
  db: Pick<Database, 'select'>,
  organizationId: string,
  options: PostOptions,
): Promise<boolean> {
  if (options.force) return true
  return (await loadFeatures(db, organizationId, options.allFeatures)).includes('finance')
}

// The company the day close names, even if it no longer owns any hotel (a hotel moved on).
async function postingCompany(
  db: Pick<Database, 'select'>,
  organizationId: string,
  entityId: string,
): Promise<Company | null> {
  const company = await companyById(db, organizationId, entityId)
  if (company) return company
  const [entity] = await db
    .select({ id: entities.id, name: entities.name, prefix: invoiceCounters.prefix })
    .from(entities)
    .leftJoin(invoiceCounters, eq(invoiceCounters.entityId, entities.id))
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, organizationId)))
  return entity ? { ...entity, hotels: [], latestDate: '9999-12-31' } : null
}

async function existing(tx: Tx, entityId: string, d: Day) {
  const [row] = await tx
    .select({ id: ledgerJournals.id })
    .from(ledgerJournals)
    .where(
      and(
        eq(ledgerJournals.entityId, entityId),
        eq(ledgerJournals.propertyId, d.propertyId),
        eq(ledgerJournals.businessDate, d.businessDate),
        eq(ledgerJournals.source, 'night_audit'),
      ),
    )
  return row
}

// Every account a line can land on: the mapping (active accounts only), Guest ledger and Suspense.
async function resolverFor(tx: Tx, entityId: string): Promise<Resolver> {
  const mapped = await tx
    .select({ kind: ledgerMappings.kind, key: ledgerMappings.key, accountId: ledgerAccounts.id })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(and(eq(ledgerMappings.entityId, entityId), isNull(ledgerAccounts.archivedAt)))
  const byItem = new Map(mapped.map((m) => [`${m.kind}|${m.key}`, m.accountId]))
  const roles = await tx
    .select({ id: ledgerAccounts.id, role: ledgerAccounts.role })
    .from(ledgerAccounts)
    .where(
      and(
        eq(ledgerAccounts.entityId, entityId),
        inArray(ledgerAccounts.role, ['guest_ledger', 'suspense']),
      ),
    )
  const role = (name: string) => {
    const found = roles.find((r) => r.role === name)
    if (!found) throw new Error(`The company's ${name} account is missing`)
    return found.id
  }
  return {
    accountFor: (item: Item) => byItem.get(`${item.kind}|${item.key}`) ?? null,
    guestLedger: role('guest_ledger'),
    suspense: role('suspense'),
  }
}

// Terminal and bank account names for memos, and the hotel's taxes by name (POS snapshots).
async function namesFor(tx: Tx, organizationId: string, propertyId: string) {
  const labels = new Map<string, string>()
  const terminals = await tx
    .select({ id: posTerminals.id, name: posTerminals.name })
    .from(posTerminals)
    .where(eq(posTerminals.propertyId, propertyId))
  for (const t of terminals) labels.set(t.id, t.name)
  const banks = await tx
    .select({
      id: bankAccounts.id,
      bank: bankAccounts.bankName,
      number: bankAccounts.accountNumber,
    })
    .from(bankAccounts)
    .where(eq(bankAccounts.organizationId, organizationId))
  for (const b of banks) labels.set(b.id, `${b.bank} ${maskAccountNumber(b.number)}`)
  const [hotel] = await tx
    .select({ state: properties.state })
    .from(properties)
    .where(eq(properties.id, propertyId))
  const state = stateCodeOf(hotel?.state ?? '')
  const own = await tx
    .select({ id: taxes.id, name: taxes.name })
    .from(taxes)
    .where(
      and(
        eq(taxes.organizationId, organizationId),
        or(
          eq(taxes.kind, 'vat'),
          state ? and(eq(taxes.kind, 'state_tax'), eq(taxes.stateCode, state)) : undefined,
          and(eq(taxes.kind, 'service_charge'), eq(taxes.propertyId, propertyId)),
        ),
      ),
    )
  return { labels, taxIdByName: new Map(own.map((t) => [t.name, t.id])) }
}

async function dayInput(
  tx: Tx,
  d: Day,
  entityId: string,
  hotelName: string,
  figures: DayCloseFigures,
): Promise<DayInput> {
  const names = await namesFor(tx, d.organizationId, d.propertyId)
  return {
    propertyId: d.propertyId,
    hotelName,
    charges: await chargeRows(tx, d),
    chargeTaxes: await chargeTaxRows(tx, d),
    guestLedger: await guestLedgerRows(tx, d),
    folioPayments: await folioPaymentRows(tx, d),
    outletBills: await outletBills(tx, d),
    outletPayments: await outletPaymentRows(tx, d),
    receipts: await receiptRows(tx, d, entityId),
    wht: await whtRows(tx, d, entityId),
    creditNotes: await creditNoteRows(tx, d, entityId),
    depositsHeld: figures.depositsHeld,
    depositsBefore: await depositsBefore(tx, d),
    ...names,
  }
}

// Why a closed date can't post: its month is locked, or the company has no invoice prefix to number
// its journals with (Settings › Companies).
export type BlockedReason = 'month_locked' | 'no_numbering'

// Once per company, hotel, date and reason: the company's exception for the owner's report.
async function recordBlocked(
  tx: Tx,
  company: Company,
  d: Day,
  hotelName: string,
  reason: BlockedReason,
) {
  const month = monthOf(d.businessDate)
  const [seen] = await tx
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, d.organizationId),
        eq(auditEvents.action, 'journal.post_blocked'),
        eq(auditEvents.entityId, company.id),
        sql`${auditEvents.after}->>'propertyId' = ${d.propertyId}`,
        sql`${auditEvents.after}->>'businessDate' = ${d.businessDate}`,
        sql`${auditEvents.after}->>'reason' = ${reason}`,
      ),
    )
    .limit(1)
  if (seen) return
  await recordAudit(tx, systemActor(d.organizationId), {
    action: 'journal.post_blocked',
    entityType: 'entity',
    entityId: company.id,
    after: {
      exception: 'ledger_post_blocked',
      reason,
      entityId: company.id,
      companyName: company.name,
      propertyId: d.propertyId,
      hotelName,
      businessDate: d.businessDate,
      dateLabel: ledgerDateLabel(d.businessDate),
      month,
      monthLabel: monthLabel(month),
    },
  })
}

// The date of the company's posted opening balances (its last day on the old system), if any.
export async function openingDate(db: Pick<Database, 'select'>, entityId: string) {
  const [row] = await db
    .select({ date: sql<string | null>`max(${ledgerJournals.date})::text` })
    .from(ledgerJournals)
    .where(
      and(
        eq(ledgerJournals.entityId, entityId),
        eq(ledgerJournals.source, 'opening'),
        eq(ledgerJournals.status, 'posted'),
      ),
    )
  return row?.date ?? null
}

// Writes and posts the journal in the caller's transaction (the company's ledger lock held).
async function writeJournal(
  tx: Tx,
  company: Company & { prefix: string },
  d: Day,
  hotelName: string,
  input: DayInput,
): Promise<PostDayResult> {
  const lines = toLines(dayEntries(input), await resolverFor(tx, company.id), d.propertyId)
  const totals = journalTotals(lines)
  // A day with nothing on the books (no charge, payment or deposit) has no journal to post.
  if (lines.length < 2 || !totals.balanced) return { status: 'nothing' }
  const n = await nextNumber(tx, d.organizationId, company.id, monthOf(d.businessDate))
  const number = journalNumber(company.prefix, d.businessDate, n)
  const memo = dayCloseMemo(hotelName, d.businessDate)
  const [draft] = await tx
    .insert(ledgerJournals)
    .values({
      organizationId: d.organizationId,
      entityId: company.id,
      date: d.businessDate,
      source: 'night_audit',
      memo,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      propertyId: d.propertyId,
      businessDate: d.businessDate,
      draftedByName: NIGHT_AUDIT_ACTOR,
      idempotencyKey: newId(),
    })
    .returning({ id: ledgerJournals.id })
  if (!draft) throw new Error('journal not written')
  await tx.insert(ledgerJournalLines).values(
    lines.map((line, index) => ({
      organizationId: d.organizationId,
      entityId: company.id,
      journalId: draft.id,
      lineNo: index + 1,
      ...line,
    })),
  )
  const now = new Date()
  await tx
    .update(ledgerJournals)
    .set({ status: 'posted', number, postedAt: now, version: 2, updatedAt: now })
    .where(eq(ledgerJournals.id, draft.id))
  await recordAudit(tx, systemActor(d.organizationId), {
    action: 'journal.posted',
    entityType: 'ledger_journal',
    entityId: draft.id,
    propertyId: d.propertyId,
    businessDate: d.businessDate,
    before: { status: 'none' },
    after: {
      entityId: company.id,
      companyName: company.name,
      number,
      date: d.businessDate,
      memo,
      source: 'night_audit',
      hotelName,
      amount: totals.debit,
      lines: lines.length,
      unmapped: lines.filter((l) => l.unmappedKind).length,
    },
  })
  return { status: 'posted', journalId: draft.id, number }
}

// Posts one hotel's closed business date. Safe to call any number of times, at once or later.
export async function postDay(
  db: Database,
  d: Day,
  options: PostOptions = {},
): Promise<PostDayResult> {
  const [close] = await db
    .select()
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, d.organizationId),
        eq(dayCloses.propertyId, d.propertyId),
        eq(dayCloses.businessDate, d.businessDate),
      ),
    )
  if (!close) return { status: 'no_close' }
  if (!(await financeOn(db, d.organizationId, options))) return { status: 'finance_off' }
  const company = await postingCompany(db, d.organizationId, close.entityId)
  if (!company) return { status: 'no_close' }
  await ensureChart(db, d.organizationId, company)
  const [hotel] = await db
    .select({ name: properties.name })
    .from(properties)
    .where(eq(properties.id, d.propertyId))
  const hotelName = hotel?.name ?? 'Hotel'
  try {
    return await db.transaction(async (tx) => {
      await holdLedger(tx, company.id)
      const found = await existing(tx, company.id, d)
      if (found) return { status: 'already' as const, journalId: found.id }
      // On or before the opening balances' date the old system's trial balance already holds the
      // day: posting it would count its revenue and payments twice.
      const opening = await openingDate(tx, company.id)
      if (opening && d.businessDate <= opening) return { status: 'before_opening' as const }
      const month = monthOf(d.businessDate)
      const through = await lockedThrough(tx, company.id)
      if (through && month <= through) {
        await recordBlocked(tx, company, d, hotelName, 'month_locked')
        return { status: 'blocked' as const, month }
      }
      const prefix = company.prefix
      if (!prefix) {
        await recordBlocked(tx, company, d, hotelName, 'no_numbering')
        return { status: 'no_numbering' as const }
      }
      const input = await dayInput(tx, d, company.id, hotelName, close.figures as DayCloseFigures)
      return writeJournal(tx, { ...company, prefix }, d, hotelName, input)
    })
  } catch (error) {
    // Another worker posted it between our check and our insert: theirs is the journal.
    if (!isUniqueViolation(error)) throw error
    const again = await db.transaction(async (tx) => existing(tx, company.id, d))
    if (!again) throw error
    return { status: 'already', journalId: again.id }
  }
}
