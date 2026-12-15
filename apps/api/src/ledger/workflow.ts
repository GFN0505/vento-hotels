// Finance › Ledger's overview and the journal's way to approval (spec: "User flow" 5–7): Submit asks
// the picked approver through the approvals framework (kind manual_journal); Reverse drafts the
// reversing journal and asks at once, so a reversal never sits as a loose draft.
import {
  type JournalApprovers,
  type JournalDetail,
  type LedgerOverview,
  newId,
  type ReverseJournalInput,
  type SubmitJournalInput,
} from '@vento/shared'
import { and, asc, count, eq, isNull } from 'drizzle-orm'
import { approversFor } from '../approvals/eligibility.ts'
import { coversCompany, postOwnJournal } from '../approvals/kinds/manual-journal.ts'
import { ownerSelfApproves } from '../approvals/owner-self-approval.ts'
import { requestApproval } from '../approvals/service.ts'
import type { Database } from '../db/client.ts'
import { ledgerAccounts } from '../db/schema/ledger.ts'
import { entities } from '../db/schema/tenancy.ts'
import { type Access, can } from '../tenancy/access.ts'
import { ensureChart } from './chart.ts'
import { companyById, loadCompany, requireLedger, worksAtEvery } from './context.ts'
import { approverRequired, companyNotFound, POST_ONLY } from './errors.ts'
import { draftReversal, dropReversal, journalView, loadJournal, waitingCount } from './journals.ts'
import { companyUnmapped } from './mappings.ts'
import { lockedThrough } from './periods.ts'
import { suspenseOf } from './suspense.ts'

// The companies the member can read the ledger of (every hotel of it within their access), each
// with its chart made on first sight.
export async function ledgerOverview(db: Database, access: Access): Promise<LedgerOverview> {
  requireLedger(access)
  const rows = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, access.organizationId), isNull(entities.archivedAt)))
    .orderBy(asc(entities.name))
  const companies: LedgerOverview['companies'] = []
  for (const row of rows) {
    const company = await companyById(db, access.organizationId, row.id)
    if (!company || company.hotels.length === 0 || !worksAtEvery(access, company)) continue
    await ensureChart(db, access.organizationId, company)
    const [accounts] = await db
      .select({ n: count() })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.entityId, company.id), isNull(ledgerAccounts.archivedAt)))
    companies.push({
      id: company.id,
      name: company.name,
      prefix: company.prefix,
      hotels: company.hotels.map((h) => ({ id: h.id, name: h.name, businessDate: h.businessDate })),
      latestDate: company.latestDate,
      lockedThrough: await lockedThrough(db, company.id),
      accounts: accounts?.n ?? 0,
      unmapped: await companyUnmapped(db, access.organizationId, company),
      waiting: await waitingCount(db, company.id),
      suspense: await suspenseOf(db, company.id),
    })
  }
  const personal = !access.deviceId
  return {
    companies,
    can: {
      setup: personal && can(access, 'ledger.setup'),
      post: personal && can(access, 'journal.post'),
      lock: personal && can(access, 'period.lock'),
      reopen: personal && can(access, 'period.lock') && access.role === 'owner',
    },
  }
}

// Who can approve a journal of this company: `journal.post`, every hotel of it, a PIN, not me.
export async function journalApprovers(
  db: Database,
  access: Access,
  input: { entityId: string; journalId?: string | undefined },
): Promise<JournalApprovers> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const company = await loadCompany(db, access, input.entityId)
  const first = company.hotels[0]
  if (!first) throw companyNotFound()
  const found = await approversFor(
    db,
    { organizationId: access.organizationId, propertyId: first.id },
    'journal.post',
    '0.00',
    access.memberId,
    'credit',
  )
  const hotelIds = company.hotels.map((h) => h.id)
  const drafter = input.journalId
    ? (await loadJournal(db, access, input.journalId)).journal.draftedByMemberId
    : null
  const approvers: JournalApprovers['approvers'] = []
  for (const c of found.approvers) {
    if (c.memberId === drafter) continue
    if (!(await coversCompany(db, access.organizationId, c.memberId, hotelIds))) continue
    approvers.push({ memberId: c.memberId, name: c.name, role: c.roleLabel, limit: c.limit })
  }
  return { approvers, withoutPin: found.withoutPin }
}

export async function submitJournal(
  db: Database,
  access: Access,
  input: SubmitJournalInput,
): Promise<JournalDetail> {
  requireLedger(access, 'journal.post', POST_ONLY)
  const { journal } = await loadJournal(db, access, input.id)
  // Decision 0041: the owner's journal posts at once, self-approved.
  if (ownerSelfApproves(access)) {
    await postOwnJournal(db, access, journal.id)
  } else {
    if (!input.approverMemberId) throw approverRequired()
    await requestApproval(
      db,
      access,
      {
        kind: 'manual_journal',
        journal: { journalId: journal.id },
        approverMemberId: input.approverMemberId,
        idempotencyKey: input.idempotencyKey,
      },
      null,
    )
  }
  const again = await loadJournal(db, access, journal.id)
  return journalView(db, access, again.journal, again.company)
}

export async function reverseJournal(
  db: Database,
  access: Access,
  input: ReverseJournalInput,
): Promise<JournalDetail> {
  const owner = ownerSelfApproves(access)
  if (!owner && !input.approverMemberId) throw approverRequired()
  const { journal, company } = await draftReversal(db, access, input)
  // A retry of a reversal already asked for (or posted by the owner) answers with it.
  if (journal.status !== 'draft') return journalView(db, access, journal, company)
  try {
    // Decision 0041: the owner's reversal posts at once, self-approved.
    if (owner) await postOwnJournal(db, access, journal.id)
    else
      await requestApproval(
        db,
        access,
        {
          kind: 'manual_journal',
          journal: { journalId: journal.id },
          approverMemberId: input.approverMemberId ?? '',
          // The draft holds the caller's key; the request gets its own.
          idempotencyKey: newId(),
        },
        null,
      )
  } catch (error) {
    // Nobody was asked: the reversal draft goes, so the original can be reversed again.
    await dropReversal(db, access, journal.id)
    throw error
  }
  const again = await loadJournal(db, access, journal.id)
  return journalView(db, access, again.journal, again.company)
}
