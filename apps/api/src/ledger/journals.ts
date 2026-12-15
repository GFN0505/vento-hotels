// Journals (spec: "Journal"): per company, a document date, a memo, a source and at least two lines.
// Drafts are edited freely; Submit for approval asks finance or the owner through the approvals
// framework (kind manual_journal, approvals/kinds/manual-journal.ts), whose yes posts the journal with
// its number. Posted journals are append-only (database triggers); a correction is a reversing
// journal, approved the same way, posted once per journal.
import {
  type DraftJournalInput,
  type JournalDetail,
  type JournalRow,
  type JournalStatus,
  journalNumber,
  journalTotals,
  type ListJournalsInput,
  ledgerDateLabel,
  listJournalsSchema,
  type Page,
  pageOffset,
  type ReverseJournalInput,
  toAmount,
  toPage,
  type UpdateJournalInput,
} from '@vento/shared'
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { selfApprovedMark } from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { approvals } from '../db/schema/approvals.ts'
import {
  ledgerAccounts,
  ledgerJournalLines,
  ledgerJournals,
  ledgerMappings,
} from '../db/schema/ledger.ts'
import { properties } from '../db/schema/tenancy.ts'
import { type Access, can } from '../tenancy/access.ts'
import { accountLabel } from './accounts.ts'
import { ensureChart } from './chart.ts'
import { type Company, holdLedger, loadCompany, requireLedger, type Tx, toIso } from './context.ts'
import {
  accountArchived,
  accountControlled,
  accountNotFound,
  hotelNotOfCompany,
  journalAlreadyReversed,
  journalChanged,
  journalDateLate,
  journalNotDraft,
  journalNotFound,
  journalNotPosted,
  journalUnbalanced,
  keyReused,
  numberingMissing,
  POST_ONLY,
} from './errors.ts'
import { requireOpenDate } from './periods.ts'

export type JournalRecord = typeof ledgerJournals.$inferSelect
type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>

export type CleanLine = {
  accountId: string
  propertyId: string | null
  department: JournalDetail['lines'][number]['department']
  debit: string
  credit: string
  memo: string | null
}

// --- Reading -------------------------------------------------------------------------------------

// The journal named, in the member's organization and a company they can read.
export async function loadJournal(db: Pick<Database, 'select'>, access: Access, id: string) {
  const [journal] = await db
    .select()
    .from(ledgerJournals)
    .where(and(eq(ledgerJournals.id, id), eq(ledgerJournals.organizationId, access.organizationId)))
  if (!journal) throw journalNotFound()
  const company = await loadCompany(db, access, journal.entityId)
  return { journal, company }
}

async function approvalOf(db: Pick<Database, 'select'>, approvalId: string | null) {
  if (!approvalId) return undefined
  const [row] = await db
    .select({
      id: approvals.id,
      status: approvals.status,
      approverName: approvals.approverName,
      expiresAt: approvals.expiresAt,
    })
    .from(approvals)
    .where(eq(approvals.id, approvalId))
  return row
}

// A journal waiting for an approval that is no longer open (expired or cancelled) is a draft again.
export function shownStatus(
  journal: Pick<JournalRecord, 'status'>,
  approval: { status: string; expiresAt: Date } | undefined,
  now = new Date(),
): JournalStatus {
  if (journal.status !== 'pending_approval') return journal.status
  const open = approval?.status === 'pending' && approval.expiresAt.getTime() > now.getTime()
  return open ? 'pending_approval' : 'draft'
}

async function reversalOf(db: Pick<Database, 'select'>, journalId: string) {
  const [row] = await db
    .select({ id: ledgerJournals.id, number: ledgerJournals.number })
    .from(ledgerJournals)
    .where(and(eq(ledgerJournals.reversesId, journalId), ne(ledgerJournals.status, 'discarded')))
  return row
}

