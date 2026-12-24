// Send for approval, approve and send back (spec: "User flow" 3–4, "Permissions"). Send for approval
// moves a draft to `reviewed` and asks one approver in the inbox (finance first, then the owner) who
// covers every hotel of the company and neither prepared nor last changed the run. Their yes (with
// their PIN, in approvals/service.ts) locks the run, posts its journal and writes its remittance
// rows; their no sends it back to draft with the reason.
//
// Owner skips approval (decision 0041): an owner sending a run is approved at once. When she also
// prepared or last changed it there was no second person, so it is recorded as self-approved with
// the shared `recordSelfApproval` line on her daily report, like every other kind.
import { createHash } from 'node:crypto'
import { monthLabel, newId, type PayrollRunDetail, submitPayrollRunSchema } from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { approversFor, candidate } from '../approvals/eligibility.ts'
import { coversCompany } from '../approvals/kinds/manual-journal.ts'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import type { Company } from '../ledger/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { requireAttendanceAcknowledged } from './attendance-check.ts'
import {
  type Db,
  lockRun,
  type RunRow,
  requireApprove,
  requirePrepare,
  type Tx,
} from './context.ts'
import { noApprover, rulesToVerify, runChanged, runLocked, selfApproval } from './errors.ts'
import { requireFresh, requireInOrder, requireSharesFresh } from './fresh.ts'
import { postRunJournal } from './ledger.ts'
import { totalsOf } from './prepare.ts'
import { writeRemittanceRows } from './remittances.ts'
import { ruleBook, toVerifyWords } from './rules.ts'
import { usesAttendance } from './service-charge.ts'
import { runView } from './view.ts'
import { inMonth, rulesUsed } from './work.ts'

export const RUN_PERMISSION = 'payroll.approve' as const

// Asks the approver in the inbox, inside Send for approval's transaction (router:
// approvals.requestApproval with kind payroll_run).
export type RequestApproval = (
  tx: Tx,
  runId: string,
  approverMemberId: string,
  idempotencyKey: string,
) => Promise<unknown>

// What an approval binds to: the run as it was sent.
export function runBinding(run: RunRow): string {
  return createHash('sha256')
    .update(JSON.stringify({ id: run.id, version: run.version, ...totalsOf(run) }))
    .digest('hex')
}

async function requireRulesChecked(tx: Tx, run: RunRow): Promise<void> {
  const book = await ruleBook(tx, run.organizationId, run.periodEnd)
  const words = toVerifyWords(book, await rulesUsed(tx, run))
  if (words.length) throw rulesToVerify(words.join(' '))
}

// The run approved by `access`: locked, journal posted, remittance rows written, audited.
async function approveNow(
  tx: Tx,
  access: Access,
  run: RunRow,
  company: Company,
  how: { approvalId: string | null; selfApproved: boolean },
): Promise<void> {
  await requireInOrder(tx, run)
  await requireFresh(tx, run)
  await requireSharesFresh(tx, run, usesAttendance(access))
  await requireRulesChecked(tx, run)
  const now = new Date()
  const journal = await postRunJournal(tx, access, company, run, newId())
  await tx
    .update(payrollRuns)
    .set({
      status: 'approved',
      approvalId: how.approvalId ?? run.approvalId,
      approverMemberId: access.memberId,
      approverName: access.userName,
      approvedAt: now,
      selfApproved: how.selfApproved,
      journalId: journal?.id ?? null,
      version: run.version + 1,
      updatedAt: now,
    })
    .where(eq(payrollRuns.id, run.id))
  const remittances = journal ? await writeRemittanceRows(tx, access, company, run) : 0
  await recordAudit(tx, access, {
    action: 'payroll_run.approved',
    entityType: 'payroll_run',
    entityId: run.id,
    // A company event: the owner's report lists it under the company (property_id is null).
    propertyId: null,
    approverMemberId: access.memberId,
    after: {
      entityId: company.id,
      companyName: company.name,
      month: run.month,
      ...totalsOf(run),
      approverName: access.userName,
      approvalId: how.approvalId,
      selfApproved: how.selfApproved,
      journalNumber: journal?.number ?? null,
      remittances,
      ...(how.selfApproved ? selfApprovedMark : {}),
    },
  })
  if (!how.selfApproved) return
  // "Payroll run · November 2026 · Kora Hospitality Ltd", in the company section (no hotel).
  await recordSelfApproval(tx, access, {
    kind: 'payroll_run',
    kindLabel: 'Payroll run',
    entityType: 'payroll_run',
    entityId: run.id,
    reference: monthLabel(run.month),
    amount: run.net,
    hotel: null,
    company: { id: company.id, name: company.name },
  })
}

