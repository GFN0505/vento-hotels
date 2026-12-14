// What corporate accounts owe, per account per company (spec: "City ledger balances", Stage 5 brick
// 3 "Allocation"). Never stored: read from issued invoices, active receipts, approved credit notes
// and WHT deducted, with the allocations stored when money was received (or a credit note approved).
// Balance = invoices − receipts − credit notes − WHT; open per invoice = amount − allocations − WHT;
// Unallocated = receipts and credit notes not on any invoice. The same rows read "as of" a date give
// a statement's figures as they stood then (a void, a reversal or a release after it still counts).
// These loaders don't check access: callers decide what a reader may see (invoice rows only at the
// reader's hotels; balances and the credit meter are group-wide figures).
import { type Ageing, ageingBuckets, dec, formatRateDate, toAmount } from '@vento/shared'
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import {
  cityLedgerAllocations,
  cityLedgerInvoices,
  cityLedgerReceipts,
  cityLedgerWht,
  creditNotes,
} from '../db/schema/city-ledger.ts'
import type { Reader } from '../folios/context.ts'

export type LedgerInvoiceRow = {
  id: string
  entityId: string
  propertyId: string | null
  accountId: string
  kind: 'stay' | 'opening'
  number: number | null
  numberText: string
  legacyNumber: string | null
  issueDate: string
  dueDate: string
  amount: string
  status: 'issued' | 'void'
  voidBusinessDate: string | null
  stayId: string | null
  folioId: string | null
  lpoNumber: string | null
  createdAt: Date
}

export type LedgerReceiptRow = {
  id: string
  entityId: string
  accountId: string
  propertyId: string
  statementLineId: string
  bankAccountId: string
  amount: string
  receivedOn: string
  byName: string
  byMemberId: string
  createdAt: Date
  releaseKind: 'undo' | 'reverse' | null
  reversedAt: Date | null
  reversedByName: string | null
  reverseReason: string | null
  reverseBusinessDate: string | null
}

export type LedgerAllocationRow = {
  id: string
  receiptId: string | null
  creditNoteId: string | null
  invoiceId: string
  amount: string
  businessDate: string
  releasedAt: Date | null
  releaseBusinessDate: string | null
  createdAt: Date
}

export type LedgerWhtRow = {
  id: string
  receiptId: string
  invoiceId: string
  amount: string
  certificateNumber: string | null
  propertyId: string
  businessDate: string
  releasedAt: Date | null
  releaseBusinessDate: string | null
  createdAt: Date
}

export type LedgerCreditNoteRow = {
  id: string
  invoiceId: string
  propertyId: string
  amount: string
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
  numberText: string | null
  businessDate: string | null
  approvalId: string | null
  draftedByMemberId: string
  draftedByName: string
  approvedByName: string | null
  approvedAt: Date | null
  createdAt: Date
}

export type Applied = { invoiceId: string; amount: string }

// The figures of one company ledger, now or as of a date.
export type LedgerState = {
  // What is still open on each counted invoice.
  open: Map<string, string>
  // Each counted receipt's and credit note's money on named invoices.
  byReceipt: Map<string, Applied[]>
  byCreditNote: Map<string, Applied[]>
  // WHT deducted per invoice (rows that count).
  wht: Map<string, LedgerWhtRow[]>
  // Receipts and credit notes not on any invoice (the ageing's "credit" column).
  credit: string
  balance: string
}

export type CompanyLedger = {
  entityId: string
  // Every invoice (voided ones too, for the lists), every receipt (released ones too), every
  // allocation and WHT row (released ones too) and every credit note.
  invoices: LedgerInvoiceRow[]
  receipts: LedgerReceiptRow[]
  allocations: LedgerAllocationRow[]
  wht: LedgerWhtRow[]
  creditNotes: LedgerCreditNoteRow[]
  // Now.
  allocation: LedgerState
}

type Dated = { businessDate: string; releasedAt: Date | null; releaseBusinessDate: string | null }

