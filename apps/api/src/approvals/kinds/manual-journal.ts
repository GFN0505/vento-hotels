// Stage 5 brick 1's approval kind `manual_journal` (decision 0027, spec "Permissions, limits and
// approvals"): every manual journal and reversal needs a yes from finance, a group admin or the owner
// who didn't draft it, with access to every hotel of the company; no amount limit. Asked from the
// journal (Submit for approval), answered in the approver's inbox with their PIN; the yes posts the
// journal in the approver's transaction. The approval row sits at the company's oldest hotel (the
// table is per hotel), and waits JOURNAL_APPROVAL_DAYS, not a desk's 30 minutes or business date.
import { createHash } from 'node:crypto'
import {
  dec,
  type FolioApprovalSubject,
  formatMoney,
  JOURNAL_APPROVAL_DAYS,
  journalTotals,
  ledgerDateLabel,
  type Permission,
  roleLabel,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { approvals } from '../../db/schema/approvals.ts'
import { members } from '../../db/schema/auth.ts'
import { ledgerAccounts, ledgerJournalLines, ledgerJournals } from '../../db/schema/ledger.ts'
import { memberProperties } from '../../db/schema/tenancy.ts'
import { companyById, requireLedger, type Tx, worksAtEvery } from '../../ledger/context.ts'
import {
  companyAccessRequired,
  companyNotFound,
  journalChanged,
  journalNotDraft,
  POST_ONLY,
  selfApproval,
} from '../../ledger/errors.ts'
import {
  loadJournal,
  postJournal,
  requireBalanced,
  requireJournalDate,
  shownStatus,
} from '../../ledger/journals.ts'
import type { Access } from '../../tenancy/access.ts'
import { recordSelfApproval } from '../owner-self-approval.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export const MANUAL_JOURNAL = {
  kind: 'manual_journal',
  permission: 'journal.post' as Permission,
  valueKind: 'amount_ngn',
} as const

export const journalExpiry = (from: Date) =>
  new Date(from.getTime() + JOURNAL_APPROVAL_DAYS * 24 * 60 * 60 * 1000)

export type EvaluatedJournal = {
  kind: 'manual_journal'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: null
  order: 'credit'
  // The journal's drafter: never its approver, even when someone else submits it.
  excluded: string | null
  // Approvers must work at every one of these hotels.
  companyHotelIds: string[]
  expiresAt: Date
}

type BindingLine = { accountId: string; propertyId: string | null; debit: string; credit: string }

// Bound to what will post: the date, memo and every line. Any change asks again.
export const journalBinding = (journal: {
  id: string
  date: string
  memo: string
  lines: BindingLine[]
}) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        'manual_journal',
        journal.id,
        journal.date,
        journal.memo,
        journal.lines.map((l) => [
          l.accountId,
          l.propertyId,
          toAmount(l.debit),
          toAmount(l.credit),
        ]),
      ]),
    )
    .digest('hex')