export async function submitRun(
  db: Db,
  access: Access,
  raw: z.input<typeof submitPayrollRunSchema>,
  request: RequestApproval,
): Promise<PayrollRunDetail> {
  requirePrepare(access)
  const input = submitPayrollRunSchema.parse(raw)
  await db.transaction(async (tx) => {
    const { run, company } = await lockRun(tx, access, input.runId)
    // A double tap: the first send already moved it on from this version.
    if (
      run.version === input.version + 1 &&
      (run.status === 'reviewed' || run.status === 'approved')
    ) {
      return
    }
    if (run.version !== input.version) throw runChanged()
    if (run.status !== 'draft') throw runLocked(run.status)
    await requireInOrder(tx, run)
    await requireFresh(tx, run)
    // Round 2 D34: never sent with the attendance warning unacknowledged (asked before the shares'
    // freshness: acknowledging recalculates them too).
    const attendanceAck = await requireAttendanceAcknowledged(
      tx,
      run,
      await inMonth(tx, run),
      usesAttendance(access),
    )
    await requireSharesFresh(tx, run, usesAttendance(access))
    const now = new Date()
    await tx
      .update(payrollRuns)
      .set({
        status: 'reviewed',
        sentBackByName: null,
        sentBackReason: null,
        version: run.version + 1,
        updatedAt: now,
      })
      .where(eq(payrollRuns.id, run.id))
    await recordAudit(tx, access, {
      action: 'payroll_run.submitted',
      entityType: 'payroll_run',
      entityId: run.id,
      after: {
        companyName: company.name,
        month: run.month,
        ...totalsOf(run),
        ...(attendanceAck ? { attendanceAck } : {}),
      },
    })
    const sent = { ...run, status: 'reviewed' as const, version: run.version + 1 }
    if (ownerSelfApproves(access) && can(access, RUN_PERMISSION)) {
      const mine =
        run.preparedByMemberId === access.memberId || run.changedByMemberId === access.memberId
      await approveNow(tx, access, sent, company, { approvalId: null, selfApproved: mine })
      return
    }
    const approver = await pickApprover(tx, access, sent, company)
    await request(tx, run.id, approver, input.idempotencyKey)
  })
  return runView(db, access, input.runId)
}

async function pickApprover(
  tx: Tx,
  access: Access,
  run: RunRow,
  company: Company,
): Promise<string> {
  const first = company.hotels[0]
  if (!first) throw noApprover(company.name)
  const found = await approversFor(
    tx,
    { organizationId: access.organizationId, propertyId: first.id },
    RUN_PERMISSION,
    run.net,
    access.memberId,
    'credit',
  )
  const hotelIds = company.hotels.map((h) => h.id)
  const where = { organizationId: access.organizationId, propertyId: first.id }
  for (const c of found.approvers) {
    if (c.memberId === run.preparedByMemberId || c.memberId === run.changedByMemberId) continue
    // The approver reads every figure on the run: they need to see pay too.
    if (!(await candidate(tx, where, 'employee.pay_view', '0.00', c.memberId))) continue
    if (await coversCompany(tx, access.organizationId, c.memberId, hotelIds)) return c.memberId
  }
  throw noApprover(company.name)
}

// --- Approval kind hooks (approvals/service.ts) ----------------------------------------------------

export async function lockRunForAnswer(tx: Tx, access: Access, runId: string) {
  return lockRun(tx, access, runId)
}

export async function markRunSent(
  tx: Tx,
  runId: string,
  approval: { id: string; approverMemberId: string; approverName: string },
): Promise<void> {
  await tx
    .update(payrollRuns)
    .set({
      approvalId: approval.id,
      approverMemberId: approval.approverMemberId,
      updatedAt: new Date(),
    })
    .where(eq(payrollRuns.id, runId))
}

// The approver's yes: the run as sent, still waiting on this request, is approved.
export async function applyRunApproval(
  tx: Tx,
  access: Access,
  row: { id: string; actionKey: string; bindingHash: string },
): Promise<void> {
  // The same as approving from the run: the switch, a personal sign-in, payroll.approve and pay.
  requireApprove(access)
  const { run, company } = await lockRun(tx, access, row.actionKey)
  if (run.status !== 'reviewed' || run.approvalId !== row.id) throw runChanged()
  if (runBinding(run) !== row.bindingHash) throw runChanged()
  if (run.preparedByMemberId === access.memberId || run.changedByMemberId === access.memberId) {
    throw selfApproval()
  }
  await approveNow(tx, access, run, company, { approvalId: row.id, selfApproved: false })
}

// Sent back (with the approver's words) or withdrawn: the run is a draft again.
export async function runBackToDraft(
  tx: Tx,
  access: Access,
  runId: string,
  sentBack: { comment: string } | null,
): Promise<void> {
  const { run, company } = await lockRun(tx, access, runId)
  if (run.status !== 'reviewed') return
  await tx
    .update(payrollRuns)
    .set({
      status: 'draft',
      approvalId: null,
      approverMemberId: null,
      ...(sentBack ? { sentBackByName: access.userName, sentBackReason: sentBack.comment } : {}),
      version: run.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(payrollRuns.id, run.id))
  if (sentBack) {
    await recordAudit(tx, access, {
      action: 'payroll_run.sent_back',
      entityType: 'payroll_run',
      entityId: run.id,
      reason: sentBack.comment,
      before: { status: 'reviewed' },
      after: { status: 'draft', companyName: company.name, month: run.month },
    })
  }
}

// The approvals.expire job: a run whose request expired is a draft again (the job holds the run).
export async function expireRun(tx: Tx, organizationId: string, runId: string): Promise<void> {
  const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, runId))
  if (run?.organizationId !== organizationId || run.status !== 'reviewed') return
  await tx
    .update(payrollRuns)
    .set({
      status: 'draft',
      approvalId: null,
      approverMemberId: null,
      version: run.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(payrollRuns.id, run.id))
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: 'payroll_run.sent_back',
      entityType: 'payroll_run',
      entityId: run.id,
      reason: 'Approval expired',
      before: { status: 'reviewed' },
      after: { status: 'draft', month: run.month },
    },
    'Approvals',
  )
}
