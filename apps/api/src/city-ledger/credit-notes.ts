// Credit notes (spec: docs/specs/stage-5-allocation-credit-notes.md, "Credit notes"): against a stay
// invoice only, up to its amount less the credit notes approved or waiting on it. Drafted with a
// reason by someone with city_ledger.credit_note (GM, finance) and sent at once for approval (kind
// credit_note) to finance or the owner who didn't draft it. The approval numbers it from the
// company's own credit note sequence ({prefix}-CN-000001, lock 2f, gapless), freezes its snapshot
// and hash, allocates it to its invoice up to what is open (the rest stays Unallocated) and lists it
// for the ledger's day journal on the invoice hotel's business date. A credit note reverses the
// invoice's lines in proportion: net per charge code and each tax, the remainder on the largest.
import { createHash } from 'node:crypto'
import {
  amountInWords,
  type ChargeCode,
  type CreditNoteApprovers,
  type CreditNoteData,
  type CreditNoteLine,
  type CreditNotePreview,
  type CreditNoteRow,
  type CreditNoteStatus,
  chargeOf,
  type DraftCreditNoteInput,
  dec,
  draftCreditNoteSchema,
  formatAccountNumber,
  formatCreditNoteNumber,
  formatRateDate,
  type InvoiceData,
  invoiceDataSchema,
  newId,
  proportionalLines,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { approvals } from '../db/schema/approvals.ts'
import {
  cityLedgerAllocations,
  cityLedgerInvoices,
  creditNotes,
  invoiceCounters,
} from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folioPostings, postingTaxLines } from '../db/schema/folios.ts'
import { properties } from '../db/schema/tenancy.ts'
import { hashOf, type Reader, type Tx } from '../folios/context.ts'
import { idempotencyConflict, noPermission } from '../folios/errors.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { companyLedger } from './allocate.ts'
import type { LedgerCreditNoteRow } from './balances.ts'
import {
  accountNotFound,
  CREDIT_NOTE_ONLY,
  creditNoteApproverRequired,
  creditNoteChanged,
  creditNoteNotAllowed,
  creditNoteNotFound,
  creditNoteNotPending,
  creditNoteOverLimit,
  naira,
} from './errors.ts'
import { canonicalJson, type InvoiceRow, lockCounter } from './invoices.ts'

export function requireCreditNote(access: Access): void {
  requireFeature(access, 'front_desk')
  // Never in a PIN session (tenancy/access.ts).
  if (!can(access, 'city_ledger.credit_note')) throw noPermission(CREDIT_NOTE_ONLY)
}

const inAccess = (access: Access, propertyId: string | null) =>
  propertyId !== null && (access.allProperties || access.propertyIds.includes(propertyId))

// --- Lines ------------------------------------------------------------------------------------------

// The invoice's charges as stored when it was issued (postings on its folio up to then): net per
// charge code and department, and each tax by id, with the charges' gross total they add up to.
export async function invoiceLines(
  db: Reader,
  invoice: Pick<InvoiceRow, 'id' | 'folioId'>,
): Promise<{ lines: CreditNoteLine[]; total: string }> {
  if (!invoice.folioId) return { lines: [], total: '0.00' }
  // Compared in the database: its timestamps carry microseconds a JS Date drops.
  const upTo = and(
    eq(folioPostings.folioId, invoice.folioId),
    sql`${folioPostings.chargeCode} is not null`,
    sql`${folioPostings.createdAt} <= (select created_at from city_ledger_invoices where id = ${invoice.id}::uuid)`,
  )
  const charges = await db
    .select({
      code: folioPostings.chargeCode,
      department: folioPostings.department,
      net: sql<string>`sum(${folioPostings.net} + ${folioPostings.rounding})::text`,
      gross: sql<string>`sum(${folioPostings.gross})::text`,
    })
    .from(folioPostings)
    .where(upTo)
    .groupBy(folioPostings.chargeCode, folioPostings.department)
    .orderBy(folioPostings.chargeCode)
  const taxes = await db
    .select({
      taxId: postingTaxLines.taxId,
      name: sql<string>`min(${postingTaxLines.name})`,
      ratePercent: sql<string>`min(${postingTaxLines.ratePercent})::text`,
      amount: sql<string>`sum(${postingTaxLines.amount})::text`,
    })
    .from(postingTaxLines)
    .innerJoin(folioPostings, eq(folioPostings.id, postingTaxLines.postingId))
    .where(upTo)
    .groupBy(postingTaxLines.taxId)
    .orderBy(sql`min(${postingTaxLines.position})`)
  // The divisor is the charges' gross, not the invoice amount. They differ when the guest paid part
  // before the rest went to the city ledger (the invoice is the folio balance at settlement): then a
  // credit note for the whole invoice reverses invoice ÷ gross of each line, the part the guest paid
  // stays as revenue, and the lines still add up to the credit note exactly, so its journal
  // balances. Dividing by the invoice amount would reverse more revenue than the note credits.
  const total = charges.reduce((sum, c) => sum.plus(c.gross), dec('0'))
  const lines: CreditNoteLine[] = [
    ...charges
      .filter((c) => !dec(c.net).isZero())
      .map((c) => ({
        kind: 'charge' as const,
        code: c.code ?? '',
        label: chargeOf(c.code as ChargeCode)?.label ?? String(c.code),
        department: c.department,
        amount: toAmount(c.net),
      })),
    ...taxes
      .filter((t) => !dec(t.amount).isZero())
      .map((t) => ({
        kind: 'tax' as const,
        taxId: t.taxId,
        name: t.name,
        ratePercent: dec(t.ratePercent).toString(),
        amount: toAmount(t.amount),
      })),
  ]
  return { lines, total: toAmount(total) }
}

