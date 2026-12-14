// A statement of account's data (spec: "Statement"), built when it is printed, never stored: one
// corporate account with one company for a period. Opening balance = what was owed before From;
// then invoices (stay invoices and opening balances), voids (a line reversing the invoice, on the
// date it was voided), active receipts, approved credit notes and WHT deducted (Stage 5 brick 3) in
// date order with a running balance; the closing balance and the ageing as of To, from the stored
// allocations as they stood then. Undone receipts are left out, as from every balance. Access is
// the caller's: this only scopes by group.
import {
  ageingBuckets,
  calendarDateIn,
  dec,
  formatAccountNumber,
  nightsBetween,
  STATEMENT_MAX_LINES,
  type StatementData,
  type StatementInput,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import {
  ageingOf,
  type CompanyLedger,
  type LedgerCreditNoteRow,
  type LedgerInvoiceRow,
  type LedgerWhtRow,
  loadLedgers,
  orderOf,
  stateOf,
} from '../city-ledger/balances.ts'
import { accountNotFound } from '../city-ledger/errors.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { statementLines } from '../db/schema/matching.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import type { Reader } from '../folios/context.ts'
import { shortAccount } from '../matching/pool.ts'
import type { Access } from '../tenancy/access.ts'
import { companyNotFound, statementPeriod, statementTooLong } from './errors.ts'
import { dateTime, naira, nights } from './print-format.ts'

type Who = Pick<Access, 'organizationId' | 'userName'>
type Ledger = Pick<CompanyLedger, 'invoices' | 'receipts'> &
  Partial<Pick<CompanyLedger, 'wht' | 'creditNotes'>>
type Receipt = CompanyLedger['receipts'][number]

export type StatementCompany = {
  id: string
  name: string
  rcNumber: string | null
  tin: string | null
  hotels: { id: string; name: string; prefix: string; businessDate: string; timeZone: string }[]
}

export async function statementCompany(
  db: Reader,
  organizationId: string,
  entityId: string,
): Promise<StatementCompany> {
  const [entity] = await db
    .select({
      id: entities.id,
      name: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
    })
    .from(entities)
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, organizationId)))
  if (!entity) throw companyNotFound()
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      prefix: properties.bookingPrefix,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, organizationId),
        eq(properties.entityId, entityId),
        isNull(properties.archivedAt),
      ),
    )
    .orderBy(properties.name)
  return { ...entity, hotels }
}

// --- The entries (pure) ---------------------------------------------------------------------------

export type Entry =
  | { kind: 'invoice'; date: string; order: string; invoice: LedgerInvoiceRow }
  | { kind: 'void'; date: string; order: string; invoice: LedgerInvoiceRow }
  | { kind: 'receipt'; date: string; order: string; receipt: Receipt }
  | { kind: 'receipt_reversed'; date: string; order: string; receipt: Receipt }
  | { kind: 'credit_note'; date: string; order: string; note: LedgerCreditNoteRow }
  | { kind: 'wht'; date: string; order: string; wht: LedgerWhtRow }
  | { kind: 'wht_released'; date: string; order: string; wht: LedgerWhtRow }

// Receipts that ever counted: an Undo within 8 seconds never did; a reversal did until its date, so
// a statement already sent never changes: the receipt stays on its date and the reversal is its own
// line on the business date it was reversed (as a voided invoice is).
const counted = (ledger: Ledger) => ledger.receipts.filter((r) => r.releaseKind !== 'undo')
const reversedOn = (receipt: Receipt) =>
  receipt.releaseKind === 'reverse' ? (receipt.reverseBusinessDate ?? null) : null
const voidDate = (invoice: LedgerInvoiceRow & { voidBusinessDate?: string | null }) =>
  invoice.voidBusinessDate ?? null

