// Statements and reminders from the app (spec: "Switches", "Send now", "Log"): the company's and the
// account's Send reminders, Send now, and the log on the account page. Everything needs the
// `finance` switch; the switches and Send now need `city_ledger.remind` (finance, owner) and access
// to every hotel of the company (the account switch: every active hotel of each company it has
// invoices with; Send now: of the chosen company). The log reads as the account's invoices do and
// shows only companies with a hotel in the reader's access.
import { ORPCError } from '@orpc/server'
import {
  type CityLedgerMessageRow,
  clockAt,
  messageSubject,
  messageTitle,
  type Page,
  REMINDER_RULES,
  sendNowPeriod,
} from '@vento/shared'
import { and, count, desc, eq, gt, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../audit/record.ts'
import { requireFigures, seesHotel, viewOf, visibleAccountIds } from '../../corporate/scope.ts'
import type { Database } from '../../db/client.ts'
import { cityLedgerInvoices, cityLedgerMessages } from '../../db/schema/city-ledger.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { entities, properties } from '../../db/schema/tenancy.ts'
import { statementCompany } from '../../documents/statement-data.ts'
import type { JobQueue } from '../../jobs/queue.ts'
import { reportError } from '../../observability/errors.ts'
import type { EmailProvider } from '../../providers/email.ts'
import { type Access, can, requireFeature, requirePermission } from '../../tenancy/access.ts'
import { accountArchived, accountNotFound } from '../errors.ts'
import { companyToday } from './facts.ts'
import { sendCityLedgerMessage, UNREACHABLE } from './send.ts'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE'
const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const REMIND_ONLY = 'Only finance and the owner can send statements and reminders.'
const companyNotFound = () =>
  make('NOT_FOUND', 'COMPANY_NOT_FOUND', "We couldn't find that company")
const companyAccess = (name: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `Statements and reminders cover every ${name} hotel. Only someone who works at all of them can change them. Ask finance.`,
  )
const noBillingEmail = () =>
  make('BAD_REQUEST', 'NO_BILLING_EMAIL', 'Add a billing email to send statements and reminders')
const sentRecently = (at: Date, timeZone: string) =>
  make(
    'CONFLICT',
    'SENT_RECENTLY',
    `Sent at ${clockAt(at, timeZone)}. Try again in a few minutes.`,
    { at: at.toISOString() },
  )

const notSent = (reason: string) =>
  make('SERVICE_UNAVAILABLE', 'STATEMENT_NOT_SENT', `The statement wasn't sent. ${reason}`)

function requireRemind(access: Access): void {
  requireFeature(access, 'finance')
  requirePermission(access, 'city_ledger.remind', REMIND_ONLY)
}

// The hotels of some companies (archived ones too when `all`), for the access rules.
async function hotelsOfCompanies(
  db: Pick<Database, 'select'>,
  organizationId: string,
  entityIds: readonly string[],
  options: { all: boolean },
) {
  if (entityIds.length === 0) return []
  const rows = await db
    .select({
      id: properties.id,
      entityId: properties.entityId,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, organizationId),
        inArray(properties.entityId, [...entityIds]),
      ),
    )
  return options.all ? rows : rows.filter((r) => r.archivedAt === null)
}

// --- Switches ----------------------------------------------------------------------------------------

export async function setCompanyReminders(
  db: Database,
  access: Access,
  input: { entityId: string; on: boolean },
): Promise<{ on: boolean }> {
  requireRemind(access)
  return db.transaction(async (tx) => {
    const [company] = await tx
      .select({ id: entities.id, name: entities.name, on: entities.remindersOn })
      .from(entities)
      .where(
        and(eq(entities.id, input.entityId), eq(entities.organizationId, access.organizationId)),
      )
      .for('no key update')
    if (!company) throw companyNotFound()
    const hotels = await hotelsOfCompanies(tx, access.organizationId, [company.id], { all: true })
    if (!hotels.every((h) => seesHotel(access, h.id))) throw companyAccess(company.name)
    if (company.on === input.on) return { on: company.on }
    await tx.update(entities).set({ remindersOn: input.on }).where(eq(entities.id, company.id))
    await recordAudit(tx, access, {
      action: 'city_ledger.reminders_switched',
      entityType: 'entity',
      entityId: company.id,
      before: { remindersOn: company.on },
      after: { remindersOn: input.on, scope: 'company', entityName: company.name },
    })
    return { on: input.on }
  })
}