const lineWords = (line: CreditNoteLine) =>
  line.kind === 'charge' ? line.label : `${line.name} ${line.ratePercent}%`

// "Room ₦65,000.00 · VAT 7.5% ₦5,250.00 · …"
const linesInWords = (lines: readonly CreditNoteLine[]) =>
  lines.map((l) => `${lineWords(l)} ${naira(l.amount)}`).join(' · ')

// --- Reading ----------------------------------------------------------------------------------------

async function invoiceRow(db: Reader, access: Access, invoiceId: string) {
  const [invoice] = await db
    .select()
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.id, invoiceId),
        eq(cityLedgerInvoices.organizationId, access.organizationId),
      ),
    )
  // An invoice at a hotel outside access is "not found", as its PDF.
  if (!invoice || (invoice.kind === 'stay' && !inAccess(access, invoice.propertyId))) {
    throw creditNoteNotFound()
  }
  if (invoice.kind === 'opening') throw creditNoteNotAllowed('opening')
  if (invoice.status === 'void') throw creditNoteNotAllowed('void')
  return invoice
}

// Pending credit notes whose request is still open (an expired request no longer holds the limit).
async function liveApprovals(db: Reader, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, { status: string; expiresAt: Date }>()
  const rows = await db
    .select({ id: approvals.id, status: approvals.status, expiresAt: approvals.expiresAt })
    .from(approvals)
    .where(inArray(approvals.id, [...ids]))
  return new Map(rows.map((r) => [r.id, r]))
}

// What a credit note shows as: pending, or expired when its request ran out unanswered.
export function shownStatus(
  note: Pick<LedgerCreditNoteRow, 'status' | 'approvalId'>,
  approval: { status: string; expiresAt: Date } | undefined,
  now: Date,
): CreditNoteStatus {
  if (note.status !== 'pending') return note.status
  if (!approval) return 'pending'
  return approval.status === 'expired' ||
    (approval.status === 'pending' && approval.expiresAt <= now)
    ? 'expired'
    : 'pending'
}

export async function statusesOf(
  db: Reader,
  notes: readonly Pick<LedgerCreditNoteRow, 'id' | 'status' | 'approvalId'>[],
  now = new Date(),
): Promise<Map<string, CreditNoteStatus>> {
  const found = await liveApprovals(
    db,
    notes.map((n) => n.approvalId).filter((id): id is string => Boolean(id)),
  )
  return new Map(
    notes.map((n) => [
      n.id,
      shownStatus(n, n.approvalId ? found.get(n.approvalId) : undefined, now),
    ]),
  )
}

