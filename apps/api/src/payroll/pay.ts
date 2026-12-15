// Mark as paid (spec: "User flow" 6, "Mark as paid"): the date (not before the approval, not in the
// future, in an open month) and the company bank account it left from. In one transaction with the
// run locked: the paid journal (Dr net pay payable, Cr the bank, for the net on the bank schedule;
// anyone with missing bank details stays in net pay payable), the run `paid`, its audit event (date,
// bank last 4, the total) and one payslip email row per person with an email. The emails go after
// the commit: queued as `payroll.send-payslip` jobs, or sent here when jobs don't run.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  dec,
  type MarkPayrollPaidInput,
  markPayrollPaidSchema,
  newId,
  type PayrollRunDetail,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { employees } from '../db/schema/employees.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { payrollRunLines, payrollRuns, payslipEmails } from '../db/schema/payroll.ts'
import type { JobQueue } from '../jobs/queue.ts'
import { requireOpenDate } from '../ledger/periods.ts'
import { shortAccount } from '../matching/pool.ts'
import { reportError } from '../observability/errors.ts'
import { companyBank } from '../payables/context.ts'
import type { Access } from '../tenancy/access.ts'
import { lockRun, requirePay } from './context.ts'
import {
  bankNotFound,
  nothingToPay,
  paidBeforeApproval,
  paidInFuture,
  runChanged,
  runLocked,
} from './errors.ts'
import { postPaidJournal } from './ledger.ts'
import { type PayslipDeps, sendPayslip } from './send.ts'
import { runView } from './view.ts'

export type PayDeps = PayslipDeps & { queue?: JobQueue | undefined }

export async function markPaid(
  deps: PayDeps,
  access: Access,
  raw: MarkPayrollPaidInput,
): Promise<PayrollRunDetail> {
  requirePay(access)
  const input = markPayrollPaidSchema.parse(raw)
  const { db } = deps
  const queued = await db.transaction(async (tx) => {
    const { run, company } = await lockRun(tx, access, input.runId)
    // A retry of the same Mark as paid: already done.
    if (run.status === 'paid' && run.payIdempotencyKey === input.idempotencyKey) return []
    if (run.version !== input.version) throw runChanged()
    if (run.status !== 'approved') throw runLocked(run.status)
    const approvedOn = calendarDateIn(DEFAULT_TIME_ZONE, run.approvedAt ?? new Date())
    if (input.paidOn < approvedOn) throw paidBeforeApproval()
    if (input.paidOn > calendarDateIn(DEFAULT_TIME_ZONE)) throw paidInFuture()
    await requireOpenDate(tx, company.id, input.paidOn)
    const [bank] = await tx
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, input.bankAccountId),
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, company.id),
          eq(bankAccounts.currency, 'NGN'),
          isNull(bankAccounts.archivedAt),
        ),
      )
    if (!bank) throw bankNotFound()
    const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
    const people = lines.length
      ? await tx
          .select({
            id: employees.id,
            email: employees.email,
            cipher: employees.accountNumberCipher,
            name: employees.accountName,
            bankName: employees.bankName,
          })
          .from(employees)
          .where(
            and(
              eq(employees.organizationId, access.organizationId),
              inArray(
                employees.id,
                lines.map((l) => l.employeeId),
              ),
            ),
          )
      : []
    const byId = new Map(people.map((p) => [p.id, p]))
    // The people on the bank schedule: bank, account number and account name all on file.
    const onSchedule = lines.filter((l) => {
      const p = byId.get(l.employeeId)
      return Boolean(p?.bankName && p.cipher && p.name) && dec(l.net).greaterThan(0)
    })
    const amount = toAmount(onSchedule.reduce((t, l) => t.plus(l.net), dec('0')))
    if (!dec(amount).greaterThan(0)) throw nothingToPay()
    const label = shortAccount(bank.bankName, bank.accountNumber.slice(-4))
    // The paid journal follows the approval's: posted only when the run's journal was.
    const ledgerBank = run.journalId ? await companyBank(tx, access, company.id, bank.id) : null
    const journal = ledgerBank
      ? await postPaidJournal(tx, access, company, run, {
          date: input.paidOn,
          amount,
          bankLedgerAccountId: ledgerBank.ledgerAccountId,
          bankLabel: label,
          key: newId(),
        })
      : null
    const now = new Date()
    await tx
      .update(payrollRuns)
      .set({
        status: 'paid',
        paidOn: input.paidOn,
        paidBankAccountId: bank.id,
        paidAmount: amount,
        paidByMemberId: access.memberId,
        paidByName: access.userName,
        paidAt: now,
        paidJournalId: journal?.id ?? null,
        payIdempotencyKey: input.idempotencyKey,
        version: run.version + 1,
        updatedAt: now,
      })
      .where(eq(payrollRuns.id, run.id))
    await recordAudit(tx, access, {
      action: 'payroll_run.paid',
      entityType: 'payroll_run',
      entityId: run.id,
      after: {
        companyName: company.name,
        month: run.month,
        paidOn: input.paidOn,
        bankLast4: bank.accountNumber.slice(-4),
        amount,
        onSchedule: onSchedule.length,
        held: lines.length - onSchedule.length,
        journalNumber: journal?.number ?? null,
      },
    })
    const mail = lines.flatMap((l) => {
      const email = byId.get(l.employeeId)?.email
      return email
        ? [{ organizationId: access.organizationId, runId: run.id, lineId: l.id, recipient: email }]
        : []
    })
    if (mail.length === 0) return []
    const rows = await tx
      .insert(payslipEmails)
      .values(mail)
      .onConflictDoNothing()
      .returning({ id: payslipEmails.id })
    return rows.map((r) => r.id)
  })
  await deliver(deps, queued)
  return runView(db, access, input.runId)
}

// After the commit: each payslip as a job, or sent here when jobs don't run (tests, a lost queue).
async function deliver(deps: PayDeps, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if (deps.queue) {
      try {
        await deps.queue.send('payroll.send-payslip', { emailId: id })
        continue
      } catch (error) {
        reportError(error, 'payroll.send-payslip')
      }
    }
    await sendPayslip(deps, id, { final: true }).catch((error: unknown) => {
      reportError(error, 'payroll.send-payslip')
    })
  }
}