async function linesOf(db: Pick<Database, 'select'>, journalId: string) {
  return db
    .select({
      accountId: ledgerJournalLines.accountId,
      propertyId: ledgerJournalLines.propertyId,
      debit: ledgerJournalLines.debit,
      credit: ledgerJournalLines.credit,
      number: ledgerAccounts.number,
      name: ledgerAccounts.name,
    })
    .from(ledgerJournalLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
    .where(eq(ledgerJournalLines.journalId, journalId))
    .orderBy(asc(ledgerJournalLines.lineNo))
}

// "Dr 6150 Security ₦3,250,000.00 · Cr 2020 Accrued expenses ₦3,250,000.00"
function linesInWords(lines: Awaited<ReturnType<typeof linesOf>>): string {
  const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
  const words = lines
    .slice(0, 4)
    .map((l) =>
      dec(l.debit).greaterThan(0)
        ? `Dr ${l.number} ${l.name} ${naira(toAmount(l.debit))}`
        : `Cr ${l.number} ${l.name} ${naira(toAmount(l.credit))}`,
    )
  const more = lines.length > 4 ? ` · ${lines.length - 4} more lines` : ''
  return `${words.join(' · ')}${more}`
}

export async function evaluateManualJournal(
  db: Reader,
  access: Access,
  target: { journalId: string },
  context: Context,
): Promise<EvaluatedJournal> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const { journal, company } = await loadJournal(db, access, target.journalId)
  const [approval] = journal.approvalId
    ? await db
        .select({ status: approvals.status, expiresAt: approvals.expiresAt })
        .from(approvals)
        .where(eq(approvals.id, journal.approvalId))
    : []
  const status = shownStatus(journal, approval)
  // Asking again while it waits supersedes the earlier request (the approvals framework cancels it).
  if (journal.source === 'opening' || (status !== 'draft' && status !== 'pending_approval')) {
    throw journalNotDraft(status)
  }
  const hotel = company.hotels[0]
  if (!hotel) throw companyNotFound()
  const lines = await linesOf(db, journal.id)
  const totals = requireBalanced(lines)
  await requireJournalDate(db, company, journal.date)
  const reversal = journal.source === 'reversal'
  const [original] = journal.reversesId
    ? await db
        .select({ number: ledgerJournals.number })
        .from(ledgerJournals)
        .where(eq(ledgerJournals.id, journal.reversesId))
    : []
  const subject: FolioApprovalSubject = {
    folioAction: 'manual_journal',
    hotelName: company.name,
    guestName: journal.memo,
    reservationNumber: reversal
      ? `Reversal of ${original?.number ?? 'a journal'}`
      : 'Manual journal',
    roomNumber: null,
    folioLabel: `Dated ${ledgerDateLabel(journal.date)}`,
    amount: totals.debit,
    what: journal.memo,
    detail: linesInWords(lines),
    correction: reversal,
    reason: journal.reason,
    requesterName: access.userName,
    requesterRole: roleLabel(access.role).toLowerCase(),
    requesterLimit: null,
    deviceName: context.deviceName,
  }
  return {
    kind: 'manual_journal',
    permission: MANUAL_JOURNAL.permission,
    hotel: {
      id: hotel.id,
      name: company.name,
      businessDate: hotel.businessDate,
      timeZone: hotel.timeZone,
    },
    value: totals.debit,
    bindingHash: journalBinding({ ...journal, lines }),
    subject,
    actionKey: journal.id,
    requesterLimit: null,
    order: 'credit',
    excluded: journal.draftedByMemberId,
    companyHotelIds: company.hotels.map((h) => h.id),
    expiresAt: journalExpiry(context.now),
  }
}