// Invoice amount − credit notes approved or waiting (not expired) on it.
export async function creditableOn(
  db: Reader,
  invoice: Pick<InvoiceRow, 'id' | 'amount'>,
  notes: readonly Pick<
    LedgerCreditNoteRow,
    'id' | 'invoiceId' | 'status' | 'approvalId' | 'amount'
  >[],
  statuses?: Map<string, CreditNoteStatus>,
): Promise<string> {
  const mine = notes.filter((n) => n.invoiceId === invoice.id)
  const shown = statuses ?? (await statusesOf(db, mine))
  const held = mine
    .filter((n) => {
      const status = shown.get(n.id)
      return status === 'approved' || status === 'pending'
    })
    .reduce((sum, n) => sum.plus(n.amount), dec('0'))
  const left = dec(invoice.amount).minus(held)
  return toAmount(left.greaterThan(0) ? left : '0')
}

export function creditNoteRow(
  access: Access,
  note: LedgerCreditNoteRow,
  status: CreditNoteStatus,
  approverName: string | null,
  money: { unallocated: string; canAllocate: boolean } = {
    unallocated: '0.00',
    canAllocate: false,
  },
): CreditNoteRow {
  return {
    id: note.id,
    number: note.numberText,
    status,
    amount: toAmount(note.amount),
    reason: note.reason,
    draftedByName: note.draftedByName,
    approverName: note.approvedByName ?? approverName,
    at: (note.approvedAt ?? note.createdAt).toISOString(),
    canWithdraw:
      (status === 'pending' || status === 'expired') &&
      note.draftedByMemberId === access.memberId &&
      can(access, 'city_ledger.credit_note'),
    canPrint: status === 'approved',
    unallocated: status === 'approved' ? money.unallocated : '0.00',
    canAllocate: status === 'approved' && money.canAllocate,
  }
}

// The approver each pending note was sent to, for the invoice's rows.
export async function approverNames(db: Reader, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const rows = await db
    .select({ id: approvals.id, name: approvals.approverName })
    .from(approvals)
    .where(inArray(approvals.id, [...ids]))
  return new Map(rows.map((r) => [r.id, r.name ?? '']))
}

// --- Preview ----------------------------------------------------------------------------------------

export async function previewCreditNote(
  db: Reader,
  access: Access,
  input: { invoiceId: string; amount?: string | undefined },
): Promise<CreditNotePreview> {
  requireCreditNote(access)
  const invoice = await invoiceRow(db, access, input.invoiceId)
  const ledger = await companyLedger(db, access.organizationId, invoice.accountId, invoice.entityId)
  const limit = await creditableOn(db, invoice, ledger.creditNotes)
  const amount = input.amount ?? limit
  const { lines, total } = await invoiceLines(db, invoice)
  const [about] = await db
    .select({ accountName: corporateAccounts.name, hotelName: properties.name })
    .from(corporateAccounts)
    .innerJoin(properties, eq(properties.id, invoice.propertyId as string))
    .where(eq(corporateAccounts.id, invoice.accountId))
  return {
    invoiceId: invoice.id,
    invoiceNumber: invoice.numberText,
    invoiceAmount: toAmount(invoice.amount),
    accountName: about?.accountName ?? '',
    hotelName: about?.hotelName ?? '',
    limit,
    amount: toAmount(amount),
    lines: proportionalLines(lines, amount, total).map((l) => ({
      description: lineWords(l),
      amount: l.amount,
      tax: l.kind === 'tax',
    })),
  }
}

// --- Draft and send ---------------------------------------------------------------------------------

// The approver picker before drafting: finance or the owner at the invoice's hotel, never the drafter.
export type ApproverLister = (propertyId: string, value: string) => Promise<CreditNoteApprovers>

export async function creditNoteApprovers(
  db: Reader,
  access: Access,
  input: { invoiceId: string },
  list: ApproverLister,
): Promise<CreditNoteApprovers> {
  requireCreditNote(access)
  const invoice = await invoiceRow(db, access, input.invoiceId)
  return list(invoice.propertyId as string, toAmount(invoice.amount))
}

export type RequestCreditNoteApproval = (
  tx: Tx,
  creditNoteId: string,
  approverMemberId: string,
  idempotencyKey: string,
) => Promise<unknown>

async function lockAccountRow(tx: Tx, organizationId: string, accountId: string) {
  const [row] = await tx
    .select({
      id: corporateAccounts.id,
      name: corporateAccounts.name,
      number: corporateAccounts.number,
    })
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, organizationId),
      ),
    )
    // Lock 2e, as receiving and settling take it.
    .for('no key update')
  if (!row) throw accountNotFound()
  return row
}

