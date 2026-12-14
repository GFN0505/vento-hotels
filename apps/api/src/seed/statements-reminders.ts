// The demo's statements and reminders (spec: stage-5-statements-reminders.md, "Demo seed"):
// - Kora Hospitality Ltd's Send reminders turned on by Kunle (Acme's own switch is on by default);
// - Acme Energy Ltd's log: last month's statement sent on the 1st at 08:00 and Delivered, and the
//   "7 days past due" reminder for its VI/2610/0214 opening balance Failed with Resend's bounce
//   reason (Acme's accounts mailbox was full that day).
// The rows are written as the jobs would have left them (Resend's ids are made up), without audit
// events: those would carry today's time for letters sent weeks ago. Everything is made up.
import {
  addDays,
  calendarDateIn,
  instantAt,
  messageSubject,
  newId,
  statementPeriodOn,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { setCompanyReminders } from '../city-ledger/reminders/service.ts'
import type { Database } from '../db/client.ts'
import { cityLedgerInvoices, cityLedgerMessages } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

const TIME_ZONE = 'Africa/Lagos'
export const ACME_BOUNCE =
  "Email bounced · The recipient's mailbox is full (accounts@acme-energy.example)"

export type RemindersSeedContext = {
  organizationId: string
  hospitalityId: string
  acmeId: string
  // Kunle with every hotel.
  kunle: Access
  now?: Date
}

export async function seedStatementsReminders(
  tx: Tx,
  context: RemindersSeedContext,
): Promise<string[]> {
  const now = context.now ?? new Date()
  await setCompanyReminders(db(tx), context.kunle, { entityId: context.hospitalityId, on: true })
  const [acme] = await tx
    .select({ billingEmail: corporateAccounts.billingEmail })
    .from(corporateAccounts)
    .where(eq(corporateAccounts.id, context.acmeId))
  const [opening] = await tx
    .select({ id: cityLedgerInvoices.id, dueDate: cityLedgerInvoices.dueDate })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.organizationId, context.organizationId),
        eq(cityLedgerInvoices.accountId, context.acmeId),
        eq(cityLedgerInvoices.legacyNumber, 'VI/2610/0214'),
      ),
    )
  if (!acme?.billingEmail || !opening) throw new Error("The demo needs Acme's VI/2610/0214")
  const firstOfMonth = `${calendarDateIn(TIME_ZONE, now).slice(0, 7)}-01`
  const period = statementPeriodOn(firstOfMonth)
  if (!period) throw new Error('No statement period')
  const sentOn = instantAt(firstOfMonth, '08:00', TIME_ZONE)
  // Never in the future: on a fresh seed the invoice may not be 7 days past due yet.
  const today = calendarDateIn(TIME_ZONE, now)
  const due7 = addDays(opening.dueDate, 7)
  const reminderDay = due7.localeCompare(today) < 0 ? due7 : today
  const reminderAt = instantAt(reminderDay, '08:00', TIME_ZONE)
  const minutes = (at: Date, n: number) => new Date(at.getTime() + n * 60_000)
  const base = {
    organizationId: context.organizationId,
    entityId: context.hospitalityId,
    accountId: context.acmeId,
    recipient: acme.billingEmail,
  }
  const rows = [
    {
      ...base,
      id: newId(),
      kind: 'statement' as const,
      periodFrom: period.from,
      periodTo: period.to,
      subject: messageSubject({
        kind: 'statement',
        companyName: 'Kora Hospitality Ltd',
        ...period,
      }),
      status: 'delivered' as const,
      providerMessageId: `re_demo_${newId()}`,
      attempts: 1,
      createdAt: sentOn,
      sentAt: minutes(sentOn, 1),
      deliveredAt: minutes(sentOn, 2),
    },
    {
      ...base,
      id: newId(),
      kind: 'past_7' as const,
      invoiceId: opening.id,
      subject: messageSubject({
        kind: 'past_7',
        invoiceNumber: 'VI/2610/0214',
        dueDate: opening.dueDate,
      }),
      status: 'failed' as const,
      providerMessageId: `re_demo_${newId()}`,
      reason: ACME_BOUNCE,
      attempts: 1,
      createdAt: reminderAt,
      sentAt: minutes(reminderAt, 1),
      failedAt: minutes(reminderAt, 3),
    },
  ]
  await tx.insert(cityLedgerMessages).values(rows).onConflictDoNothing()
  return [
    "Statements and reminders (as Kunle): Corporate accounts › Acme Energy Ltd › Statements and reminders shows last month's statement Delivered and the VI/2610/0214 reminder Failed (mailbox full); Send now emails a statement (it lands in the console or .data/outbox); Settings › Companies › Kora Hospitality Ltd has Send reminders on",
  ]
}
