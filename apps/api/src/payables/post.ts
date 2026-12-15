// One journal per payables event (spec: "Behind the scenes"): source `bill`, `bill_payment` or
// `petty_cash` (or `reversal` for a void or a payment reversed), balanced, posted at once in the
// event's own transaction, numbered from the company's gapless counter and dated by the document
// (bill date, payment date, expense date): never after the company's latest business date nor in a
// locked month (ledger/journals.ts requireJournalDate). These are system journals from a document,
// so unlike a manual journal they raise no `manual_journal` exception, and they are reversed only
// from their document (void the bill, reverse the payment).
import { dec, type JournalSource, journalNumber, journalTotals } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../db/schema/ledger.ts'
import { accountLabel } from '../ledger/accounts.ts'
import { type Company, holdLedger } from '../ledger/context.ts'
import {
  accountArchived,
  journalNotFound,
  journalUnbalanced,
  numberingMissing,
} from '../ledger/errors.ts'
import { type CleanLine, nextNumber, requireJournalDate } from '../ledger/journals.ts'
import { requireOpenDate } from '../ledger/periods.ts'
import type { Access } from '../tenancy/access.ts'
import type { Tx } from './context.ts'

export type DocumentJournal = {
  date: string
  source: JournalSource
  memo: string
  lines: CleanLine[]
  idempotencyKey: string
  reversesId?: string | null
  reason?: string | null
  importJobId?: string | null
  // A payroll run's journal is dated its month's last day and is often approved before that day
  // comes (plan ⚑ 3): only its month must be open, not the date reached.
  ahead?: boolean
}

export type Posted = { id: string; number: string }

// Lines with a zero amount on both sides are dropped (a bill with no VAT has no VAT line).
const live = (lines: CleanLine[]) =>
  lines.filter((l) => !dec(l.debit).isZero() || !dec(l.credit).isZero())

export async function postDocument(
  tx: Tx,
  access: Access,
  company: Company,
  doc: DocumentJournal,
): Promise<Posted> {
  await holdLedger(tx, company.id)
  if (doc.ahead) await requireOpenDate(tx, company.id, doc.date)
  else await requireJournalDate(tx, company, doc.date)
  const lines = live(doc.lines)
  const totals = journalTotals(lines)
  if (!totals.balanced || lines.length < 2) throw journalUnbalanced(totals.difference)
  const ids = [...new Set(lines.map((l) => l.accountId))]
  const accounts = await tx
    .select({
      id: ledgerAccounts.id,
      number: ledgerAccounts.number,
      name: ledgerAccounts.name,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, company.id), inArray(ledgerAccounts.id, ids)))
  const archived = accounts.find((a) => a.archivedAt)
  if (archived) throw accountArchived(accountLabel(archived))
  if (!company.prefix) throw numberingMissing(company.name)
  const [made] = await tx
    .insert(ledgerJournals)
    .values({
      organizationId: access.organizationId,
      entityId: company.id,
      date: doc.date,
      source: doc.source,
      memo: doc.memo.slice(0, 200),
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      reversesId: doc.reversesId ?? null,
      reason: doc.reason ?? null,
      importJobId: doc.importJobId ?? null,
      draftedByMemberId: access.memberId,
      draftedByName: access.userName,
      idempotencyKey: doc.idempotencyKey,
    })
    .returning()
  if (!made) throw journalNotFound()
  await tx.insert(ledgerJournalLines).values(
    lines.map((line, index) => ({
      organizationId: access.organizationId,
      entityId: company.id,
      journalId: made.id,
      lineNo: index + 1,
      ...line,
    })),
  )
  const n = await nextNumber(tx, access.organizationId, company.id, doc.date.slice(0, 7))
  const number = journalNumber(company.prefix, doc.date, n)
  const now = new Date()
  await tx
    .update(ledgerJournals)
    .set({ status: 'posted', number, postedAt: now, version: made.version + 1, updatedAt: now })
    .where(eq(ledgerJournals.id, made.id))
  await recordAudit(tx, access, {
    action: 'journal.posted',
    entityType: 'ledger_journal',
    entityId: made.id,
    before: { status: 'draft' },
    after: {
      entityId: company.id,
      companyName: company.name,
      number,
      date: doc.date,
      memo: made.memo,
      source: doc.source,
      amount: totals.debit,
      draftedByName: access.userName,
      approverName: null,
      reversesId: doc.reversesId ?? null,
    },
  })
  return { id: made.id, number }
}

// The reversing journal of a posted one: each line's sides swapped, dated `date`, with the reason.
export async function reverseDocument(
  tx: Tx,
  access: Access,
  company: Company,
  original: { journalId: string; date: string; reason: string; idempotencyKey: string },
): Promise<Posted> {
  const [journal] = await tx
    .select()
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, original.journalId))
  if (!journal) throw journalNotFound()
  const lines = await tx
    .select()
    .from(ledgerJournalLines)
    .where(eq(ledgerJournalLines.journalId, journal.id))
  const swapped: CleanLine[] = lines
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l) => ({
      accountId: l.accountId,
      propertyId: l.propertyId,
      department: l.department,
      debit: l.credit,
      credit: l.debit,
      memo: l.memo,
    }))
  const posted = await postDocument(tx, access, company, {
    date: original.date,
    source: 'reversal',
    memo: `Reversal of ${journal.number ?? 'journal'}: ${journal.memo}`,
    lines: swapped,
    reversesId: journal.id,
    reason: original.reason,
    idempotencyKey: original.idempotencyKey,
  })
  await recordAudit(tx, access, {
    action: 'journal.reversed',
    entityType: 'ledger_journal',
    entityId: journal.id,
    reason: original.reason,
    after: { number: journal.number, reversedBy: posted.number, date: original.date },
  })
  return posted
}