async function noteView(db: Reader, access: Access, id: string): Promise<CreditNoteRow> {
  const [note] = await db
    .select()
    .from(creditNotes)
    .where(and(eq(creditNotes.id, id), eq(creditNotes.organizationId, access.organizationId)))
  if (!note) throw creditNoteNotFound()
  const statuses = await statusesOf(db, [note])
  const names = await approverNames(db, note.approvalId ? [note.approvalId] : [])
  return creditNoteRow(
    access,
    note as LedgerCreditNoteRow,
    statuses.get(note.id) ?? 'pending',
    note.approvalId ? (names.get(note.approvalId) ?? null) : null,
  )
}

const draftHash = (v: {
  invoiceId: string
  amount: string
  reason: string
  approverMemberId?: string | null | undefined
}) =>
  hashOf({
    invoiceId: v.invoiceId,
    amount: v.amount,
    reason: v.reason.trim(),
    approverMemberId: v.approverMemberId,
  })

export async function draftCreditNote(
  db: Pick<Database, 'select' | 'transaction' | 'execute'>,
  access: Access,
  raw: DraftCreditNoteInput,
  requestApproval: RequestCreditNoteApproval,
): Promise<CreditNoteRow> {
  requireCreditNote(access)
  const input = draftCreditNoteSchema.parse(raw)
  // A replay with the same key must be the same request: the note has no stored request hash, so
  // the hash of what it was drafted from (invoice, amount, reason, approver) is compared instead.
  const replayed = async () => {
    const [done] = await db
      .select({
        id: creditNotes.id,
        invoiceId: creditNotes.invoiceId,
        amount: creditNotes.amount,
        reason: creditNotes.reason,
        approverMemberId: approvals.approverMemberId,
      })
      .from(creditNotes)
      .leftJoin(approvals, eq(approvals.id, creditNotes.approvalId))
      .where(
        and(
          eq(creditNotes.organizationId, access.organizationId),
          eq(creditNotes.idempotencyKey, input.idempotencyKey),
        ),
      )
    if (!done) return null
    const asked = draftHash({ ...input, amount: toAmount(input.amount) })
    const saved = draftHash({
      invoiceId: done.invoiceId,
      amount: toAmount(done.amount),
      reason: done.reason,
      approverMemberId: done.approverMemberId ?? input.approverMemberId,
    })
    if (asked !== saved) throw idempotencyConflict()
    return noteView(db, access, done.id)
  }
  const again = await replayed()
  if (again) return again
  // Decision 0041: the owner's credit note is approved at once; anyone else picks an approver.
  const owner = ownerSelfApproves(access)
  if (!owner && !input.approverMemberId) throw creditNoteApproverRequired()
  const invoice = await invoiceRow(db, access, input.invoiceId)
  const { lines, total } = await invoiceLines(db, invoice)
  const id = newId()
  await db.transaction(async (tx) => {
    // The owner's note is approved here: the hotel FOR SHARE first (lock step 2), as the yes takes.
    const held = owner ? await holdBookingHotel(tx, access, invoice.propertyId as string) : null
    await lockAccountRow(tx, access.organizationId, invoice.accountId)
    // Under the account's lock: the invoice is still issued and the amount within what is left.
    const [now] = await tx
      .select({ status: cityLedgerInvoices.status })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.id, invoice.id))
    if (now?.status !== 'issued') throw creditNoteNotAllowed('void')
    const ledger = await companyLedger(
      tx,
      access.organizationId,
      invoice.accountId,
      invoice.entityId,
    )
    const limit = await creditableOn(tx, invoice, ledger.creditNotes)
    if (dec(input.amount).greaterThan(limit)) throw creditNoteOverLimit(limit, invoice.numberText)
    await tx.insert(creditNotes).values({
      id,
      organizationId: access.organizationId,
      entityId: invoice.entityId,
      propertyId: invoice.propertyId as string,
      accountId: invoice.accountId,
      invoiceId: invoice.id,
      amount: input.amount,
      reason: input.reason,
      lines: proportionalLines(lines, input.amount, total),
      status: 'pending',
      draftedByMemberId: access.memberId,
      draftedByName: access.userName,
      deviceId: access.deviceId,
      idempotencyKey: input.idempotencyKey,
    })
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, invoice.propertyId as string))
    await recordAudit(tx, access, {
      action: 'city_ledger.credit_note_drafted',
      entityType: 'credit_note',
      entityId: id,
      propertyId: invoice.propertyId,
      businessDate: hotel?.businessDate ?? null,
      reason: input.reason,
      after: {
        creditNoteId: id,
        invoiceId: invoice.id,
        invoiceNumber: invoice.numberText,
        accountId: invoice.accountId,
        entityId: invoice.entityId,
        amount: input.amount,
        limit,
      },
    })
    if (held) {
      const hotel = { ...held, live: held.liveSince !== null }
      const approved = await applyCreditNoteApproval(
        tx,
        access,
        { id: null, actionKey: id, bindingHash: null },
        hotel,
        new Date(),
      )
      await recordSelfApproval(tx, access, {
        kind: 'credit_note',
        kindLabel: 'Credit note',
        entityType: 'credit_note',
        entityId: id,
        reference: approved.number,
        amount: toAmount(input.amount),
        hotel: {
          id: hotel.id,
          name: hotel.name,
          businessDate: hotel.businessDate,
          live: hotel.live,
        },
        reason: input.reason,
      })
      return
    }
    // Sent in the same transaction: a refused request leaves no credit note behind.
    await requestApproval(tx, id, input.approverMemberId ?? '', input.idempotencyKey)
  })
  return noteView(db, access, id)
}

