// Invoices (spec: "Invoices", decision 0035). Issued only by settling a company folio to the city
// ledger: numbered per company from its counter (lock 2f, taken in the settlement's transaction, so
// numbers have no gaps and are never reused; a failed settlement rolls the number back with it), and
// frozen: the InvoiceData snapshot is built from what is stored (postings, their tax lines, the stay,
// the account, the hotel and its company as on the issue date) and hashed, and the migration's
// trigger lets the row take only its void and e-invoice columns, once. Printing renders from the
// snapshot, so a reprint is the same document.
import { createHash } from 'node:crypto'
import {
  addDays,
  amountInWords,
  type ChargeCode,
  chargeOf,
  dec,
  type FolioLetter,
  folioLabel,
  formatAccountNumber,
  formatInvoiceNumber,
  formatRateDate,
  type InvoiceData,
  newId,
  nightsBetween,
  suggestInvoicePrefix,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { SYSTEM_CANCELLED } from '../approvals/errors.ts'
import { recordAudit } from '../audit/record.ts'
import { cityLedgerInvoices, invoiceCounters } from '../db/schema/city-ledger.ts'
import type { corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { folioPostings, folios, postingTaxLines } from '../db/schema/folios.ts'
import { guests, reservations, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { vatRegisteredOn } from '../finance/taxes.ts'
import type { FolioRow, Reader, Tx } from '../folios/context.ts'
import type { BookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { releaseInvoiceRows } from './allocate.ts'
import { numberingMissing } from './errors.ts'

export type AccountRow = typeof corporateAccounts.$inferSelect
export type CounterRow = typeof invoiceCounters.$inferSelect
export type InvoiceRow = typeof cityLedgerInvoices.$inferSelect

// --- The counter (lock 2f) ---------------------------------------------------------------------------

// The company's counter row FOR UPDATE. A company made after migration 0028 without numbering set yet
// gets the suggested prefix here (in the same transaction, so a failure leaves nothing behind).
export async function lockCounter(
  tx: Tx,
  organizationId: string,
  entityId: string,
): Promise<CounterRow> {
  const select = () =>
    tx
      .select()
      .from(invoiceCounters)
      .where(
        and(
          eq(invoiceCounters.entityId, entityId),
          eq(invoiceCounters.organizationId, organizationId),
        ),
      )
      .for('update')
  const [row] = await select()
  if (row) return row
  const [entity] = await tx
    .select({ name: entities.name })
    .from(entities)
    .where(and(eq(entities.id, entityId), eq(entities.organizationId, organizationId)))
  if (!entity) throw numberingMissing('This company')
  await tx
    .insert(invoiceCounters)
    .values({ entityId, organizationId, prefix: suggestInvoicePrefix(entity.name) })
    .onConflictDoNothing()
  const [made] = await select()
  if (!made) throw numberingMissing(entity.name)
  return made
}

// Takes the next number under the counter's lock: the first issue starts at the first number.
export async function takeNumber(tx: Tx, counter: CounterRow, now: Date) {
  const number = counter.firstIssuedAt
    ? counter.nextNumber
    : Math.max(counter.nextNumber, counter.firstNumber)
  await tx
    .update(invoiceCounters)
    .set({
      nextNumber: number + 1,
      firstIssuedAt: counter.firstIssuedAt ?? now,
      updatedAt: now,
    })
    .where(eq(invoiceCounters.entityId, counter.entityId))
  return { number, text: formatInvoiceNumber(counter.prefix, number) }
}

// --- The snapshot ------------------------------------------------------------------------------------

// Canonical JSON (keys sorted at every level), so the same content always hashes the same.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const contentHashOf = (data: InvoiceData) =>
  createHash('sha256').update(canonicalJson(data)).digest('hex')

const dayOf = (date: string) => formatRateDate(date, false)

type PostingRow = typeof folioPostings.$inferSelect

const REVERSAL_WORDS: Record<string, string> = {
  void: 'Void',
  undo: 'Void',
  correction: 'Correction',
}

function lineDescription(
  row: PostingRow,
  letters: Map<string, FolioLetter>,
  origins: Map<string, string>,
): string {
  const label = chargeOf(row.chargeCode as ChargeCode).label
  const night = row.serviceDate && row.source === 'room_night' ? ` · ${dayOf(row.serviceDate)}` : ''
  const parts = [`${label}${night}`, row.description, row.reference]
  if (row.movedFromId) {
    const from = letters.get(origins.get(row.movedFromId) ?? '')
    if (from) parts.push(`Moved from Folio ${from}`)
  }
  if (row.reversalKind === 'move') parts.push('Moved to the other folio')
  else if (row.reversalKind) parts.push(REVERSAL_WORDS[row.reversalKind] ?? 'Void')
  return parts.filter(Boolean).join(' · ')
}

const TAX_ORDER: Record<string, number> = { service_charge: 0, vat: 1, state_tax: 2 }

export type InvoiceArgs = {
  number: string
  hotel: BookingHotel
  folio: FolioRow
  account: AccountRow
  // The settlement: the folio's whole balance.
  amount: string
  lpoNumber: string | null
  now: Date
}

async function groupAbout(db: Reader, reservationId: string) {
  const [row] = await db
    .select({
      name: reservations.groupName,
      arrival: reservations.arrival,
      departure: reservations.departure,
      rooms: sql<number>`(select count(*)::int from stays s where s.reservation_id = ${reservations.id} and s.status not in ('cancelled', 'no_show'))`,
    })
    .from(reservations)
    .where(eq(reservations.id, reservationId))
  return row ? { ...row, name: row.name ?? '' } : null
}

// Built before the settlement's payment posting is written: `payments` are those already on the
// folio, and `totalDue` is what goes to the city ledger.
export async function buildInvoiceData(
  db: Reader,
  who: Pick<Access, 'organizationId' | 'userName'>,
  args: InvoiceArgs,
): Promise<InvoiceData> {
  const { hotel, folio, account } = args
  const [about] = await db
    .select({
      arrival: stays.arrival,
      departure: stays.departure,
      terms: stays.terms,
      title: guests.title,
      firstName: guests.firstName,
      lastName: guests.lastName,
      roomNumber: rooms.number,
      roomTypeName: roomTypes.name,
      bookingNumber: reservations.number,
      addressLine1: properties.addressLine1,
      area: properties.area,
      lga: properties.lga,
      state: properties.state,
      entityName: entities.name,
      rcNumber: entities.rcNumber,
      tin: entities.tin,
    })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(properties, eq(properties.id, stays.propertyId))
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(and(eq(stays.id, folio.stayId), eq(stays.organizationId, who.organizationId)))
  if (!about) throw new Error('stay vanished under its lock')
  // A group's master folio (brick 14) bills the group, not its first room's guest.
  const group = folio.letter === 'M' ? await groupAbout(db, folio.reservationId) : null
  const postings = await db
    .select()
    .from(folioPostings)
    .where(eq(folioPostings.folioId, folio.id))
    .orderBy(asc(folioPostings.businessDate), asc(folioPostings.createdAt), asc(folioPostings.id))
  const charges = postings.filter((p) => p.chargeCode !== null)
  const moneyRows = postings.filter((p) => p.chargeCode === null)
  const originIds = charges.map((p) => p.movedFromId).filter((id): id is string => Boolean(id))
  const origins = originIds.length
    ? await db
        .select({ id: folioPostings.id, folioId: folioPostings.folioId })
        .from(folioPostings)
        .where(inArray(folioPostings.id, originIds))
    : []
  const stayFolios = await db
    .select({ id: folios.id, letter: folios.letter })
    .from(folios)
    .where(eq(folios.stayId, folio.stayId))
  const letters = new Map(stayFolios.map((f) => [f.id, f.letter]))
  const originOf = new Map(origins.map((o) => [o.id, o.folioId]))
  const taxRows = charges.length
    ? await db
        .select()
        .from(postingTaxLines)
        .where(
          inArray(
            postingTaxLines.postingId,
            charges.map((p) => p.id),
          ),
        )
    : []
  const taxes = new Map<string, { name: string; kind: string; rate: string; amount: Decimal }>()
  for (const line of taxRows) {
    const rate = dec(line.ratePercent).toString()
    const key = `${line.kind}:${line.name}:${rate}`
    const entry = taxes.get(key) ?? { name: line.name, kind: line.kind, rate, amount: dec('0') }
    entry.amount = entry.amount.plus(line.amount)
    taxes.set(key, entry)
  }
  const total = charges.reduce((sum, p) => sum.plus(p.gross), dec('0'))
  const paid = moneyRows.reduce((sum, p) => sum.minus(p.gross), dec('0'))
  const settings = await methodSettings(db, hotel.id)
  const transferId = settings.bank_transfer.guestTransferAccountId
  const [payTo] = transferId
    ? await db
        .select({
          bank: bankAccounts.bankName,
          accountNumber: bankAccounts.accountNumber,
          accountName: bankAccounts.accountName,
        })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, transferId))
    : []
  const vat = await vatRegisteredOn(db, hotel, hotel.businessDate)
  const issueDate = hotel.businessDate
  const terms = about.terms as { pricesIncludeTaxes?: boolean }
  return {
    number: args.number,
    issueDate,
    dueDate: addDays(issueDate, account.paymentTermsDays),
    termsDays: account.paymentTermsDays,
    lpoNumber: args.lpoNumber,
    issuer: {
      hotelName: hotel.name,
      hotelAddress:
        [about.addressLine1, about.area, about.lga, about.state].filter(Boolean).join(', ') || null,
      entityName: about.entityName,
      rcNumber: about.rcNumber,
      tin: about.tin,
      vatRegistered: vat.registered,
    },
    billTo: {
      name: account.name,
      accountNumber: formatAccountNumber(account.number),
      billingAddress: account.billingAddress,
      tin: account.tin,
      rcNumber: account.rcNumber,
      contactName: account.contactName,
    },
    stay: {
      guestName:
        group?.name ?? [about.title, about.firstName, about.lastName].filter(Boolean).join(' '),
      roomNumber: group ? null : about.roomNumber,
      roomTypeName: group ? `${group.rooms} rooms` : about.roomTypeName,
      arrival: group?.arrival ?? about.arrival,
      departure: group?.departure ?? about.departure,
      nights: nightsBetween(group?.arrival ?? about.arrival, group?.departure ?? about.departure),
      bookingNumber: about.bookingNumber,
      folioNumber: folio.number,
      folioLabel: folioLabel(folio.letter, account.name),
    },
    lines: charges.map((p) => ({
      date: p.businessDate,
      description: lineDescription(p, letters, originOf),
      qty: p.qty,
      amount: toAmount(p.gross),
    })),
    payments: moneyRows.map((p) => ({
      date: p.businessDate,
      description: p.description ?? 'Payment',
      amount: toAmount(dec(p.gross).negated()),
    })),
    total: toAmount(total),
    taxes: [...taxes.values()]
      .filter((t) => !t.amount.isZero())
      .sort(
        (a, b) =>
          (TAX_ORDER[a.kind] ?? 9) - (TAX_ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name),
      )
      .map((t) => ({ name: t.name, ratePercent: t.rate, amount: toAmount(t.amount) })),
    pricesIncludeTaxes: terms.pricesIncludeTaxes !== false,
    paid: toAmount(paid),
    totalDue: toAmount(args.amount),
    amountInWords: amountInWords(args.amount),
    payTo: payTo ?? null,
    issuedBy: who.userName,
    issuedAt: args.now.toISOString(),
    timeZone: hotel.timeZone,
  }
}

type Decimal = ReturnType<typeof dec>

// --- Issue and void ----------------------------------------------------------------------------------

export type Issued = { id: string; number: string; amount: string; contentHash: string }

// Writes the invoice in the settlement's transaction, after its payment (the invoice row points at
// it). `id` is the one the payment already carries.
export async function issueInvoice(
  tx: Tx,
  access: Access,
  args: InvoiceArgs & {
    id: string
    numberValue: number
    paymentId: string
    entityId: string
  },
  // Built beforehand when the caller writes postings in between (the settlement's own payment).
  built?: InvoiceData,
): Promise<Issued> {
  const data = built ?? (await buildInvoiceData(tx, access, args))
  const contentHash = contentHashOf(data)
  await tx.insert(cityLedgerInvoices).values({
    id: args.id,
    organizationId: access.organizationId,
    entityId: args.entityId,
    propertyId: args.hotel.id,
    accountId: args.account.id,
    kind: 'stay',
    number: args.numberValue,
    numberText: args.number,
    issueDate: data.issueDate,
    dueDate: data.dueDate,
    termsDays: data.termsDays,
    amount: toAmount(args.amount),
    folioId: args.folio.id,
    paymentId: args.paymentId,
    stayId: args.folio.stayId,
    reservationId: args.folio.reservationId,
    lpoNumber: args.lpoNumber,
    snapshot: data,
    contentHash,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: args.hotel.businessDate,
  })
  await recordAudit(tx, access, {
    action: 'invoice.issued',
    entityType: 'city_ledger_invoice',
    entityId: args.id,
    propertyId: args.hotel.id,
    businessDate: args.hotel.businessDate,
    after: {
      invoiceId: args.id,
      number: args.number,
      entityId: args.entityId,
      entityName: data.issuer.entityName,
      accountId: args.account.id,
      accountName: args.account.name,
      folioId: args.folio.id,
      stayId: args.folio.stayId,
      amount: toAmount(args.amount),
      issueDate: data.issueDate,
      dueDate: data.dueDate,
      lpoNumber: args.lpoNumber,
      contentHash,
    },
  })
  return { id: args.id, number: args.number, amount: toAmount(args.amount), contentHash }
}

export const newInvoiceId = () => newId()

// The folio's active invoice, if it has one (for reverse check-out and the folio's views).
export async function activeInvoiceOf(db: Reader, folioIds: readonly string[]) {
  if (folioIds.length === 0) return []
  return db
    .select()
    .from(cityLedgerInvoices)
    .where(
      and(
        inArray(cityLedgerInvoices.folioId, [...folioIds]),
        eq(cityLedgerInvoices.status, 'issued'),
      ),
    )
}

// How a void came about, in the words a cancelled credit note request gives its approver.
export type VoidedBy = 'reverse check-out' | 'an import undo'

// Void (reverse check-out the same business date): the number is kept, the content unchanged; the
// trigger lets the void columns be set once. `heldHotels`: the hotels the caller holds FOR SHARE at
// lock step 2, which must include the hotels of the invoice's WHT (whtHotelsOf).
export async function voidInvoice(
  tx: Tx,
  access: Access,
  invoice: InvoiceRow,
  hotel: Pick<BookingHotel, 'id' | 'businessDate'>,
  reason: string,
  options: { now?: Date; by: VoidedBy; heldHotels?: ReadonlySet<string> },
): Promise<void> {
  const now = options.now ?? new Date()
  await tx
    .update(cityLedgerInvoices)
    .set({
      status: 'void',
      voidedAt: now,
      voidedByMemberId: access.memberId,
      voidedByName: access.userName,
      voidReason: reason,
      voidBusinessDate: hotel.businessDate,
    })
    .where(and(eq(cityLedgerInvoices.id, invoice.id), sql`${cityLedgerInvoices.status} = 'issued'`))
  // Stage 5 brick 3: the money on it goes back to Unallocated, its WHT is released, and a credit
  // note still waiting on it is withdrawn.
  const released = await releaseInvoiceRows(tx, access, {
    invoiceId: invoice.id,
    businessDate: hotel.businessDate,
    reason: `Invoice voided: ${reason}`.slice(0, 200),
    cancelWords: `${SYSTEM_CANCELLED}${invoice.numberText} was voided by ${options.by}`,
    heldHotels: options.heldHotels ?? new Set([hotel.id]),
    now,
  })
  await recordAudit(tx, access, {
    action: 'invoice.voided',
    entityType: 'city_ledger_invoice',
    entityId: invoice.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    reason,
    before: { status: 'issued' },
    after: {
      invoiceId: invoice.id,
      number: invoice.numberText,
      accountId: invoice.accountId,
      entityId: invoice.entityId,
      amount: invoice.amount,
      folioId: invoice.folioId,
      stayId: invoice.stayId,
      status: 'void',
      released,
    },
  })
}