export async function journalView(
  db: Pick<Database, 'select'>,
  access: Access,
  journal: JournalRecord,
  company: Company,
): Promise<JournalDetail> {
  const lines = await db
    .select({
      id: ledgerJournalLines.id,
      accountId: ledgerJournalLines.accountId,
      accountNumber: ledgerAccounts.number,
      accountName: ledgerAccounts.name,
      accountArchivedAt: ledgerAccounts.archivedAt,
      propertyId: ledgerJournalLines.propertyId,
      hotelName: properties.name,
      department: ledgerJournalLines.department,
      debit: ledgerJournalLines.debit,
      credit: ledgerJournalLines.credit,
      memo: ledgerJournalLines.memo,
    })
    .from(ledgerJournalLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
    .leftJoin(properties, eq(properties.id, ledgerJournalLines.propertyId))
    .where(eq(ledgerJournalLines.journalId, journal.id))
    .orderBy(asc(ledgerJournalLines.lineNo))
  const approval = await approvalOf(db, journal.approvalId)
  const status = shownStatus(journal, approval)
  const [reverses, reversedBy] = await Promise.all([
    journal.reversesId
      ? db
          .select({ id: ledgerJournals.id, number: ledgerJournals.number })
          .from(ledgerJournals)
          .where(eq(ledgerJournals.id, journal.reversesId))
          .then((rows) => rows[0])
      : undefined,
    journal.status === 'posted' ? reversalOf(db, journal.id) : undefined,
  ])
  const totals = journalTotals(lines.map((l) => ({ debit: l.debit, credit: l.credit })))
  const hotelName = journal.propertyId
    ? (lines.find((l) => l.propertyId === journal.propertyId)?.hotelName ?? null)
    : null
  const poster = can(access, 'journal.post') && !access.deviceId
  const editable = status === 'draft' && journal.source !== 'opening'
  return {
    id: journal.id,
    entityId: journal.entityId,
    companyName: company.name,
    hotelName,
    businessDate: journal.businessDate,
    number: journal.number,
    date: journal.date,
    source: journal.source,
    memo: journal.memo,
    amount: totals.debit,
    status,
    draftedByName: journal.draftedByName,
    approverName: journal.approvedByName ?? approval?.approverName ?? null,
    reversedByNumber: reversedBy?.number ?? null,
    lines: lines.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      accountNumber: l.accountNumber,
      accountName: l.accountName,
      accountArchived: l.accountArchivedAt !== null,
      propertyId: l.propertyId,
      hotelName: l.hotelName,
      department: l.department,
      debit: toAmount(l.debit),
      credit: toAmount(l.credit),
      memo: l.memo,
    })),
    totals: { debit: totals.debit, credit: totals.credit, balanced: totals.balanced },
    version: journal.version,
    reverses: reverses ?? null,
    reversedBy: reversedBy ?? null,
    reason: journal.reason,
    approval: approval
      ? {
          id: approval.id,
          status: approval.status,
          approverName: approval.approverName,
          expiresAt: approval.expiresAt.toISOString(),
        }
      : null,
    rejected:
      status === 'draft' && journal.rejectedAt && journal.rejectedByName
        ? {
            byName: journal.rejectedByName,
            comment: journal.rejectComment ?? '',
            at: journal.rejectedAt.toISOString(),
          }
        : null,
    postedAt: toIso(journal.postedAt),
    draftedAt: journal.createdAt.toISOString(),
    can: {
      edit: poster && editable,
      submit: poster && editable && totals.balanced,
      discard: poster && editable,
      reverse:
        poster &&
        journal.status === 'posted' &&
        // Closed days never change (night audit), opening balances and reversals stand, and bill,
        // payment and petty cash journals are reversed from their documents (Stage 5 brick 6).
        journal.source === 'manual' &&
        !reversedBy,
    },
  }
}

export async function getJournal(
  db: Database,
  access: Access,
  input: { id: string },
): Promise<JournalDetail> {
  requireLedger(access)
  const { journal, company } = await loadJournal(db, access, input.id)
  return journalView(db, access, journal, company)
}