// The drafter withdraws a credit note still waiting (or whose request expired). Its request, if
// still open, is cancelled with it.
export async function withdrawCreditNote(
  db: Pick<Database, 'select' | 'transaction'>,
  access: Access,
  input: { creditNoteId: string },
): Promise<{ ok: boolean }> {
  requireCreditNote(access)
  const now = new Date()
  await db.transaction(async (tx) => {
    const [note] = await tx
      .select()
      .from(creditNotes)
      .where(
        and(
          eq(creditNotes.id, input.creditNoteId),
          eq(creditNotes.organizationId, access.organizationId),
        ),
      )
      .for('update')
    if (!note || !inAccess(access, note.propertyId)) throw creditNoteNotFound()
    if (note.draftedByMemberId !== access.memberId) throw creditNoteNotFound()
    if (note.status !== 'pending') throw creditNoteNotPending(note.status)
    await tx
      .update(creditNotes)
      .set({
        status: 'withdrawn',
        closedAt: now,
        closedByName: access.userName,
        closeReason: 'Withdrawn',
        updatedAt: now,
      })
      .where(eq(creditNotes.id, note.id))
    if (note.approvalId) {
      await tx
        .update(approvals)
        .set({ status: 'cancelled', reason: 'Credit note withdrawn', updatedAt: now })
        .where(and(eq(approvals.id, note.approvalId), eq(approvals.status, 'pending')))
    }
    const [hotel] = await tx
      .select({ businessDate: properties.businessDate })
      .from(properties)
      .where(eq(properties.id, note.propertyId))
    await recordAudit(tx, access, {
      action: 'city_ledger.credit_note_withdrawn',
      entityType: 'credit_note',
      entityId: note.id,
      propertyId: note.propertyId,
      businessDate: hotel?.businessDate ?? null,
      before: { status: 'pending' },
      after: { creditNoteId: note.id, invoiceId: note.invoiceId, amount: note.amount },
    })
  })
  return { ok: true }
}

// --- The approval's side ----------------------------------------------------------------------------

export const creditNoteBinding = (note: {
  id: string
  invoiceId: string
  amount: string
  reason: string
  lines: unknown
}) =>
  createHash('sha256')
    .update(
      canonicalJson([
        'credit_note',
        note.id,
        note.invoiceId,
        toAmount(note.amount),
        note.reason,
        note.lines,
      ]),
    )
    .digest('hex')

export async function loadCreditNote(db: Reader, access: Access, creditNoteId: string) {
  const [note] = await db
    .select()
    .from(creditNotes)
    .where(
      and(eq(creditNotes.id, creditNoteId), eq(creditNotes.organizationId, access.organizationId)),
    )
  if (!note) throw creditNoteNotFound()
  return note
}