// What counts now, or as it stood at the end of `asOf`.
function counting(asOf?: string) {
  return {
    invoice: (i: LedgerInvoiceRow) =>
      asOf
        ? i.issueDate <= asOf && (i.status === 'issued' || (i.voidBusinessDate ?? '') > asOf)
        : i.status === 'issued',
    receipt: (r: LedgerReceiptRow) =>
      asOf
        ? r.receivedOn <= asOf &&
          r.releaseKind !== 'undo' &&
          (r.reversedAt === null || (r.reverseBusinessDate ?? '') > asOf)
        : r.reversedAt === null,
    creditNote: (c: LedgerCreditNoteRow) =>
      c.status === 'approved' && (!asOf || (c.businessDate ?? '') <= asOf),
    held: (row: Dated) =>
      asOf
        ? row.businessDate <= asOf &&
          (row.releasedAt === null || (row.releaseBusinessDate ?? '') > asOf)
        : row.releasedAt === null,
  }
}

const sum = (rows: readonly { amount: string }[]) =>
  rows.reduce((total, row) => total.plus(row.amount), dec('0'))

export function stateOf(
  ledger: Pick<CompanyLedger, 'invoices' | 'receipts' | 'allocations' | 'wht' | 'creditNotes'>,
  asOf?: string,
): LedgerState {
  const counts = counting(asOf)
  const invoices = ledger.invoices.filter(counts.invoice)
  const invoiceIds = new Set(invoices.map((i) => i.id))
  const receipts = ledger.receipts.filter(counts.receipt)
  const receiptIds = new Set(receipts.map((r) => r.id))
  const notes = ledger.creditNotes.filter(counts.creditNote)
  const noteIds = new Set(notes.map((c) => c.id))
  const allocations = ledger.allocations.filter(
    (a) =>
      counts.held(a) &&
      invoiceIds.has(a.invoiceId) &&
      (a.receiptId ? receiptIds.has(a.receiptId) : noteIds.has(a.creditNoteId ?? '')),
  )
  const wht = ledger.wht.filter(
    (w) => counts.held(w) && invoiceIds.has(w.invoiceId) && receiptIds.has(w.receiptId),
  )
  const open = new Map(invoices.map((i) => [i.id, dec(i.amount)]))
  const byReceipt = new Map<string, Applied[]>()
  const byCreditNote = new Map<string, Applied[]>()
  const whtBy = new Map<string, LedgerWhtRow[]>()
  for (const a of allocations) {
    open.set(a.invoiceId, (open.get(a.invoiceId) ?? dec('0')).minus(a.amount))
    const key = a.receiptId ?? a.creditNoteId ?? ''
    const map = a.receiptId ? byReceipt : byCreditNote
    map.set(key, [...(map.get(key) ?? []), { invoiceId: a.invoiceId, amount: toAmount(a.amount) }])
  }
  for (const w of wht) {
    open.set(w.invoiceId, (open.get(w.invoiceId) ?? dec('0')).minus(w.amount))
    whtBy.set(w.invoiceId, [...(whtBy.get(w.invoiceId) ?? []), w])
  }
  const money = sum(receipts).plus(sum(notes))
  return {
    open: new Map([...open].map(([id, value]) => [id, toAmount(value)])),
    byReceipt,
    byCreditNote,
    wht: whtBy,
    credit: toAmount(money.minus(sum(allocations))),
    balance: toAmount(sum(invoices).minus(money).minus(sum(wht))),
  }
}

// "KHL-000118", "Opening balance 12 Oct 2026".
export const invoiceLabel = (
  invoice: Pick<LedgerInvoiceRow, 'kind' | 'numberText' | 'issueDate'>,
) =>
  invoice.kind === 'opening'
    ? `Opening balance ${formatRateDate(invoice.issueDate)}`
    : invoice.numberText