export async function setAccountReminders(
  db: Database,
  access: Access,
  input: { accountId: string; on: boolean },
): Promise<{ on: boolean }> {
  requireRemind(access)
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({
        id: corporateAccounts.id,
        name: corporateAccounts.name,
        on: corporateAccounts.remindersOn,
      })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.id, input.accountId),
          eq(corporateAccounts.organizationId, access.organizationId),
        ),
      )
      .for('no key update')
    if (!account) throw accountNotFound()
    const companies = await tx
      .selectDistinct({ entityId: cityLedgerInvoices.entityId, name: entities.name })
      .from(cityLedgerInvoices)
      .innerJoin(entities, eq(entities.id, cityLedgerInvoices.entityId))
      .where(
        and(
          eq(cityLedgerInvoices.organizationId, access.organizationId),
          eq(cityLedgerInvoices.accountId, account.id),
        ),
      )
    const hotels = await hotelsOfCompanies(
      tx,
      access.organizationId,
      companies.map((c) => c.entityId),
      { all: false },
    )
    const outside = hotels.find((h) => !seesHotel(access, h.id))
    if (outside) {
      throw companyAccess(companies.find((c) => c.entityId === outside.entityId)?.name ?? 'company')
    }
    if (account.on === input.on) return { on: account.on }
    // No version bump: the switch isn't part of the account's form, so an open Edit stays current.
    await tx
      .update(corporateAccounts)
      .set({ remindersOn: input.on })
      .where(eq(corporateAccounts.id, account.id))
    await recordAudit(tx, access, {
      action: 'city_ledger.reminders_switched',
      entityType: 'corporate_account',
      entityId: account.id,
      before: { remindersOn: account.on },
      after: { remindersOn: input.on, scope: 'account', accountName: account.name },
    })
    return { on: input.on }
  })
}

// --- Send now ----------------------------------------------------------------------------------------

export type SendNowDeps = {
  db: Database
  email: EmailProvider
  queue?: JobQueue | undefined
}

// One company's statement from the 1st of the previous month to today, whatever the switches say.
// Refused within 5 minutes of the last Send now for the same account and company (checked under
// the account's row lock, so two clicks can't both pass; a failed one doesn't count). Sent by the
// job when jobs run, otherwise (or when queueing fails) here after the commit; a row that couldn't
// be sent is marked Failed and the member told, never left Queued behind a success.
export async function sendStatementNow(
  deps: SendNowDeps,
  access: Access,
  input: { accountId: string; entityId: string },
  now = new Date(),
): Promise<{ id: string; to: string }> {
  requireRemind(access)
  const { db } = deps
  const company = await statementCompany(db, access.organizationId, input.entityId).catch(
    (error: unknown) => {
      if (error instanceof ORPCError && error.code === 'NOT_FOUND') throw companyNotFound()
      throw error
    },
  )
  if (company.hotels.length === 0) throw companyNotFound()
  if (!access.allProperties && !company.hotels.every((h) => seesHotel(access, h.id))) {
    throw companyAccess(company.name)
  }
  const timeZone = company.hotels[0]?.timeZone ?? 'Africa/Lagos'
  const period = sendNowPeriod(companyToday(company, now))
  const sent = await db.transaction(async (tx) => {
    const [account] = await tx
      .select({
        id: corporateAccounts.id,
        name: corporateAccounts.name,
        billingEmail: corporateAccounts.billingEmail,
        archivedAt: corporateAccounts.archivedAt,
      })
      .from(corporateAccounts)
      .where(
        and(
          eq(corporateAccounts.id, input.accountId),
          eq(corporateAccounts.organizationId, access.organizationId),
        ),
      )
      .for('no key update')
    if (!account) throw accountNotFound()
    if (account.archivedAt) throw accountArchived(account.name)
    if (!account.billingEmail) throw noBillingEmail()
    const since = new Date(now.getTime() - REMINDER_RULES.sendNowWaitMinutes * 60_000)
    const [recent] = await tx
      .select({ at: cityLedgerMessages.createdAt })
      .from(cityLedgerMessages)
      .where(
        and(
          eq(cityLedgerMessages.accountId, account.id),
          eq(cityLedgerMessages.entityId, company.id),
          eq(cityLedgerMessages.kind, 'statement'),
          isNotNull(cityLedgerMessages.sentByMemberId),
          // A Send now that failed can be tried again at once.
          ne(cityLedgerMessages.status, 'failed'),
          gt(cityLedgerMessages.createdAt, since),
        ),
      )
      .orderBy(desc(cityLedgerMessages.createdAt))
      .limit(1)
    if (recent) throw sentRecently(recent.at, timeZone)
    const [row] = await tx
      .insert(cityLedgerMessages)
      .values({
        organizationId: access.organizationId,
        entityId: company.id,
        accountId: account.id,
        kind: 'statement',
        periodFrom: period.from,
        periodTo: period.to,
        recipient: account.billingEmail,
        subject: messageSubject({ kind: 'statement', companyName: company.name, ...period }),
        sentByMemberId: access.memberId,
        sentByName: access.userName,
        createdAt: now,
      })
      .returning({ id: cityLedgerMessages.id })
    if (!row) throw new Error('statement row not written')
    await recordAudit(tx, access, {
      action: 'city_ledger.statement_sent',
      entityType: 'corporate_account',
      entityId: account.id,
      after: {
        messageId: row.id,
        accountName: account.name,
        entityId: company.id,
        entityName: company.name,
        from: period.from,
        to: period.to,
        // A business address, not guest data.
        recipient: account.billingEmail,
      },
    })
    return { id: row.id, to: account.billingEmail }
  })
  if (deps.queue) {
    try {
      await deps.queue.send('city-ledger.send-message', { messageId: sent.id })
      return sent
    } catch (error) {
      // The row is committed: send it here rather than leave it waiting for the daily job.
      reportError(error, 'city-ledger.send-message')
    }
  }
  const status = await sendCityLedgerMessage(deps, sent.id, { final: true, now }).catch(
    async (error: unknown) => {
      reportError(error, 'city-ledger.send-message')
      await db
        .update(cityLedgerMessages)
        .set({ status: 'failed', reason: UNREACHABLE, failedAt: now })
        .where(and(eq(cityLedgerMessages.id, sent.id), eq(cityLedgerMessages.status, 'queued')))
      return 'failed' as const
    },
  )
  if (status === 'failed') {
    const [row] = await db
      .select({ reason: cityLedgerMessages.reason })
      .from(cityLedgerMessages)
      .where(eq(cityLedgerMessages.id, sent.id))
    throw notSent(row?.reason ?? UNREACHABLE)
  }
  return sent
}