export async function listJournals(
  db: Database,
  access: Access,
  raw: ListJournalsInput,
): Promise<Page<JournalRow>> {
  const input = listJournalsSchema.parse(raw)
  requireLedger(access)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const where = and(
    eq(ledgerJournals.organizationId, access.organizationId),
    eq(ledgerJournals.entityId, company.id),
    // Discarded drafts leave the list.
    ne(ledgerJournals.status, 'discarded'),
    input.source ? eq(ledgerJournals.source, input.source) : undefined,
    input.status ? eq(ledgerJournals.status, input.status) : undefined,
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({
        journal: ledgerJournals,
        approverName: approvals.approverName,
        approvalStatus: approvals.status,
        approvalExpiresAt: approvals.expiresAt,
        reversedByNumber: sql<
          string | null
        >`(select r.number from ledger_journals r where r.reverses_id = "ledger_journals"."id" and r.status <> 'discarded' limit 1)`,
      })
      .from(ledgerJournals)
      .leftJoin(approvals, eq(approvals.id, ledgerJournals.approvalId))
      .where(where)
      // Waiting and drafts first, then posted, newest first.
      .orderBy(
        sql`case ${ledgerJournals.status} when 'pending_approval' then 0 when 'draft' then 1 else 2 end`,
        desc(ledgerJournals.date),
        desc(ledgerJournals.number),
        desc(ledgerJournals.id),
      )
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db.select({ n: count() }).from(ledgerJournals).where(where),
  ])
  return toPage(
    rows.map(({ journal, approverName, approvalStatus, approvalExpiresAt, reversedByNumber }) => ({
      id: journal.id,
      number: journal.number,
      date: journal.date,
      source: journal.source,
      memo: journal.memo,
      amount: toAmount(journal.totalDebit),
      status: shownStatus(
        journal,
        approvalStatus && approvalExpiresAt
          ? { status: approvalStatus, expiresAt: approvalExpiresAt }
          : undefined,
      ),
      draftedByName: journal.draftedByName,
      approverName: journal.approvedByName ?? approverName ?? null,
      reversedByNumber,
    })),
    total?.n ?? 0,
    input,
  )
}

// --- Checks ---------------------------------------------------------------------------------------

// The date rule (plan ⚑ 3): not after the company's hotels' latest business date, in an open month.
export async function requireJournalDate(
  db: Pick<Database, 'select'>,
  company: Company,
  date: string,
): Promise<void> {
  if (date > company.latestDate) {
    throw journalDateLate(company.latestDate, ledgerDateLabel(company.latestDate))
  }
  await requireOpenDate(db, company.id, date)
}

// The payables control accounts (Stage 5 brick 6): never in a manual journal, so AP in the ledger
// can't drift from What we owe. Looked up from the mapping at draft, edit and post. Goods received
// not invoiced (brick 10) too: only receipts and the bills against them move it.
const CONTROLLED = ['accounts_payable', 'input_vat', 'wht_payable', 'grni'] as const

export async function refuseControlled(
  db: Pick<Database, 'select'>,
  entityId: string,
  accountIds: readonly string[],
) {
  if (accountIds.length === 0) return
  const [hit] = await db
    .select({ number: ledgerAccounts.number, name: ledgerAccounts.name })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        inArray(ledgerMappings.kind, [...CONTROLLED]),
        inArray(ledgerMappings.accountId, [...accountIds]),
      ),
    )
    .limit(1)
  if (hit) throw accountControlled(accountLabel(hit))
}

// Each line: an active account of the company, a hotel of the company, one side positive.
export async function cleanLines(
  db: Pick<Database, 'select'>,
  company: Company,
  lines: DraftJournalInput['lines'],
): Promise<CleanLine[]> {
  const ids = [...new Set(lines.map((l) => l.accountId))]
  const accounts = await db
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, company.id), inArray(ledgerAccounts.id, ids)))
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const hotels = new Set(company.hotels.map((h) => h.id))
  return lines.map((line) => {
    const account = byId.get(line.accountId)
    if (!account) throw accountNotFound()
    if (account.archivedAt) throw accountArchived(accountLabel(account))
    if (line.propertyId && !hotels.has(line.propertyId)) throw hotelNotOfCompany(company.name)
    const debit = line.debit.trim() === '' ? '0.00' : toAmount(line.debit)
    const credit = line.credit.trim() === '' ? '0.00' : toAmount(line.credit)
    return {
      accountId: account.id,
      propertyId: line.propertyId ?? null,
      department: line.department ?? null,
      debit,
      credit,
      memo: line.memo?.trim() || null,
    }
  })
}

export function requireBalanced(lines: readonly { debit: string; credit: string }[]) {
  const totals = journalTotals(lines)
  if (!totals.balanced) throw journalUnbalanced(totals.difference)
  return totals
}

