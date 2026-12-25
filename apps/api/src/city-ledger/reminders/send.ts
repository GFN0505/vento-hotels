// The `city-ledger.send-message` job (spec: "Behind the scenes"): one queued log row becomes one
// email. It renders the PDF (the statement built now, or the invoice from its frozen snapshot marked
// COPY: not a print, so no copy number and no exception), sends through EmailProvider with the row's
// id as Resend's idempotency key (a retry after a crash never sends twice), then records Resend's id
// and `sent` (and, for the daily job's rows, `city_ledger.message_sent` by the system). A 4xx from
// Resend fails the row at once; a 5xx or network error is thrown for pg-boss to retry, and the last
// try fails the row. Recipients and texts are never logged.
import { ORPCError } from '@orpc/server'
import { dec, invoiceDataSchema, type StatementData } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordSystemAudit } from '../../audit/record.ts'
import type { Database } from '../../db/client.ts'
import { cityLedgerInvoices, cityLedgerMessages } from '../../db/schema/city-ledger.ts'
import { renderInvoice } from '../../documents/invoice.ts'
import { renderStatement } from '../../documents/statement.ts'
import { statementCompany, statementData } from '../../documents/statement-data.ts'
import { logger } from '../../observability/log.ts'
import {
  afterEarlierMark,
  CHECK_BEFORE_RESENDING,
  type EmailAttachment,
  type EmailProvider,
  mayHaveGone,
} from '../../providers/email.ts'
import { ProviderRejected } from '../../providers/messaging.ts'
import { reminderEmail, statementEmail } from './email.ts'
import {
  accountRow,
  companyLedgerOf,
  invoiceNumberOf,
  letterAccount,
  letterheadOf,
  openInvoices,
} from './facts.ts'
import { applyEarlyCityLedgerStatuses } from './status.ts'

export type SenderDeps = { db: Database; email: EmailProvider }

type Row = typeof cityLedgerMessages.$inferSelect
export type Letter = {
  subject: string
  text: string
  // The branded version (decision 0049): the company's name, a summary card, the PDF still attached.
  html: string
  replyTo: string | undefined
  fromName: string
  attachments: EmailAttachment[]
  // A statement's data, as its PDF shows it (tests read it rather than the PDF's bytes).
  statement?: StatementData
}

export const UNREACHABLE = "Couldn't reach the email service. Send again later."
// The invoice was paid, credited or voided between queueing and sending.
export const NO_LONGER_OPEN = 'No longer open'

class NotSendable extends Error {}

async function statementLetter(deps: SenderDeps, row: Row, now: Date): Promise<Letter> {
  const { db } = deps
  const account = await accountRow(db, row.organizationId, row.accountId)
  if (!account || !row.periodFrom || !row.periodTo) throw new NotSendable('Account not found')
  const company = await statementCompany(db, row.organizationId, row.entityId)
  const data = await statementData(
    db,
    { organizationId: row.organizationId, userName: row.sentByName ?? 'Vento' },
    { accountId: row.accountId, entityId: row.entityId, from: row.periodFrom, to: row.periodTo },
    now,
  ).catch((error: unknown) => {
    if (error instanceof ORPCError) throw new NotSendable(error.message)
    throw error
  })
  const [letterhead, ledger] = await Promise.all([
    letterheadOf(db, company),
    companyLedgerOf(db, row.organizationId, row.accountId, row.entityId),
  ])
  const email = statementEmail({
    companyName: company.name,
    account: letterAccount(account),
    from: row.periodFrom,
    to: row.periodTo,
    balance: data.closingBalance,
    open: openInvoices(ledger),
    payTo: letterhead.payTo,
    replyTo: letterhead.replyTo,
  })
  return {
    subject: row.subject || email.subject,
    text: email.text,
    html: email.html,
    replyTo: letterhead.replyTo,
    fromName: company.name,
    statement: data,
    attachments: [
      {
        filename: `Statement ${data.account.number} ${row.periodFrom} to ${row.periodTo}.pdf`,
        content: await renderStatement(data),
      },
    ],
  }
}

async function reminderLetter(deps: SenderDeps, row: Row): Promise<Letter> {
  const { db } = deps
  if (row.kind === 'statement' || !row.invoiceId) throw new NotSendable('Invoice not found')
  const [invoice] = await db
    .select({
      id: cityLedgerInvoices.id,
      kind: cityLedgerInvoices.kind,
      numberText: cityLedgerInvoices.numberText,
      legacyNumber: cityLedgerInvoices.legacyNumber,
      propertyId: cityLedgerInvoices.propertyId,
      amount: cityLedgerInvoices.amount,
      dueDate: cityLedgerInvoices.dueDate,
      snapshot: cityLedgerInvoices.snapshot,
      status: cityLedgerInvoices.status,
    })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.id, row.invoiceId),
        eq(cityLedgerInvoices.organizationId, row.organizationId),
      ),
    )
  const account = await accountRow(db, row.organizationId, row.accountId)
  if (!invoice || !account) throw new NotSendable('Invoice not found')
  const company = await statementCompany(db, row.organizationId, row.entityId)
  const [letterhead, ledger] = await Promise.all([
    letterheadOf(db, company, invoice.propertyId),
    companyLedgerOf(db, row.organizationId, row.accountId, row.entityId),
  ])
  const number = invoiceNumberOf(invoice)
  const open = ledger?.allocation.open.get(invoice.id) ?? '0.00'
  // Re-checked at send time: a reminder for an invoice paid off since it was queued never goes.
  if (invoice.status !== 'issued' || !dec(open).greaterThan(0))
    throw new NotSendable(NO_LONGER_OPEN)
  // An opening balance has no PDF (it was issued by the old system): the letter names it only.
  const attachments: EmailAttachment[] = invoice.snapshot
    ? [
        {
          filename: `Invoice ${number}.pdf`,
          content: await renderInvoice(invoiceDataSchema.parse(invoice.snapshot), {
            copy: 1,
            void: false,
            emailed: true,
          }),
        },
      ]
    : []
  const email = reminderEmail({
    kind: row.kind,
    companyName: company.name,
    account: letterAccount(account),
    invoice: { number, amount: invoice.amount, dueDate: invoice.dueDate, open },
    payTo: letterhead.payTo,
    attached: attachments.length > 0,
    replyTo: letterhead.replyTo,
  })
  return {
    subject: row.subject || email.subject,
    text: email.text,
    html: email.html,
    replyTo: letterhead.replyTo,
    fromName: company.name,
    attachments,
  }
}