// What was owed before `from`, and the period's entries in date order (an invoice before its void,
// receipts after the day's invoices).
export function entriesOf(
  ledger: Ledger & { invoices: (LedgerInvoiceRow & { voidBusinessDate?: string | null })[] },
  from: string,
  to: string,
): { opening: string; entries: Entry[] } {
  let opening = dec('0')
  const entries: Entry[] = []
  const within = (date: string) => date >= from && date <= to
  for (const invoice of ledger.invoices) {
    if (invoice.issueDate < from) opening = opening.plus(invoice.amount)
    else if (within(invoice.issueDate)) {
      entries.push({
        kind: 'invoice',
        date: invoice.issueDate,
        order: `0:${orderOf(invoice)}`,
        invoice,
      })
    }
    const voided = invoice.status === 'void' ? voidDate(invoice) : null
    if (voided && voided < from) opening = opening.minus(invoice.amount)
    else if (voided && within(voided)) {
      entries.push({ kind: 'void', date: voided, order: `1:${orderOf(invoice)}`, invoice })
    }
  }
  for (const receipt of counted(ledger)) {
    const order = `${receipt.createdAt.toISOString()}:${receipt.id}`
    if (receipt.receivedOn < from) opening = opening.minus(receipt.amount)
    else if (within(receipt.receivedOn)) {
      entries.push({ kind: 'receipt', date: receipt.receivedOn, order: `2:${order}`, receipt })
    }
    const reversed = reversedOn(receipt)
    if (reversed && reversed < from) opening = opening.plus(receipt.amount)
    else if (reversed && within(reversed)) {
      entries.push({ kind: 'receipt_reversed', date: reversed, order: `3:${order}`, receipt })
    }
  }
  // Approved credit notes, on the business date they were approved.
  for (const note of ledger.creditNotes ?? []) {
    if (note.status !== 'approved' || !note.businessDate) continue
    if (note.businessDate < from) opening = opening.minus(note.amount)
    else if (within(note.businessDate)) {
      entries.push({ kind: 'credit_note', date: note.businessDate, order: `4:${note.id}`, note })
    }
  }
  // WHT on the business date it was recorded; a release on a later date is its own line (one
  // released the same day never showed). WHT of an undone receipt never happened.
  const undone = new Set(ledger.receipts.filter((r) => r.releaseKind === 'undo').map((r) => r.id))
  for (const wht of ledger.wht ?? []) {
    if (undone.has(wht.receiptId) || wht.releaseBusinessDate === wht.businessDate) continue
    const order = `${wht.createdAt.toISOString()}:${wht.id}`
    if (wht.businessDate < from) opening = opening.minus(wht.amount)
    else if (within(wht.businessDate)) {
      entries.push({ kind: 'wht', date: wht.businessDate, order: `5:${order}`, wht })
    }
    const released = wht.releaseBusinessDate
    if (released && released < from) opening = opening.plus(wht.amount)
    else if (released && within(released)) {
      entries.push({ kind: 'wht_released', date: released, order: `6:${order}`, wht })
    }
  }
  entries.sort((a, b) =>
    a.date === b.date ? a.order.localeCompare(b.order) : a.date < b.date ? -1 : 1,
  )
  return { opening: toAmount(opening), entries }
}

// "K. Ajibola"
const initialled = (firstName: string, lastName: string) =>
  `${firstName.trim().charAt(0).toUpperCase()}. ${lastName.trim()}`

// --- The loader -----------------------------------------------------------------------------------

async function voidDates(db: Reader, invoices: readonly LedgerInvoiceRow[]) {
  const voided = invoices.filter((i) => i.status === 'void').map((i) => i.id)
  if (voided.length === 0) return new Map<string, string | null>()
  const rows = await db
    .select({ id: cityLedgerInvoices.id, date: cityLedgerInvoices.voidBusinessDate })
    .from(cityLedgerInvoices)
    .where(inArray(cityLedgerInvoices.id, voided))
  return new Map(rows.map((row) => [row.id, row.date]))
}

async function guestsOf(db: Reader, stayIds: readonly string[]) {
  if (stayIds.length === 0) return new Map<string, { name: string; nights: number }>()
  const rows = await db
    .select({
      id: stays.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      arrival: stays.arrival,
      departure: stays.departure,
    })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(inArray(stays.id, [...stayIds]))
  return new Map(
    rows.map((row) => [
      row.id,
      {
        name: initialled(row.firstName, row.lastName),
        nights: nightsBetween(row.arrival, row.departure),
      },
    ]),
  )
}