export async function writeLines(
  tx: Writer,
  organizationId: string,
  journal: Pick<JournalRecord, 'id' | 'entityId'>,
  lines: CleanLine[],
) {
  await tx.insert(ledgerJournalLines).values(
    lines.map((line, index) => ({
      organizationId,
      entityId: journal.entityId,
      journalId: journal.id,
      lineNo: index + 1,
      ...line,
    })),
  )
}

// A lapsed approval leaves the journal marked waiting: it becomes a draft again before any change.
async function lockDraft(tx: Tx, journalId: string, version?: number): Promise<JournalRecord> {
  const [journal] = await tx
    .select()
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, journalId))
    .for('update')
  if (!journal) throw journalNotFound()
  if (version !== undefined && journal.version !== version) throw journalChanged()
  const approval = await approvalOf(tx, journal.approvalId)
  const status = shownStatus(journal, approval)
  if (status !== 'draft' || journal.source === 'opening') throw journalNotDraft(status)
  if (journal.status === 'pending_approval') {
    const [revived] = await tx
      .update(ledgerJournals)
      .set({ status: 'draft', updatedAt: new Date() })
      .where(eq(ledgerJournals.id, journal.id))
      .returning()
    return revived ?? journal
  }
  return journal
}

// --- Drafts ---------------------------------------------------------------------------------------

export async function draftJournal(
  db: Database,
  access: Access,
  input: DraftJournalInput & { entityId: string; idempotencyKey: string },
): Promise<JournalDetail> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const company = await loadCompany(db, access, input.entityId)
  await ensureChart(db, access.organizationId, company)
  const replay = await byKey(db, access, input.idempotencyKey, { entityId: company.id })
  if (replay) return journalView(db, access, replay, company)
  await requireJournalDate(db, company, input.date)
  const lines = await cleanLines(db, company, input.lines)
  await refuseControlled(
    db,
    company.id,
    lines.map((l) => l.accountId),
  )
  const totals = journalTotals(lines)
  try {
    const journal = await db.transaction(async (tx) => {
      const [made] = await tx
        .insert(ledgerJournals)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          date: input.date,
          source: 'manual',
          memo: input.memo.trim(),
          totalDebit: totals.debit,
          totalCredit: totals.credit,
          draftedByMemberId: access.memberId,
          draftedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw journalNotFound()
      await writeLines(tx, access.organizationId, made, lines)
      await recordAudit(tx, access, {
        action: 'journal.drafted',
        entityType: 'ledger_journal',
        entityId: made.id,
        after: {
          entityId: company.id,
          companyName: company.name,
          date: made.date,
          memo: made.memo,
          source: 'manual',
          debit: totals.debit,
          credit: totals.credit,
          lines: lines.length,
        },
      })
      return made
    })
    return journalView(db, access, journal, company)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey, { entityId: company.id })
      if (again) return journalView(db, access, again, company)
    }
    throw error
  }
}

// A replay returns what the key made, only when it made the same thing: a draft for this company,
// or the reversal of this journal. A key used for anything else is a conflict, never a leak.
async function byKey(
  db: Pick<Database, 'select'>,
  access: Access,
  key: string,
  expect: { entityId: string; reversesId?: string },
) {
  const [row] = await db
    .select()
    .from(ledgerJournals)
    .where(
      and(
        eq(ledgerJournals.organizationId, access.organizationId),
        eq(ledgerJournals.idempotencyKey, key),
      ),
    )
  if (!row) return undefined
  const same =
    row.entityId === expect.entityId &&
    (expect.reversesId === undefined
      ? row.source === 'manual'
      : row.source === 'reversal' && row.reversesId === expect.reversesId)
  if (!same) throw keyReused()
  return row
}