// An approver for a company's journal works at every one of its hotels.
export async function coversCompany(
  db: Pick<Database, 'select'>,
  organizationId: string,
  memberId: string,
  hotelIds: readonly string[],
): Promise<boolean> {
  const [member] = await db
    .select({ role: members.role, allProperties: members.allProperties })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.organizationId, organizationId)))
  if (!member) return false
  if (member.allProperties || member.role === 'owner' || member.role === 'group_admin') return true
  if (hotelIds.length === 0) return true
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${memberProperties.propertyId})::int` })
    .from(memberProperties)
    .where(
      and(
        eq(memberProperties.memberId, memberId),
        inArray(memberProperties.propertyId, [...hotelIds]),
      ),
    )
  return (row?.n ?? 0) === new Set(hotelIds).size
}

// The journal of a manual_journal approval, locked before the approval row (the order submit takes).
export async function lockJournalRow(tx: Tx, journalId: string) {
  await tx
    .select({ id: ledgerJournals.id })
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, journalId))
    .for('update')
}

// The approver's yes posts the journal in their transaction; the drafter is named on the posting.
export async function applyJournalApproval(
  tx: Tx,
  access: Access,
  row: { id: string; actionKey: string; bindingHash: string; requesterName: string },
  now: Date,
) {
  const [journal] = await tx
    .select()
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, row.actionKey))
    .for('update')
  if (journal?.status !== 'pending_approval' || journal.approvalId !== row.id) {
    throw journalChanged()
  }
  // Under the journal's lock: whoever submitted it, its drafter never approves it.
  if (journal.draftedByMemberId === access.memberId) throw selfApproval()
  const lines = await linesOf(tx, journal.id)
  if (journalBinding({ ...journal, lines }) !== row.bindingHash) {
    throw journalChanged()
  }
  const company = await companyById(tx, access.organizationId, journal.entityId)
  if (!company) throw companyNotFound()
  // The approver answers for the whole company's ledger.
  if (!worksAtEvery(access, company)) throw companyAccessRequired(company.name)
  await recordAudit(tx, access, {
    action: 'journal.approved',
    entityType: 'ledger_journal',
    entityId: journal.id,
    approverMemberId: access.memberId,
    after: {
      approvalId: row.id,
      memo: journal.memo,
      amount: journalTotals(lines).debit,
      draftedByName: journal.draftedByName,
      approverName: access.userName,
    },
  })
  const posted = await postJournal(tx, access, journal.id, company, {
    memberId: access.memberId,
    name: access.userName,
    approvalId: row.id,
  })
  await tx
    .update(approvals)
    .set({
      usedAt: now,
      usedEntityType: 'ledger_journal',
      usedEntityId: posted.id,
      usedReference: posted.number,
      updatedAt: now,
    })
    .where(eq(approvals.id, row.id))
}

// Decision 0041: the owner's own journal (or reversal) posts at once, self-approved, with the same
// checks a request makes. One still waiting from before is posted too, its request cancelled, so
// nothing is left in anyone's inbox. A journal already posted answers as it is (a retry).
export async function postOwnJournal(
  db: Pick<Database, 'select' | 'execute' | 'transaction'>,
  access: Access,
  journalId: string,
): Promise<void> {
  const peek = await loadJournal(db, access, journalId)
  if (peek.journal.status === 'posted') return
  await evaluateManualJournal(db, access, { journalId }, { now: new Date(), deviceName: null })
  const company = peek.company
  if (!worksAtEvery(access, company)) throw companyAccessRequired(company.name)
  await db.transaction(async (tx) => {
    await lockJournalRow(tx, journalId)
    const [current] = await tx
      .select({ status: ledgerJournals.status, approvalId: ledgerJournals.approvalId })
      .from(ledgerJournals)
      .where(eq(ledgerJournals.id, journalId))
    if (current?.status === 'pending_approval' && current.approvalId) {
      const cancelled = await tx
        .update(approvals)
        .set({
          status: 'cancelled',
          reason: 'Posted by the owner',
          draft: null,
          updatedAt: new Date(),
        })
        .where(and(eq(approvals.id, current.approvalId), eq(approvals.status, 'pending')))
        .returning({ id: approvals.id, propertyId: approvals.propertyId })
      for (const row of cancelled) {
        await recordAudit(tx, access, {
          action: 'approval.cancelled',
          entityType: 'approval',
          entityId: row.id,
          propertyId: row.propertyId,
          reason: 'Posted by the owner',
          before: { status: 'pending' },
          after: { status: 'cancelled' },
        })
      }
    }
    const posted = await postJournal(tx, access, journalId, company, {
      memberId: access.memberId,
      name: access.userName,
      approvalId: null,
      selfApproved: true,
    })
    await recordSelfApproval(tx, access, {
      kind: 'manual_journal',
      kindLabel: posted.source === 'reversal' ? 'Journal reversal' : 'Manual journal',
      entityType: 'ledger_journal',
      entityId: posted.id,
      reference: posted.number,
      amount: posted.totalDebit,
      hotel: null,
      company: { id: company.id, name: company.name },
      reason: posted.reason,
    })
  })
}