// --- The log -----------------------------------------------------------------------------------------

export async function listMessages(
  db: Database,
  access: Access,
  input: { accountId: string; page?: number; pageSize?: number },
): Promise<Page<CityLedgerMessageRow>> {
  requireFeature(access, 'finance')
  requireFigures(access)
  const view = await viewOf(db, access, undefined)
  const visible = await visibleAccountIds(db, access, view, [input.accountId])
  if (!visible.has(input.accountId)) throw accountNotFound()
  const page = input.page ?? 1
  const pageSize = input.pageSize ?? 10
  const companies = [...view.entityIds]
  if (companies.length === 0) return { items: [], page, pageSize, total: 0 }
  const where = and(
    eq(cityLedgerMessages.organizationId, access.organizationId),
    eq(cityLedgerMessages.accountId, input.accountId),
    inArray(cityLedgerMessages.entityId, companies),
  )
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: cityLedgerMessages.id,
        kind: cityLedgerMessages.kind,
        entityName: entities.name,
        invoiceNumber: sql<
          string | null
        >`case when ${cityLedgerInvoices.kind} = 'opening' then coalesce(${cityLedgerInvoices.legacyNumber}, ${cityLedgerInvoices.numberText}) else ${cityLedgerInvoices.numberText} end`,
        periodFrom: cityLedgerMessages.periodFrom,
        periodTo: cityLedgerMessages.periodTo,
        recipient: cityLedgerMessages.recipient,
        sentByName: cityLedgerMessages.sentByName,
        status: cityLedgerMessages.status,
        reason: cityLedgerMessages.reason,
        createdAt: cityLedgerMessages.createdAt,
        sentAt: cityLedgerMessages.sentAt,
        deliveredAt: cityLedgerMessages.deliveredAt,
        failedAt: cityLedgerMessages.failedAt,
      })
      .from(cityLedgerMessages)
      .innerJoin(entities, eq(entities.id, cityLedgerMessages.entityId))
      .leftJoin(cityLedgerInvoices, eq(cityLedgerInvoices.id, cityLedgerMessages.invoiceId))
      .where(where)
      .orderBy(desc(cityLedgerMessages.createdAt), desc(cityLedgerMessages.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ n: count() }).from(cityLedgerMessages).where(where),
  ])
  return {
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: messageTitle(row),
      entityName: row.entityName,
      to: row.recipient,
      sentBy: row.sentByName,
      status: row.status,
      reason: row.reason,
      queuedAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      failedAt: row.failedAt?.toISOString() ?? null,
    })),
    page,
    pageSize,
    total: total?.n ?? 0,
  }
}

// What the account page shows of the switches (`can.remind` with the finance switch and the
// account not archived).
export const canRemind = (access: Access) =>
  access.features.includes('finance') && can(access, 'city_ledger.remind')