export { linesInWords as creditNoteLinesInWords }

export type CreditNoteRowDb = typeof creditNotes.$inferSelect

// Approve, decline and cancel lock the account (2e) and then the credit note, after the hotel (2).
export async function lockCreditNoteForAnswer(
  tx: Tx,
  organizationId: string,
  creditNoteId: string,
) {
  const mine = and(eq(creditNotes.id, creditNoteId), eq(creditNotes.organizationId, organizationId))
  const [peek] = await tx.select({ accountId: creditNotes.accountId }).from(creditNotes).where(mine)
  if (!peek) throw creditNoteNotFound()
  await lockAccountRow(tx, organizationId, peek.accountId)
  const [note] = await tx.select().from(creditNotes).where(mine).for('update')
  if (!note) throw creditNoteNotFound()
  return note
}

export async function markCreditNoteSent(tx: Tx, creditNoteId: string, approvalId: string) {
  await tx
    .update(creditNotes)
    .set({ approvalId, updatedAt: new Date() })
    .where(and(eq(creditNotes.id, creditNoteId), sql`${creditNotes.approvalId} is null`))
}

function stayLabel(data: InvoiceData): string {
  const room = data.stay.roomNumber ? `Room ${data.stay.roomNumber} · ` : ''
  return `${room}${formatRateDate(data.stay.arrival, false)}–${formatRateDate(data.stay.departure)} · ${data.stay.folioLabel}`
}