export async function updateJournal(
  db: Database,
  access: Access,
  input: UpdateJournalInput,
): Promise<JournalDetail> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const { journal: found, company } = await loadJournal(db, access, input.id)
  await requireJournalDate(db, company, input.date)
  const lines = await cleanLines(db, company, input.lines)
  await refuseControlled(
    db,
    company.id,
    lines.map((l) => l.accountId),
  )
  const totals = journalTotals(lines)
  const journal = await db.transaction(async (tx) => {
    const current = await lockDraft(tx, found.id, input.version)
    await tx.delete(ledgerJournalLines).where(eq(ledgerJournalLines.journalId, current.id))
    await writeLines(tx, access.organizationId, current, lines)
    const [saved] = await tx
      .update(ledgerJournals)
      .set({
        date: input.date,
        memo: input.memo.trim(),
        totalDebit: totals.debit,
        totalCredit: totals.credit,
        version: current.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(ledgerJournals.id, current.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'journal.updated',
      entityType: 'ledger_journal',
      entityId: current.id,
      before: {
        date: current.date,
        memo: current.memo,
        debit: current.totalDebit,
        credit: current.totalCredit,
      },
      after: {
        date: input.date,
        memo: input.memo.trim(),
        debit: totals.debit,
        credit: totals.credit,
        lines: lines.length,
      },
    })
    return saved ?? current
  })
  return journalView(db, access, journal, company)
}

export async function discardJournal(
  db: Database,
  access: Access,
  input: { id: string; version: number },
): Promise<JournalDetail> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const { journal: found, company } = await loadJournal(db, access, input.id)
  const journal = await db.transaction(async (tx) => {
    const current = await lockDraft(tx, found.id, input.version)
    const [saved] = await tx
      .update(ledgerJournals)
      .set({ status: 'discarded', version: current.version + 1, updatedAt: new Date() })
      .where(eq(ledgerJournals.id, current.id))
      .returning()
    await recordAudit(tx, access, {
      action: 'journal.discarded',
      entityType: 'ledger_journal',
      entityId: current.id,
      before: { status: 'draft' },
      after: { status: 'discarded', memo: current.memo, source: current.source },
    })
    return saved ?? current
  })
  return journalView(db, access, journal, company)
}

// --- Approval and posting --------------------------------------------------------------------------

// Submit (approvals/service.ts requestApproval, in its transaction): the draft now waits.
export async function markPending(
  tx: Tx,
  access: Access,
  journalId: string,
  approvalId: string,
  approverName: string,
) {
  const current = await lockDraft(tx, journalId)
  await tx
    .update(ledgerJournals)
    .set({
      status: 'pending_approval',
      approvalId,
      version: current.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(ledgerJournals.id, current.id))
  await recordAudit(tx, access, {
    action: 'journal.submitted',
    entityType: 'ledger_journal',
    entityId: current.id,
    before: { status: 'draft' },
    after: {
      status: 'pending_approval',
      approvalId,
      approverName,
      memo: current.memo,
      amount: current.totalDebit,
      source: current.source,
    },
  })
}

// Declined or withdrawn: back to draft. A decline keeps the approver's words for the drafter.
export async function backToDraft(
  tx: Tx,
  access: Access,
  journalId: string,
  rejected: { comment: string } | null,
) {
  const [current] = await tx
    .select()
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, journalId))
    .for('update')
  if (current?.status !== 'pending_approval') return
  const now = new Date()
  await tx
    .update(ledgerJournals)
    .set({
      status: 'draft',
      version: current.version + 1,
      updatedAt: now,
      ...(rejected
        ? { rejectedByName: access.userName, rejectComment: rejected.comment, rejectedAt: now }
        : {}),
    })
    .where(eq(ledgerJournals.id, current.id))
  if (rejected) {
    await recordAudit(tx, access, {
      action: 'journal.rejected',
      entityType: 'ledger_journal',
      entityId: current.id,
      reason: rejected.comment,
      before: { status: 'pending_approval' },
      after: { status: 'draft', memo: current.memo, draftedByName: current.draftedByName },
    })
  }
}

// The next number of the company's month, under the counter's row lock (gapless: a rolled-back
// posting gives its number back).
export async function nextNumber(tx: Tx, organizationId: string, entityId: string, month: string) {
  const result = await tx.execute<{ n: number }>(sql`
    insert into ledger_journal_counters (organization_id, entity_id, month, next_number)
    values (${organizationId}::uuid, ${entityId}::uuid, ${month}, 2)
    on conflict (entity_id, month) do update
      set next_number = ledger_journal_counters.next_number + 1, updated_at = now()
    returning next_number - 1 as n
  `)
  const n = result.rows[0]?.n
  if (n === undefined) throw journalNotFound()
  return Number(n)
}