async function receiptSources(db: Reader, receipts: readonly Receipt[]) {
  if (receipts.length === 0) {
    return { banks: new Map<string, string>(), refs: new Map<string, string | null>() }
  }
  const [banks, refs] = await Promise.all([
    db
      .select({
        id: bankAccounts.id,
        bank: bankAccounts.bankName,
        number: bankAccounts.accountNumber,
      })
      .from(bankAccounts)
      .where(inArray(bankAccounts.id, [...new Set(receipts.map((r) => r.bankAccountId))])),
    db
      .select({ id: statementLines.id, reference: statementLines.reference })
      .from(statementLines)
      .where(inArray(statementLines.id, [...new Set(receipts.map((r) => r.statementLineId))])),
  ])
  return {
    banks: new Map(banks.map((b) => [b.id, shortAccount(b.bank, b.number.slice(-4))])),
    refs: new Map(refs.map((r) => [r.id, r.reference])),
  }
}

// One block per guest transfer account of the hotels on the statement (all the company's hotels
// when no invoice names one); hotels sharing an account share its block.
export async function payToOf(db: Reader, hotels: StatementCompany['hotels']) {
  const accountOf = new Map<string, string>()
  for (const hotel of hotels) {
    const id = (await methodSettings(db, hotel.id)).bank_transfer.guestTransferAccountId
    if (id) accountOf.set(hotel.id, id)
  }
  const ids = [...new Set(accountOf.values())]
  if (ids.length === 0) return []
  const rows = await db
    .select({
      id: bankAccounts.id,
      bank: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      accountName: bankAccounts.accountName,
    })
    .from(bankAccounts)
    .where(and(inArray(bankAccounts.id, ids), isNull(bankAccounts.archivedAt)))
  return ids.flatMap((id) => {
    const row = rows.find((r) => r.id === id)
    if (!row) return []
    const names = hotels.filter((h) => accountOf.get(h.id) === id).map((h) => h.name)
    return [
      {
        bank: row.bank,
        accountNumber: row.accountNumber,
        accountName: row.accountName,
        hotels: names,
      },
    ]
  })
}