// Opening balances first on a date, then stay invoices by number: the order a receipt's suggested
// allocation pays them.
export const orderOf = (invoice: Pick<LedgerInvoiceRow, 'kind' | 'number' | 'createdAt' | 'id'>) =>
  invoice.kind === 'opening'
    ? `0:${invoice.createdAt.toISOString()}:${invoice.id}`
    : `1:${String(invoice.number ?? 0).padStart(9, '0')}`

// What one receipt has on invoices now, and what of it is unallocated.
export function receiptAllocation(ledger: CompanyLedger, receiptId: string) {
  const receipt = ledger.receipts.find((r) => r.id === receiptId)
  const applied = ledger.allocation.byReceipt.get(receiptId) ?? []
  const unallocated =
    receipt && receipt.reversedAt === null ? dec(receipt.amount).minus(sum(applied)) : dec('0')
  return { applied, unallocated: toAmount(unallocated) }
}

// An approved credit note's money not on an invoice (Unallocated until allocated elsewhere).
export function creditNoteAllocation(ledger: CompanyLedger, creditNoteId: string) {
  const note = ledger.creditNotes.find((n) => n.id === creditNoteId)
  const applied = ledger.allocation.byCreditNote.get(creditNoteId) ?? []
  const unallocated =
    note && note.status === 'approved' ? dec(note.amount).minus(sum(applied)) : dec('0')
  return { applied, unallocated: toAmount(unallocated) }
}

const invoiceColumns = {
  id: cityLedgerInvoices.id,
  entityId: cityLedgerInvoices.entityId,
  propertyId: cityLedgerInvoices.propertyId,
  accountId: cityLedgerInvoices.accountId,
  kind: cityLedgerInvoices.kind,
  number: cityLedgerInvoices.number,
  numberText: cityLedgerInvoices.numberText,
  legacyNumber: cityLedgerInvoices.legacyNumber,
  issueDate: cityLedgerInvoices.issueDate,
  dueDate: cityLedgerInvoices.dueDate,
  amount: cityLedgerInvoices.amount,
  status: cityLedgerInvoices.status,
  voidBusinessDate: cityLedgerInvoices.voidBusinessDate,
  stayId: cityLedgerInvoices.stayId,
  folioId: cityLedgerInvoices.folioId,
  lpoNumber: cityLedgerInvoices.lpoNumber,
  createdAt: cityLedgerInvoices.createdAt,
}

const receiptColumns = {
  id: cityLedgerReceipts.id,
  entityId: cityLedgerReceipts.entityId,
  accountId: cityLedgerReceipts.accountId,
  propertyId: cityLedgerReceipts.propertyId,
  statementLineId: cityLedgerReceipts.statementLineId,
  bankAccountId: cityLedgerReceipts.bankAccountId,
  amount: cityLedgerReceipts.amount,
  receivedOn: cityLedgerReceipts.receivedOn,
  byName: cityLedgerReceipts.byName,
  byMemberId: cityLedgerReceipts.byMemberId,
  createdAt: cityLedgerReceipts.createdAt,
  releaseKind: cityLedgerReceipts.releaseKind,
  reversedAt: cityLedgerReceipts.reversedAt,
  reversedByName: cityLedgerReceipts.reversedByName,
  reverseReason: cityLedgerReceipts.reverseReason,
  reverseBusinessDate: cityLedgerReceipts.reverseBusinessDate,
}