// The email for one row, without sending it.
export const letterFor = (deps: SenderDeps, row: Row, now: Date): Promise<Letter> =>
  row.kind === 'statement' ? statementLetter(deps, row, now) : reminderLetter(deps, row)

const stillQueued = (id: string) =>
  and(eq(cityLedgerMessages.id, id), eq(cityLedgerMessages.status, 'queued'))

async function fail(db: Database, row: Row, reason: string, now: Date) {
  await db
    .update(cityLedgerMessages)
    .set({ status: 'failed', reason, failedAt: now, sendingAt: null })
    .where(stillQueued(row.id))
}

// Sends one queued row. `final`: pg-boss won't try again, so a provider outage fails the row.
// Returns the row's status afterwards (or null when there's no such row).
export async function sendCityLedgerMessage(
  deps: SenderDeps,
  messageId: string,
  options: { final?: boolean; now?: Date } = {},
): Promise<Row['status'] | null> {
  const now = options.now ?? new Date()
  const [row] = await deps.db
    .update(cityLedgerMessages)
    .set({ attempts: sql`${cityLedgerMessages.attempts} + 1` })
    .where(stillQueued(messageId))
    .returning()
  if (!row) {
    const [done] = await deps.db
      .select({ status: cityLedgerMessages.status })
      .from(cityLedgerMessages)
      .where(eq(cityLedgerMessages.id, messageId))
    return done?.status ?? null
  }
  const earlier = afterEarlierMark(row.sendingAt, deps.email, { final: options.final })
  if (earlier === 'busy') throw new Error('City ledger email still being sent by another worker')
  if (earlier === 'may_have_gone') {
    await fail(deps.db, row, CHECK_BEFORE_RESENDING, now)
    return 'failed'
  }
  let letter: Letter
  try {
    letter = await letterFor(deps, row, now)
  } catch (error) {
    if (!(error instanceof NotSendable)) throw error
    await fail(deps.db, row, error.message, now)
    return 'failed'
  }
  await deps.db.update(cityLedgerMessages).set({ sendingAt: new Date() }).where(stillQueued(row.id))
  let providerId: string
  try {
    const sent = await deps.email.send({
      to: row.recipient,
      subject: letter.subject,
      text: letter.text,
      html: letter.html,
      fromName: letter.fromName,
      ...(letter.replyTo ? { replyTo: letter.replyTo } : {}),
      idempotencyKey: row.id,
      attachments: letter.attachments,
    })
    // Console and file providers give no id: the row is Sent, never Delivered without a webhook.
    providerId = sent?.id ?? `local-${row.id}`
  } catch (error) {
    if (error instanceof ProviderRejected) {
      await fail(deps.db, row, error.message, now)
      return 'failed'
    }
    // ZeptoMail timed out after the request left: a retry could send the letter twice.
    if (mayHaveGone(error, deps.email)) {
      await fail(deps.db, row, CHECK_BEFORE_RESENDING, now)
      return 'failed'
    }
    logger.warn(
      { organizationId: row.organizationId, messageId: row.id, err: error },
      'City ledger email not sent yet',
    )
    if (options.final) {
      await fail(deps.db, row, UNREACHABLE, now)
      return 'failed'
    }
    // Not sent (the provider said so): the next try may send.
    await deps.db.update(cityLedgerMessages).set({ sendingAt: null }).where(stillQueued(row.id))
    throw error
  }
  await deps.db.transaction(async (tx) => {
    const [updated] = await tx
      .update(cityLedgerMessages)
      .set({
        status: 'sent',
        providerMessageId: providerId,
        sentAt: now,
        reason: null,
        sendingAt: null,
      })
      .where(stillQueued(row.id))
      .returning({ id: cityLedgerMessages.id })
    if (!updated) return
    if (!row.sentByMemberId) {
      await recordSystemAudit(
        tx,
        row.organizationId,
        {
          action: 'city_ledger.message_sent',
          entityType: 'corporate_account',
          entityId: row.accountId,
          after: {
            messageId: row.id,
            kind: row.kind,
            entityId: row.entityId,
            invoiceId: row.invoiceId,
            periodFrom: row.periodFrom,
            periodTo: row.periodTo,
          },
        },
        'Vento',
      )
    }
    await applyEarlyCityLedgerStatuses(tx, providerId)
  })
  return 'sent'
}
