// What a letter needs from the database: the company (legal name, its active hotels and their time
// zone), the hotel's email as reply-to, how to pay, and the account's open invoices with that
// company now. Scoped by group only: callers decide who may ask.
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  dec,
  formatAccountNumber,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { guestMessageSettings } from '../../db/schema/guest-messages.ts'
import { payToOf, type StatementCompany } from '../../documents/statement-data.ts'
import type { Reader } from '../../folios/context.ts'
import { type CompanyLedger, loadLedgers } from '../balances.ts'
import type { LetterAccount, OpenInvoice, PayTo } from './email.ts'

export type Letterhead = {
  replyTo: string | undefined
  payTo: PayTo[]
}

// The company's (or one hotel's) letterhead: the first hotel email set on Guest messages (that hotel
// first when given) and its collection accounts (the hotels' guest transfer accounts).
export async function letterheadOf(
  db: Reader,
  company: StatementCompany,
  hotelId?: string | null,
): Promise<Letterhead> {
  const hotels = hotelId ? company.hotels.filter((h) => h.id === hotelId) : company.hotels
  const ids = company.hotels.map((h) => h.id)
  const emails = ids.length
    ? await db
        .select({
          propertyId: guestMessageSettings.propertyId,
          replyTo: guestMessageSettings.replyTo,
        })
        .from(guestMessageSettings)
        .where(
          and(
            inArray(guestMessageSettings.propertyId, ids),
            isNotNull(guestMessageSettings.replyTo),
          ),
        )
    : []
  const order = hotelId ? [hotelId, ...ids] : ids
  const replyTo = order
    .map((id) => emails.find((e) => e.propertyId === id)?.replyTo)
    .find((email): email is string => Boolean(email))
  const payTo = await payToOf(db, hotels.length ? hotels : company.hotels)
  return {
    replyTo,
    payTo: payTo.map(({ bank, accountNumber, accountName }) => ({
      bank,
      accountNumber,
      accountName,
    })),
  }
}

// "Today" for a company's letters: the calendar date in its hotels' time zone.
export const companyToday = (company: Pick<StatementCompany, 'hotels'>, now: Date) =>
  calendarDateIn(company.hotels[0]?.timeZone ?? DEFAULT_TIME_ZONE, now)

export const letterAccount = (
  account: Pick<typeof corporateAccounts.$inferSelect, 'name' | 'number' | 'contactName'>,
): LetterAccount => ({
  name: account.name,
  number: formatAccountNumber(account.number),
  contactName: account.contactName,
})

// The reference a letter names for an invoice: an opening balance's old number.
export const invoiceNumberOf = (invoice: {
  kind: 'stay' | 'opening'
  numberText: string
  legacyNumber: string | null
}) =>
  invoice.kind === 'opening' ? (invoice.legacyNumber ?? invoice.numberText) : invoice.numberText

// Issued invoices with money still open, oldest due first.
export function openInvoices(ledger: CompanyLedger | undefined): OpenInvoice[] {
  if (!ledger) return []
  return ledger.invoices
    .filter((i) => i.status === 'issued')
    .map((i) => ({ invoice: i, open: ledger.allocation.open.get(i.id) ?? '0.00' }))
    .filter((row) => dec(row.open).greaterThan(0))
    .sort((a, b) => (a.invoice.dueDate < b.invoice.dueDate ? -1 : 1))
    .map(({ invoice, open }) => ({
      number: invoiceNumberOf(invoice),
      amount: toAmount(invoice.amount),
      dueDate: invoice.dueDate,
      open,
    }))
}

export async function companyLedgerOf(
  db: Reader,
  organizationId: string,
  accountId: string,
  entityId: string,
): Promise<CompanyLedger | undefined> {
  const ledgers = await loadLedgers(db, organizationId, [accountId], { entityIds: [entityId] })
  return ledgers.get(accountId)?.get(entityId)
}

export async function accountRow(db: Reader, organizationId: string, accountId: string) {
  const [row] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, organizationId),
      ),
    )
  return row
}
