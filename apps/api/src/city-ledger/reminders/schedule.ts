// The `city-ledger.reminders` job, daily at 08:00 Lagos (spec: "Behind the scenes"): for every
// company with Send reminders on in a group with `finance` on, and every account of it with Send
// reminders on, a billing email and not archived, it queues what is due today in the company's
// hotels' time zone: the 1st's statement for the previous month (when the account has a non-zero
// closing balance or any line in the month with that company) and each open invoice's reminder
// step. The rows' unique keys make a second run (or a retried one) queue nothing more; the caller
// queues one `city-ledger.send-message` per new row. A company with no active hotel sends nothing.

import { ORPCError } from '@orpc/server'
import { dec, messageSubject, reminderStepOn, statementPeriodOn } from '@vento/shared'
import { and, eq, isNotNull, isNull, lt } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { cityLedgerMessages } from '../../db/schema/city-ledger.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { entities } from '../../db/schema/tenancy.ts'
import {
  type StatementCompany,
  statementCompany,
  statementData,
} from '../../documents/statement-data.ts'
import { logger } from '../../observability/log.ts'
import { loadFeatures } from '../../tenancy/access.ts'
import { type CompanyLedger, loadLedgers } from '../balances.ts'
import { companyToday, invoiceNumberOf } from './facts.ts'

type NewRow = typeof cityLedgerMessages.$inferInsert
type Account = Pick<typeof corporateAccounts.$inferSelect, 'id' | 'organizationId' | 'billingEmail'>

// The reminders due today on one company ledger.
export function remindersDue(
  ledger: CompanyLedger,
  today: string,
): {
  invoiceId: string
  kind: NonNullable<ReturnType<typeof reminderStepOn>>
  number: string
  dueDate: string
}[] {
  const due = []
  for (const invoice of ledger.invoices) {
    if (invoice.status !== 'issued') continue
    if (!dec(ledger.allocation.open.get(invoice.id) ?? '0').greaterThan(0)) continue
    const kind = reminderStepOn(invoice.dueDate, today)
    if (kind) {
      due.push({
        invoiceId: invoice.id,
        kind,
        number: invoiceNumberOf(invoice),
        dueDate: invoice.dueDate,
      })
    }
  }
  return due
}

async function statementRow(
  db: Database,
  company: StatementCompany,
  account: Account,
  period: { from: string; to: string },
): Promise<NewRow | null> {
  const [already] = await db
    .select({ id: cityLedgerMessages.id })
    .from(cityLedgerMessages)
    .where(
      and(
        eq(cityLedgerMessages.accountId, account.id),
        eq(cityLedgerMessages.entityId, company.id),
        eq(cityLedgerMessages.kind, 'statement'),
        eq(cityLedgerMessages.periodFrom, period.from),
        isNull(cityLedgerMessages.sentByMemberId),
      ),
    )
  if (already) return null
  const data = await statementData(
    db,
    { organizationId: account.organizationId, userName: 'Vento' },
    { accountId: account.id, entityId: company.id, ...period },
  ).catch((error: unknown) => {
    // Too long to email (over 500 lines): left for finance to print.
    if (error instanceof ORPCError) return null
    throw error
  })
  if (!data || (data.lines.length === 0 && data.closingBalance === '0.00')) return null
  return {
    organizationId: account.organizationId,
    entityId: company.id,
    accountId: account.id,
    kind: 'statement',
    periodFrom: period.from,
    periodTo: period.to,
    recipient: account.billingEmail ?? '',
    subject: messageSubject({ kind: 'statement', companyName: company.name, ...period }),
  }
}

// Queues one company's letters for today; returns the new rows' ids.
async function queueCompany(
  db: Database,
  organizationId: string,
  entityId: string,
  now: Date,
): Promise<string[]> {
  const company = await statementCompany(db, organizationId, entityId)
  if (company.hotels.length === 0) return []
  const today = companyToday(company, now)
  const accounts = await db
    .select({
      id: corporateAccounts.id,
      organizationId: corporateAccounts.organizationId,
      billingEmail: corporateAccounts.billingEmail,
    })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.organizationId, organizationId),
        eq(corporateAccounts.remindersOn, true),
        isNull(corporateAccounts.archivedAt),
        isNotNull(corporateAccounts.billingEmail),
      ),
    )
  if (accounts.length === 0) return []
  const ledgers = await loadLedgers(
    db,
    organizationId,
    accounts.map((a) => a.id),
    { entityIds: [entityId] },
  )
  const period = statementPeriodOn(today)
  const rows: NewRow[] = []
  for (const account of accounts) {
    const ledger = ledgers.get(account.id)?.get(entityId)
    if (!ledger || !account.billingEmail) continue
    if (period) {
      const row = await statementRow(db, company, account, period)
      if (row) rows.push(row)
    }
    for (const due of remindersDue(ledger, today)) {
      rows.push({
        organizationId,
        entityId,
        accountId: account.id,
        kind: due.kind,
        invoiceId: due.invoiceId,
        recipient: account.billingEmail,
        subject: messageSubject({
          kind: due.kind,
          invoiceNumber: due.number,
          dueDate: due.dueDate,
        }),
      })
    }
  }
  if (rows.length === 0) return []
  const added = await db
    .insert(cityLedgerMessages)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: cityLedgerMessages.id })
  return added.map((r) => r.id)
}

export async function queueDueLetters(
  db: Database,
  options: { now?: Date; allFeatures?: boolean } = {},
): Promise<string[]> {
  const now = options.now ?? new Date()
  const companies = await db
    .select({ id: entities.id, organizationId: entities.organizationId })
    .from(entities)
    .where(and(eq(entities.remindersOn, true), isNull(entities.archivedAt)))
  const groups = [...new Set(companies.map((c) => c.organizationId))]
  const queued: string[] = []
  for (const organizationId of groups) {
    const features = await loadFeatures(db, organizationId, options.allFeatures ?? false)
    if (!features.includes('finance')) continue
    for (const company of companies.filter((c) => c.organizationId === organizationId)) {
      try {
        queued.push(...(await queueCompany(db, organizationId, company.id, now)))
      } catch (error) {
        // One company's problem never stops the others; the next run tries again.
        logger.error({ organizationId, entityId: company.id, err: error }, 'Reminders not queued')
      }
    }
  }
  return queued
}

// Rows still queued from an earlier run whose send job was lost (the worker died between the
// insert and the queueing): the job queues them again.
export async function stillQueued(db: Database, before: Date): Promise<string[]> {
  const rows = await db
    .select({ id: cityLedgerMessages.id })
    .from(cityLedgerMessages)
    .where(and(eq(cityLedgerMessages.status, 'queued'), lt(cityLedgerMessages.createdAt, before)))
    .limit(500)
  return rows.map((r) => r.id)
}