// The ledgers of some accounts, per company. `until` keeps only invoices issued and receipts
// received on or before a date (a statement's period); its figures as of the date come from
// stateOf(ledger, until).
export async function loadLedgers(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
  options: { entityIds?: readonly string[]; until?: string } = {},
): Promise<Map<string, Map<string, CompanyLedger>>> {
  const out = new Map<string, Map<string, CompanyLedger>>()
  if (accountIds.length === 0) return out
  const ids = [...accountIds]
  const entities = options.entityIds ? [...options.entityIds] : null
  const [invoices, receipts, allocations, wht, notes] = await Promise.all([
    db
      .select(invoiceColumns)
      .from(cityLedgerInvoices)
      .where(
        and(
          eq(cityLedgerInvoices.organizationId, organizationId),
          inArray(cityLedgerInvoices.accountId, ids),
          entities ? inArray(cityLedgerInvoices.entityId, entities) : undefined,
          options.until ? lte(cityLedgerInvoices.issueDate, options.until) : undefined,
        ),
      ),
    db
      .select(receiptColumns)
      .from(cityLedgerReceipts)
      .where(
        and(
          eq(cityLedgerReceipts.organizationId, organizationId),
          inArray(cityLedgerReceipts.accountId, ids),
          entities ? inArray(cityLedgerReceipts.entityId, entities) : undefined,
          options.until ? lte(cityLedgerReceipts.receivedOn, options.until) : undefined,
        ),
      ),
    db
      .select({
        id: cityLedgerAllocations.id,
        accountId: cityLedgerAllocations.accountId,
        entityId: cityLedgerAllocations.entityId,
        receiptId: cityLedgerAllocations.receiptId,
        creditNoteId: cityLedgerAllocations.creditNoteId,
        invoiceId: cityLedgerAllocations.invoiceId,
        amount: cityLedgerAllocations.amount,
        businessDate: cityLedgerAllocations.businessDate,
        releasedAt: cityLedgerAllocations.releasedAt,
        releaseBusinessDate: cityLedgerAllocations.releaseBusinessDate,
        createdAt: cityLedgerAllocations.createdAt,
      })
      .from(cityLedgerAllocations)
      .where(
        and(
          eq(cityLedgerAllocations.organizationId, organizationId),
          inArray(cityLedgerAllocations.accountId, ids),
          entities ? inArray(cityLedgerAllocations.entityId, entities) : undefined,
        ),
      ),
    db
      .select({
        id: cityLedgerWht.id,
        accountId: cityLedgerWht.accountId,
        entityId: cityLedgerWht.entityId,
        receiptId: cityLedgerWht.receiptId,
        invoiceId: cityLedgerWht.invoiceId,
        amount: cityLedgerWht.amount,
        certificateNumber: cityLedgerWht.certificateNumber,
        propertyId: cityLedgerWht.propertyId,
        businessDate: cityLedgerWht.businessDate,
        releasedAt: cityLedgerWht.releasedAt,
        releaseBusinessDate: cityLedgerWht.releaseBusinessDate,
        createdAt: cityLedgerWht.createdAt,
      })
      .from(cityLedgerWht)
      .where(
        and(
          eq(cityLedgerWht.organizationId, organizationId),
          inArray(cityLedgerWht.accountId, ids),
          entities ? inArray(cityLedgerWht.entityId, entities) : undefined,
        ),
      ),
    db
      .select({
        id: creditNotes.id,
        accountId: creditNotes.accountId,
        entityId: creditNotes.entityId,
        invoiceId: creditNotes.invoiceId,
        propertyId: creditNotes.propertyId,
        amount: creditNotes.amount,
        reason: creditNotes.reason,
        status: creditNotes.status,
        numberText: creditNotes.numberText,
        businessDate: creditNotes.businessDate,
        approvalId: creditNotes.approvalId,
        draftedByMemberId: creditNotes.draftedByMemberId,
        draftedByName: creditNotes.draftedByName,
        approvedByName: creditNotes.approvedByName,
        approvedAt: creditNotes.approvedAt,
        createdAt: creditNotes.createdAt,
      })
      .from(creditNotes)
      .where(
        and(
          eq(creditNotes.organizationId, organizationId),
          inArray(creditNotes.accountId, ids),
          entities ? inArray(creditNotes.entityId, entities) : undefined,
        ),
      ),
  ])
  const slot = (accountId: string, entityId: string) => {
    let byEntity = out.get(accountId)
    if (!byEntity) {
      byEntity = new Map()
      out.set(accountId, byEntity)
    }
    let ledger = byEntity.get(entityId)
    if (!ledger) {
      ledger = {
        entityId,
        invoices: [],
        receipts: [],
        allocations: [],
        wht: [],
        creditNotes: [],
        allocation: stateOf({
          invoices: [],
          receipts: [],
          allocations: [],
          wht: [],
          creditNotes: [],
        }),
      }
      byEntity.set(entityId, ledger)
    }
    return ledger
  }
  for (const invoice of invoices) slot(invoice.accountId, invoice.entityId).invoices.push(invoice)
  for (const receipt of receipts) slot(receipt.accountId, receipt.entityId).receipts.push(receipt)
  for (const { accountId, entityId, ...row } of allocations) {
    slot(accountId, entityId).allocations.push(row)
  }
  for (const { accountId, entityId, ...row } of wht) slot(accountId, entityId).wht.push(row)
  for (const { accountId, entityId, ...row } of notes) {
    slot(accountId, entityId).creditNotes.push(row)
  }
  for (const byEntity of out.values()) {
    for (const ledger of byEntity.values()) ledger.allocation = stateOf(ledger)
  }
  return out
}