export async function statementData(
  db: Reader,
  who: Who,
  input: StatementInput,
  now: Date = new Date(),
): Promise<StatementData> {
  if (input.from > input.to) throw statementPeriod()
  const [account] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, input.accountId),
        eq(corporateAccounts.organizationId, who.organizationId),
      ),
    )
  if (!account) throw accountNotFound()
  const company = await statementCompany(db, who.organizationId, input.entityId)
  const ledgers = await loadLedgers(db, who.organizationId, [account.id], {
    entityIds: [company.id],
    until: input.to,
  })
  const ledger = ledgers.get(account.id)?.get(company.id)
  const invoices = ledger?.invoices ?? []
  const voids = await voidDates(db, invoices)
  const withVoids = invoices.map((i) => ({ ...i, voidBusinessDate: voids.get(i.id) ?? null }))
  const full = {
    invoices: withVoids,
    receipts: ledger?.receipts ?? [],
    allocations: ledger?.allocations ?? [],
    wht: (ledger?.wht ?? []).filter((w) => w.businessDate <= input.to),
    creditNotes: ledger?.creditNotes ?? [],
  }
  const { opening, entries } = entriesOf(full, input.from, input.to)
  // Counted before anything else is read: a long period is refused cheaply.
  if (entries.length > STATEMENT_MAX_LINES) throw statementTooLong(entries.length)
  const shown = entries.flatMap((e) =>
    e.kind === 'invoice' || e.kind === 'void' ? [e.invoice] : [],
  )
  const [people, sources] = await Promise.all([
    guestsOf(db, [...new Set(shown.flatMap((i) => (i.stayId ? [i.stayId] : [])))]),
    receiptSources(
      db,
      entries.flatMap((e) =>
        e.kind === 'receipt' || e.kind === 'receipt_reversed' ? [e.receipt] : [],
      ),
    ),
  ])
  const prefixOf = new Map(company.hotels.map((h) => [h.id, h.prefix]))
  const detailOf = (invoice: LedgerInvoiceRow) => {
    if (invoice.kind === 'opening') return 'Opening balance'
    const guest = invoice.stayId ? people.get(invoice.stayId) : undefined
    return [
      guest?.name,
      invoice.propertyId ? prefixOf.get(invoice.propertyId) : null,
      guest ? nights(guest.nights) : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const referenceOf = (invoice: LedgerInvoiceRow) =>
    invoice.kind === 'opening' ? (invoice.legacyNumber ?? invoice.numberText) : invoice.numberText
  let running = dec(opening)
  const invoiceById = new Map(invoices.map((i) => [i.id, i]))
  // What each receipt paid, as allocated at the end of To.
  const paidBy = stateOf(full, input.to).byReceipt
  const paidWords = (receiptId: string) =>
    (paidBy.get(receiptId) ?? [])
      .map((a) => `${against(a.invoiceId)} ${naira(a.amount)}`)
      .join(', ')
  const against = (invoiceId: string) => {
    const invoice = invoiceById.get(invoiceId)
    return invoice ? referenceOf(invoice) : ''
  }
  const lines = entries.map((entry) => {
    if (entry.kind === 'credit_note') {
      running = running.minus(entry.note.amount)
      return {
        date: entry.date,
        reference: entry.note.numberText ?? '',
        detail: `Credit note · against ${against(entry.note.invoiceId)} · ${entry.note.reason}`,
        charges: null,
        payments: toAmount(entry.note.amount),
        balance: toAmount(running),
      }
    }
    if (entry.kind === 'wht' || entry.kind === 'wht_released') {
      const released = entry.kind === 'wht_released'
      running = released ? running.plus(entry.wht.amount) : running.minus(entry.wht.amount)
      const certificate = entry.wht.certificateNumber
        ? `certificate ${entry.wht.certificateNumber}`
        : 'certificate awaited'
      return {
        date: entry.date,
        reference: against(entry.wht.invoiceId),
        detail: released ? 'WHT deducted · released' : `WHT deducted · ${certificate}`,
        charges: null,
        payments: toAmount(released ? dec(entry.wht.amount).neg() : entry.wht.amount),
        balance: toAmount(running),
      }
    }
    if (entry.kind === 'receipt_reversed') {
      running = running.plus(entry.receipt.amount)
      const bank = sources.banks.get(entry.receipt.bankAccountId) ?? 'Bank account'
      return {
        date: entry.date,
        reference: sources.refs.get(entry.receipt.statementLineId) ?? 'Transfer',
        detail: `Transfer reversed · ${bank}`,
        charges: null,
        payments: toAmount(dec(entry.receipt.amount).neg()),
        balance: toAmount(running),
      }
    }
    if (entry.kind === 'receipt') {
      running = running.minus(entry.receipt.amount)
      const bank = sources.banks.get(entry.receipt.bankAccountId) ?? 'Bank account'
      return {
        date: entry.date,
        reference: sources.refs.get(entry.receipt.statementLineId) ?? 'Transfer',
        detail: [`Transfer received · ${bank}`, paidWords(entry.receipt.id)]
          .filter(Boolean)
          .join(' · '),
        charges: null,
        payments: toAmount(entry.receipt.amount),
        balance: toAmount(running),
      }
    }
    const reversing = entry.kind === 'void'
    running = reversing ? running.minus(entry.invoice.amount) : running.plus(entry.invoice.amount)
    return {
      date: entry.date,
      reference: referenceOf(entry.invoice),
      detail: reversing ? `Void · ${detailOf(entry.invoice)}` : detailOf(entry.invoice),
      charges: toAmount(reversing ? dec(entry.invoice.amount).neg() : entry.invoice.amount),
      payments: null,
      balance: toAmount(running),
    }
  })
  const ageing = ledger ? ageingOf({ ...ledger, ...full }, input.to) : ageingBuckets([], input.to)
  const onStatement = new Set(shown.flatMap((i) => (i.propertyId ? [i.propertyId] : [])))
  const payHotels = company.hotels.filter((h) => onStatement.has(h.id))
  const timeZone = company.hotels[0]?.timeZone ?? 'Africa/Lagos'
  const latest = company.hotels
    .map((h) => h.businessDate)
    .sort()
    .at(-1)
  return {
    issuer: { entityName: company.name, rcNumber: company.rcNumber, tin: company.tin },
    account: {
      name: account.name,
      number: formatAccountNumber(account.number),
      billingAddress: account.billingAddress,
      contactName: account.contactName,
      creditLimit: toAmount(account.creditLimit),
      termsDays: account.paymentTermsDays,
    },
    from: input.from,
    to: input.to,
    issuedOn: latest ?? calendarDateIn(timeZone, now),
    openingBalance: opening,
    lines,
    closingBalance: toAmount(running),
    ageing,
    payTo: await payToOf(db, payHotels.length ? payHotels : company.hotels),
    generatedLine: `Generated by Vento · ${dateTime(now, timeZone)} · ${who.userName}`,
    timeZone,
  }
}
