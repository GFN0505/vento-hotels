// What corporate accounts owe, per account per company (spec: "City ledger balances"). Never
// stored: read from issued invoices and active receipts, then applied oldest first with the shared
// `applyOldestFirst` (decision of 29 Nov). Voided invoices and released receipts are left out.
// These loaders don't check access: callers decide what a reader may see (invoice rows only at the
// reader's hotels; balances and the credit meter are group-wide figures).
import {
  type Ageing,
  type Allocation,
  ageingBuckets,
  applyOldestFirst,
  dec,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import { cityLedgerInvoices, cityLedgerReceipts } from '../db/schema/city-ledger.ts'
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

export type CompanyLedger = {
  entityId: string
  // Every invoice (voided ones too, for the lists) and every receipt (released ones too).
  invoices: LedgerInvoiceRow[]
  receipts: LedgerReceiptRow[]
  // Over issued invoices and active receipts only.
  allocation: Allocation
}

// Opening balances first on a date, then stay invoices by number: the order receipts pay them.
export const orderOf = (invoice: Pick<LedgerInvoiceRow, 'kind' | 'number' | 'createdAt' | 'id'>) =>
  invoice.kind === 'opening'
    ? `0:${invoice.createdAt.toISOString()}:${invoice.id}`
    : `1:${String(invoice.number ?? 0).padStart(9, '0')}`

export function allocate(
  invoices: readonly LedgerInvoiceRow[],
  receipts: readonly LedgerReceiptRow[],
): Allocation {
  return applyOldestFirst(
    invoices
      .filter((i) => i.status === 'issued')
      .map((i) => ({ id: i.id, issueDate: i.issueDate, order: orderOf(i), amount: i.amount })),
    receipts
      .filter((r) => r.reversedAt === null)
      .map((r) => ({
        id: r.id,
        receivedOn: r.receivedOn,
        order: `${r.createdAt.toISOString()}:${r.id}`,
        amount: r.amount,
      })),
  )
}

// The ledgers of some accounts, per company. `until` keeps only invoices issued and receipts
// received on or before a date (a statement's closing figures, ageing as of a date).
export async function loadLedgers(
  db: Reader,
  organizationId: string,
  accountIds: readonly string[],
  options: { entityIds?: readonly string[]; until?: string } = {},
): Promise<Map<string, Map<string, CompanyLedger>>> {
  const out = new Map<string, Map<string, CompanyLedger>>()
  if (accountIds.length === 0) return out
  const invoiceWhere = [
    eq(cityLedgerInvoices.organizationId, organizationId),
    inArray(cityLedgerInvoices.accountId, [...accountIds]),
    ...(options.entityIds ? [inArray(cityLedgerInvoices.entityId, [...options.entityIds])] : []),
    ...(options.until ? [lte(cityLedgerInvoices.issueDate, options.until)] : []),
  ]
  const receiptWhere = [
    eq(cityLedgerReceipts.organizationId, organizationId),
    inArray(cityLedgerReceipts.accountId, [...accountIds]),
    ...(options.entityIds ? [inArray(cityLedgerReceipts.entityId, [...options.entityIds])] : []),
    ...(options.until ? [lte(cityLedgerReceipts.receivedOn, options.until)] : []),
  ]
  const [invoices, receipts] = await Promise.all([
    db
      .select({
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
        stayId: cityLedgerInvoices.stayId,
        folioId: cityLedgerInvoices.folioId,
        lpoNumber: cityLedgerInvoices.lpoNumber,
        createdAt: cityLedgerInvoices.createdAt,
      })
      .from(cityLedgerInvoices)
      .where(and(...invoiceWhere)),
    db
      .select({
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
      })
      .from(cityLedgerReceipts)
      .where(and(...receiptWhere)),
  ])
  const slot = (accountId: string, entityId: string) => {
    let byEntity = out.get(accountId)
    if (!byEntity) {
      byEntity = new Map()
      out.set(accountId, byEntity)
    }
    let ledger = byEntity.get(entityId)
    if (!ledger) {
      ledger = { entityId, invoices: [], receipts: [], allocation: allocate([], []) }
      byEntity.set(entityId, ledger)
    }
    return ledger
  }
  for (const invoice of invoices) slot(invoice.accountId, invoice.entityId).invoices.push(invoice)
  for (const receipt of receipts) slot(receipt.accountId, receipt.entityId).receipts.push(receipt)
  for (const byEntity of out.values()) {
    for (const ledger of byEntity.values()) {
      ledger.allocation = allocate(ledger.invoices, ledger.receipts)
    }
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
          where r.account_id = a.id and r.reversed_at is null), 0))::numeric(14,2)::text as owes
    from corporate_accounts a
    where a.organization_id = ${organizationId}::uuid
      and a.id = any(${sql.param([...accountIds])}::uuid[])`)
  return new Map(rows.rows.map((row) => [row.account_id, row.owes]))
}

// The ageing of one company ledger as of a date (only what was issued by then counts as open).
export function ageingOf(ledger: CompanyLedger, asOf: string): Ageing {
  const issued = ledger.invoices.filter((i) => i.status === 'issued')
  return ageingBuckets(
    issued.map((i) => ({
      issueDate: i.issueDate,
      dueDate: i.dueDate,
      open: ledger.allocation.open.get(i.id) ?? '0.00',
    })),
    asOf,
    ledger.allocation.credit,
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
