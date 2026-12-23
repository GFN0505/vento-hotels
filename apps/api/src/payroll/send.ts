// The `payroll.send-payslip` job (spec: "Jobs"): one queued delivery-log row becomes one email with
// the payslip PDF, sent through EmailProvider with the row's id as Resend's idempotency key (a retry
// after a crash never sends twice), then `sent` with Resend's id and a `payslip.sent` event. A 4xx
// from Resend fails the row at once; a 5xx or network error is thrown for pg-boss to retry, and the
// last try fails the row. Recipients and amounts are never logged.
import { formatMoney, formatRateDate, monthLabel } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { employees } from '../db/schema/employees.ts'
import { payrollRunLines, payrollRuns, payslipEmails } from '../db/schema/payroll.ts'
import { renderPayslips } from '../documents/payslip.ts'
import { companyById } from '../ledger/context.ts'
import { logger } from '../observability/log.ts'
import {
  afterEarlierMark,
  CHECK_BEFORE_RESENDING,
  type EmailProvider,
  mayHaveGone,
} from '../providers/email.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import { payslipData } from './files.ts'

export type PayslipDeps = { db: Database; email: EmailProvider }
type Row = typeof payslipEmails.$inferSelect

export const UNREACHABLE = "Couldn't reach the email service. Print the payslip instead."

const stillQueued = (id: string) =>
  and(eq(payslipEmails.id, id), eq(payslipEmails.status, 'queued'))

async function fail(db: Database, row: Row, reason: string) {
  await db
    .update(payslipEmails)
    .set({ status: 'failed', reason, failedAt: new Date(), sendingAt: null })
    .where(stillQueued(row.id))
}

export async function sendPayslip(
  deps: PayslipDeps,
  emailId: string,
  options: { final?: boolean } = {},
): Promise<Row['status'] | null> {
  const [row] = await deps.db
    .update(payslipEmails)
    .set({ attempts: sql`${payslipEmails.attempts} + 1` })
    .where(stillQueued(emailId))
    .returning()
  if (!row) {
    const [done] = await deps.db
      .select({ status: payslipEmails.status })
      .from(payslipEmails)
      .where(eq(payslipEmails.id, emailId))
    return done?.status ?? null
  }
  const earlier = afterEarlierMark(row.sendingAt, deps.email, { final: options.final })
  if (earlier === 'busy') throw new Error('Payslip still being sent by another worker')
  if (earlier === 'may_have_gone') {
    await fail(deps.db, row, CHECK_BEFORE_RESENDING)
    return 'failed'
  }
  const [run] = await deps.db.select().from(payrollRuns).where(eq(payrollRuns.id, row.runId))
  const [line] = await deps.db
    .select()
    .from(payrollRunLines)
    .where(eq(payrollRunLines.id, row.lineId))
  const company = run ? await companyById(deps.db, row.organizationId, run.entityId) : null
  if (!run || !line || !company) {
    await fail(deps.db, row, 'Payslip not found')
    return 'failed'
  }
  const [person] = await deps.db.select().from(employees).where(eq(employees.id, line.employeeId))
  const data = payslipData(company, run, line, person)
  const firstName = line.fullName.split(' ')[0] ?? line.fullName
  await deps.db.update(payslipEmails).set({ sendingAt: new Date() }).where(stillQueued(row.id))
  let providerId: string
  try {
    const sent = await deps.email.send({
      to: row.recipient,
      subject: `Your payslip for ${monthLabel(run.month)} · ${company.name}`,
      text: [
        `Hello ${firstName},`,
        '',
        `Your payslip for ${monthLabel(run.month)} is attached.`,
        `Net pay ${formatMoney({ amount: line.net, currency: 'NGN' })}${run.paidOn ? `, paid on ${formatRateDate(run.paidOn, true)}` : ''}.`,
        '',
        'Questions about your pay? Ask HR.',
        company.name,
      ].join('\n'),
      fromName: company.name,
      idempotencyKey: row.id,
      attachments: [
        {
          filename: `Payslip ${line.staffNumber} ${monthLabel(run.month)}.pdf`,
          content: await renderPayslips([data]),
        },
      ],
    })
    providerId = sent?.id ?? `local-${row.id}`
  } catch (error) {
    if (error instanceof ProviderRejected) {
      await fail(deps.db, row, error.message)
      return 'failed'
    }
    // ZeptoMail timed out after the request left: a retry could send the payslip twice.
    if (mayHaveGone(error, deps.email)) {
      await fail(deps.db, row, CHECK_BEFORE_RESENDING)
      return 'failed'
    }
    logger.warn(
      {
        organizationId: row.organizationId,
        emailId: row.id,
        // The message only: a provider error object can carry the recipient.
        reason: error instanceof Error ? error.message : 'Unknown error',
      },
      'Payslip not sent yet',
    )
    if (options.final) {
      await fail(deps.db, row, UNREACHABLE)
      return 'failed'
    }
    // Not sent (the provider said so): the next try may send.
    await deps.db.update(payslipEmails).set({ sendingAt: null }).where(stillQueued(row.id))
    throw error
  }
  await deps.db.transaction(async (tx) => {
    const [updated] = await tx
      .update(payslipEmails)
      .set({
        status: 'sent',
        providerMessageId: providerId,
        sentAt: new Date(),
        reason: null,
        sendingAt: null,
      })
      .where(stillQueued(row.id))
      .returning({ id: payslipEmails.id })
    if (!updated) return
    await recordSystemAudit(
      tx,
      row.organizationId,
      {
        action: 'payslip.sent',
        entityType: 'payroll_run',
        entityId: row.runId,
        after: { lineId: row.lineId, emailId: row.id, month: run.month },
      },
      'Vento',
    )
  })
  return 'sent'
}