// The approver's yes: numbered, frozen, allocated to its invoice, an exception on the owner's
// report. In the approver's transaction, after the approval row is stamped.
export async function applyCreditNoteApproval(
  tx: Tx,
  access: Access,
  // `id: null`: the owner's own note, self-approved with no request (decision 0041).
  row: { id: string | null; actionKey: string; bindingHash: string | null },
  hotel: { id: string; businessDate: string; timeZone: string; live: boolean },
  now: Date,
): Promise<{ number: string }> {
  const [note] = await tx
    .select()
    .from(creditNotes)
    .where(
      and(eq(creditNotes.id, row.actionKey), eq(creditNotes.organizationId, access.organizationId)),
    )
    .for('update')
  if (note?.status !== 'pending' || note.approvalId !== row.id) throw creditNoteChanged()
  if (row.id !== null && creditNoteBinding(note) !== row.bindingHash) throw creditNoteChanged()
  const [invoice] = await tx
    .select()
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.id, note.invoiceId),
        eq(cityLedgerInvoices.organizationId, access.organizationId),
      ),
    )
  if (invoice?.status !== 'issued') throw creditNoteNotAllowed('void')
  const ledger = await companyLedger(tx, access.organizationId, note.accountId, note.entityId)
  // Only approved notes count now: this one must still fit what is left of the invoice.
  const approved = ledger.creditNotes
    .filter((n) => n.invoiceId === invoice.id && n.status === 'approved')
    .reduce((sum, n) => sum.plus(n.amount), dec('0'))
  const left = dec(invoice.amount).minus(approved)
  if (dec(note.amount).greaterThan(left)) {
    throw creditNoteOverLimit(toAmount(left.greaterThan(0) ? left : '0'), invoice.numberText)
  }
  const counter = await lockCounter(tx, access.organizationId, note.entityId)
  const number = counter.creditNoteNextNumber
  const numberText = formatCreditNoteNumber(counter.prefix, number)
  await tx
    .update(invoiceCounters)
    .set({ creditNoteNextNumber: number + 1, updatedAt: now })
    .where(eq(invoiceCounters.entityId, counter.entityId))
  const invoiceData = invoiceDataSchema.parse(invoice.snapshot)
  const lines = note.lines as CreditNoteLine[]
  const snapshot: CreditNoteData = {
    number: numberText,
    issueDate: hotel.businessDate,
    invoice: {
      number: invoice.numberText,
      issueDate: invoice.issueDate,
      amount: toAmount(invoice.amount),
    },
    issuer: invoiceData.issuer,
    billTo: invoiceData.billTo,
    guestName: invoiceData.stay.guestName,
    stayLabel: stayLabel(invoiceData),
    reason: note.reason,
    lines: lines.map((l) => ({ description: lineWords(l), amount: l.amount })),
    total: toAmount(note.amount),
    amountInWords: amountInWords(note.amount),
    draftedBy: note.draftedByName,
    approvedBy: access.userName,
    approvedAt: now.toISOString(),
    timeZone: hotel.timeZone,
  }
  const contentHash = createHash('sha256').update(canonicalJson(snapshot)).digest('hex')
  await tx
    .update(creditNotes)
    .set({
      status: 'approved',
      number,
      numberText,
      snapshot,
      contentHash,
      approvedAt: now,
      approvedByMemberId: access.memberId,
      approvedByName: access.userName,
      businessDate: hotel.businessDate,
      updatedAt: now,
    })
    .where(eq(creditNotes.id, note.id))
  // On its invoice up to what is open there; the rest stays Unallocated on the account.
  const open = dec(ledger.allocation.open.get(invoice.id) ?? '0')
  const onInvoice = open.lessThan(note.amount) ? open : dec(note.amount)
  if (onInvoice.greaterThan(0)) {
    await tx.insert(cityLedgerAllocations).values({
      organizationId: access.organizationId,
      entityId: note.entityId,
      accountId: note.accountId,
      creditNoteId: note.id,
      invoiceId: invoice.id,
      amount: toAmount(onInvoice),
      propertyId: note.propertyId,
      businessDate: hotel.businessDate,
      byMemberId: access.memberId,
      byName: access.userName,
    })
  }
  const [account] = await tx
    .select({ name: corporateAccounts.name, number: corporateAccounts.number })
    .from(corporateAccounts)
    .where(eq(corporateAccounts.id, note.accountId))
  if (row.id !== null) {
    await tx
      .update(approvals)
      .set({
        usedAt: now,
        usedEntityType: 'credit_note',
        usedEntityId: note.id,
        usedReference: numberText,
        updatedAt: now,
      })
      .where(eq(approvals.id, row.id))
  }
  await recordAudit(tx, access, {
    action: 'city_ledger.credit_note_approved',
    entityType: 'credit_note',
    entityId: note.id,
    propertyId: note.propertyId,
    businessDate: hotel.businessDate,
    reason: note.reason,
    approverMemberId: row.id !== null ? access.memberId : null,
    before: { status: 'pending' },
    after: {
      exception: 'credit_note',
      liveProperty: hotel.live,
      creditNoteId: note.id,
      number: numberText,
      invoiceId: invoice.id,
      invoiceNumber: invoice.numberText,
      accountId: note.accountId,
      accountName: account?.name ?? '',
      accountNumber: account ? formatAccountNumber(account.number) : null,
      entityId: note.entityId,
      amount: toAmount(note.amount),
      allocated: toAmount(onInvoice),
      unallocated: toAmount(dec(note.amount).minus(onInvoice)),
      draftedByName: note.draftedByName,
      approverName: access.userName,
      approvalId: row.id,
      contentHash,
      ...(row.id === null ? selfApprovedMark : {}),
    },
  })
  return { number: numberText }
}

// A no from the approver, or the drafter cancelling the request from the inbox: the credit note
// closes (rejected or withdrawn) with the words given.
export async function closeCreditNote(
  tx: Tx,
  access: Access,
  creditNoteId: string,
  how: { status: 'rejected' | 'withdrawn'; reason: string },
  now: Date,
) {
  const [note] = await tx
    .select()
    .from(creditNotes)
    .where(eq(creditNotes.id, creditNoteId))
    .for('update')
  if (note?.status !== 'pending') return
  await tx
    .update(creditNotes)
    .set({
      status: how.status,
      closedAt: now,
      closedByName: access.userName,
      closeReason: how.reason.slice(0, 200),
      updatedAt: now,
    })
    .where(eq(creditNotes.id, note.id))
  const [hotel] = await tx
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, note.propertyId))
  await recordAudit(tx, access, {
    action:
      how.status === 'rejected'
        ? 'city_ledger.credit_note_rejected'
        : 'city_ledger.credit_note_withdrawn',
    entityType: 'credit_note',
    entityId: note.id,
    propertyId: note.propertyId,
    businessDate: hotel?.businessDate ?? null,
    reason: how.reason,
    before: { status: 'pending' },
    after: {
      creditNoteId: note.id,
      invoiceId: note.invoiceId,
      amount: note.amount,
      draftedByName: note.draftedByName,
    },
  })
}