export type PostedBy = {
  memberId: string | null
  name: string
  approvalId: string | null
  // The owner posting their own journal with no second person (decision 0041).
  selfApproved?: boolean
}

// Posts a journal (draft or waiting): the date and balance checked again under the company's lock,
// numbered, stamped. Its lines are fixed from here (triggers). Returns the posted row.
export async function postJournal(
  tx: Tx,
  access: Access,
  journalId: string,
  company: Company,
  postedBy: PostedBy,
): Promise<JournalRecord> {
  await holdLedger(tx, company.id)
  const [current] = await tx
    .select()
    .from(ledgerJournals)
    .where(eq(ledgerJournals.id, journalId))
    .for('update')
  if (!current) throw journalNotFound()
  if (current.status === 'posted' || current.status === 'discarded') {
    throw journalNotDraft(current.status)
  }
  await requireJournalDate(tx, company, current.date)
  const lines = await tx
    .select({
      accountId: ledgerJournalLines.accountId,
      debit: ledgerJournalLines.debit,
      credit: ledgerJournalLines.credit,
      number: ledgerAccounts.number,
      name: ledgerAccounts.name,
      archivedAt: ledgerAccounts.archivedAt,
    })
    .from(ledgerJournalLines)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
    .where(eq(ledgerJournalLines.journalId, current.id))
  // Accounts are archived under the same company lock, so this sees the latest: none archived since
  // the draft or the approval request.
  const archived = lines.find((l) => l.archivedAt)
  if (archived) throw accountArchived(accountLabel(archived))
  // A control mapped since the draft is refused at the yes too; a reversal may still undo an older one.
  if (current.source === 'manual') {
    await refuseControlled(
      tx,
      company.id,
      lines.map((l) => l.accountId),
    )
  }
  const totals = requireBalanced(lines)
  if (current.reversesId) {
    const [already] = await tx
      .select({ id: ledgerJournals.id, number: ledgerJournals.number })
      .from(ledgerJournals)
      .where(
        and(eq(ledgerJournals.reversesId, current.reversesId), eq(ledgerJournals.status, 'posted')),
      )
    if (already) throw journalAlreadyReversed(already.number)
  }
  if (!company.prefix) throw numberingMissing(company.name)
  const n = await nextNumber(tx, access.organizationId, company.id, current.date.slice(0, 7))
  const number = journalNumber(company.prefix, current.date, n)
  const now = new Date()
  const [posted] = await tx
    .update(ledgerJournals)
    .set({
      status: 'posted',
      number,
      postedAt: now,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      approvedByMemberId: postedBy.memberId,
      approvedByName: postedBy.approvalId || postedBy.selfApproved ? postedBy.name : null,
      approvalId: postedBy.approvalId ?? current.approvalId,
      version: current.version + 1,
      updatedAt: now,
    })
    .where(eq(ledgerJournals.id, current.id))
    .returning()
  if (!posted) throw journalNotFound()
  const manual = posted.source === 'manual' || posted.source === 'reversal'
  await recordAudit(tx, access, {
    action: 'journal.posted',
    entityType: 'ledger_journal',
    entityId: posted.id,
    approverMemberId: postedBy.approvalId ? postedBy.memberId : null,
    before: { status: current.status },
    after: {
      // Company-only exception (plan ⚑ 3): every manual journal and reversal.
      ...(manual ? { exception: 'manual_journal' } : {}),
      entityId: company.id,
      companyName: company.name,
      number,
      date: posted.date,
      memo: posted.memo,
      source: posted.source,
      amount: totals.debit,
      draftedByName: posted.draftedByName,
      approverName: postedBy.approvalId || postedBy.selfApproved ? postedBy.name : null,
      reversesId: posted.reversesId,
      ...(postedBy.selfApproved ? selfApprovedMark : {}),
    },
  })
  if (posted.reversesId) {
    const [original] = await tx
      .select({ number: ledgerJournals.number })
      .from(ledgerJournals)
      .where(eq(ledgerJournals.id, posted.reversesId))
    await recordAudit(tx, access, {
      action: 'journal.reversed',
      entityType: 'ledger_journal',
      entityId: posted.reversesId,
      reason: posted.reason,
      after: { number: original?.number ?? null, reversedBy: number, date: posted.date },
    })
  }
  return posted
}