// What each account owes across every company of the group (credit with one company lowers it).
export async function owedByAccount(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  if (accountIds.length === 0) return new Map()
  const rows = await db.execute<{ account_id: string; owes: string }>(sql`
    select a.id as account_id,
      (coalesce((select sum(i.amount) from city_ledger_invoices i
          where i.account_id = a.id and i.status = 'issued'), 0)
       - coalesce((select sum(r.amount) from city_ledger_receipts r
          where r.account_id = a.id and r.reversed_at is null), 0)
       - coalesce((select sum(c.amount) from credit_notes c
          where c.account_id = a.id and c.status = 'approved'), 0)
       - coalesce((select sum(w.amount) from city_ledger_wht w
          where w.account_id = a.id and w.released_at is null), 0))::numeric(14,2)::text as owes
    from corporate_accounts a
    where a.organization_id = ${organizationId}::uuid
      and a.id = any(${sql.param([...accountIds])}::uuid[])`)
  return new Map(rows.rows.map((row) => [row.account_id, row.owes]))
}

// The ageing of one company ledger as it stood at the end of a date (a statement's To).
export function ageingOf(ledger: CompanyLedger, asOf: string): Ageing {
  const state = stateOf(ledger, asOf)
  return ageingBuckets(
    ledger.invoices
      .filter((i) => state.open.has(i.id))
      .map((i) => ({
        issueDate: i.issueDate,
        dueDate: i.dueDate,
        open: state.open.get(i.id) ?? '0.00',
      })),
    asOf,
    state.credit,
  )
}

// Several companies' ageing added together (All hotels, or every company in view).
export function sumAgeing(list: readonly Ageing[]): Ageing {
  const keys = ['d0_30', 'd31_60', 'd61_90', 'd90', 'pastTerms', 'credit', 'total'] as const
  const out = {} as Record<(typeof keys)[number], string>
  for (const key of keys) {
    out[key] = toAmount(list.reduce((sum, item) => sum.plus(item[key]), dec('0')))
  }
  return out
}

export const activeReceipts = (ledger: CompanyLedger) =>
  ledger.receipts.filter((receipt) => receipt.reversedAt === null)

// Receipts still unreleased on a line (brick 11's undo import refuses while one holds it).
export async function receiptsOnLines(
  db: Reader,
  lineIds: readonly string[],
): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set()
  const rows = await db
    .select({ lineId: cityLedgerReceipts.statementLineId })
    .from(cityLedgerReceipts)
    .where(
      and(
        inArray(cityLedgerReceipts.statementLineId, [...lineIds]),
        isNull(cityLedgerReceipts.reversedAt),
      ),
    )
  return new Set(rows.map((row) => row.lineId))
}