// --- Reversal --------------------------------------------------------------------------------------

// The reversing draft: each line's sides swapped, linked to the original, with the reason. Submitted
// for approval at once by the caller (router), so it never sits as a loose draft.
export async function draftReversal(
  db: Database,
  access: Access,
  input: Omit<ReverseJournalInput, 'approverMemberId'>,
): Promise<{ journal: JournalRecord; company: Company }> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const { journal: original, company } = await loadJournal(db, access, input.id)
  const replay = await byKey(db, access, input.idempotencyKey, {
    entityId: company.id,
    reversesId: original.id,
  })
  if (replay) return { journal: replay, company }
  if (original.status !== 'posted') throw journalNotPosted()
  // Only a manual journal is reversed by hand: the opening balances, reversals and night audit have
  // their own way back, and a bill, bill payment or petty cash journal is reversed from its document
  // (void the bill, reverse the payment), so the document and the ledger never disagree.
  if (original.source !== 'manual') throw journalNotPosted()
  const existing = await reversalOf(db, original.id)
  if (existing) throw journalAlreadyReversed(existing.number)
  await requireJournalDate(db, company, input.date)
  const lines = await db
    .select()
    .from(ledgerJournalLines)
    .where(eq(ledgerJournalLines.journalId, original.id))
    .orderBy(asc(ledgerJournalLines.lineNo))
  const swapped: CleanLine[] = lines.map((l) => ({
    accountId: l.accountId,
    propertyId: l.propertyId,
    department: l.department,
    debit: toAmount(l.credit),
    credit: toAmount(l.debit),
    memo: l.memo,
  }))
  // The accounts must still be usable: an archived one is named.
  await cleanLines(db, company, swapped)
  const reason = input.reason.trim()
  try {
    const journal = await db.transaction(async (tx) => {
      await holdLedger(tx, company.id)
      const [made] = await tx
        .insert(ledgerJournals)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          date: input.date,
          source: 'reversal',
          memo: `Reversal of ${original.number ?? 'journal'}: ${original.memo}`.slice(0, 200),
          totalDebit: original.totalCredit,
          totalCredit: original.totalDebit,
          reversesId: original.id,
          reason,
          draftedByMemberId: access.memberId,
          draftedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning()
      if (!made) throw journalNotFound()
      await writeLines(tx, access.organizationId, made, swapped)
      await recordAudit(tx, access, {
        action: 'journal.drafted',
        entityType: 'ledger_journal',
        entityId: made.id,
        reason,
        after: {
          entityId: company.id,
          companyName: company.name,
          date: made.date,
          memo: made.memo,
          source: 'reversal',
          reverses: original.number,
          debit: made.totalDebit,
        },
      })
      return made
    })
    return { journal, company }
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey, {
        entityId: company.id,
        reversesId: original.id,
      })
      if (again) return { journal: again, company }
      const other = await reversalOf(db, original.id)
      throw journalAlreadyReversed(other?.number ?? null)
    }
    throw error
  }
}

// Withdraws a reversal draft whose approval couldn't be asked (an ineligible approver).
export async function dropReversal(db: Database, access: Access, journalId: string) {
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(ledgerJournals)
      .where(eq(ledgerJournals.id, journalId))
      .for('update')
    if (current?.status !== 'draft') return
    await tx
      .update(ledgerJournals)
      .set({ status: 'discarded', version: current.version + 1, updatedAt: new Date() })
      .where(eq(ledgerJournals.id, current.id))
    await recordAudit(tx, access, {
      action: 'journal.discarded',
      entityType: 'ledger_journal',
      entityId: current.id,
      after: { status: 'discarded', source: current.source, why: 'approval not asked' },
    })
  })
}

// Counts for the overview: journals waiting for an approval still open.
export async function waitingCount(db: Pick<Database, 'execute'>, entityId: string) {
  const result = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ledger_journals j
    where j.entity_id = ${entityId}::uuid and j.status = 'pending_approval' and exists (
      select 1 from approvals a where a.id = j.approval_id and a.status = 'pending' and a.expires_at > now())
  `)
  return Number(result.rows[0]?.n ?? 0)
}
