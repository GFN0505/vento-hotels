// Allocation (spec: docs/specs/stage-5-allocation-credit-notes.md, "Allocation" and "WHT"): which
// invoices a receipt pays, stored when it is received and changed only by Change allocation, with a
// reason. The panel suggests oldest first; Kunle can change any row. Each row can carry WHT the
// company deducted, with its certificate number or Awaited. Rows are append-only: a change releases
// the old row (who, when, the business date, why) and writes a new one; amounts never change in
// place. Callers hold the receipt's hotel FOR SHARE (lock step 2) and the account (2e), so open
// amounts can't move under the check.
import {
  type AllocationRow,
  dec,
  formatAccountNumber,
  newId,
  type OpenInvoice,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { approvals } from '../db/schema/approvals.ts'
import {
  cityLedgerAllocations,
  type cityLedgerReceipts,
  cityLedgerWht,
  creditNotes,
} from '../db/schema/city-ledger.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader, Tx } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type CompanyLedger,
  invoiceLabel,
  type LedgerInvoiceRow,
  loadLedgers,
  orderOf,
} from './balances.ts'
import {
  allocationOver,
  allocationReasonRequired,
  allocationUnknownInvoice,
  naira,
} from './errors.ts'

type Receipt = typeof cityLedgerReceipts.$inferSelect
type Decimal = ReturnType<typeof dec>

export async function companyLedger(
  db: Reader,
  organizationId: string,
  accountId: string,
  entityId: string,
): Promise<CompanyLedger> {
  const ledgers = await loadLedgers(db, organizationId, [accountId], { entityIds: [entityId] })
  return (
    ledgers.get(accountId)?.get(entityId) ?? {
      entityId,
      invoices: [],
      receipts: [],
      allocations: [],
      wht: [],
      creditNotes: [],
      allocation: {
        open: new Map(),
        byReceipt: new Map(),
        byCreditNote: new Map(),
        wht: new Map(),
        credit: '0.00',
        balance: '0.00',
      },
    }
  )
}

// What this receipt has on each invoice now: its allocations and its WHT.
function ownRows(ledger: CompanyLedger, receiptId: string | null) {
  const allocations = receiptId
    ? ledger.allocations.filter((a) => a.receiptId === receiptId && a.releasedAt === null)
    : []
  const wht = receiptId
    ? ledger.wht.filter((w) => w.receiptId === receiptId && w.releasedAt === null)
    : []
  return { allocations, wht }
}

async function hotelNames(db: Reader, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const rows = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(inArray(properties.id, [...ids]))
  return new Map(rows.map((r) => [r.id, r.name]))
}

// The Allocate panel's rows: the account's issued invoices with this company that are open (or
// that this receipt is on), oldest first, each with what is open before this receipt, the
// suggestion (oldest first, for the money not otherwise placed) and this receipt's current rows.
export async function openInvoicesFor(
  db: Reader,
  ledger: CompanyLedger,
  receipt: { id: string | null; amount: string },
): Promise<OpenInvoice[]> {
  const own = ownRows(ledger, receipt.id)
  const issued = ledger.invoices
    .filter((i) => i.status === 'issued')
    .sort((a, b) =>
      a.issueDate === b.issueDate
        ? orderOf(a) < orderOf(b)
          ? -1
          : 1
        : a.issueDate < b.issueDate
          ? -1
          : 1,
    )
  const names = await hotelNames(db, [
    ...new Set(issued.map((i) => i.propertyId).filter((id): id is string => Boolean(id))),
  ])
  let left = dec(receipt.amount)
  const out: OpenInvoice[] = []
  for (const invoice of issued) {
    const mine = own.allocations.filter((a) => a.invoiceId === invoice.id)
    const myWht = own.wht.find((w) => w.invoiceId === invoice.id) ?? null
    const current = mine.reduce((sum, a) => sum.plus(a.amount), dec('0'))
    const open = dec(ledger.allocation.open.get(invoice.id) ?? '0')
      .plus(current)
      .plus(myWht?.amount ?? '0')
    if (open.lessThanOrEqualTo(0) && current.isZero() && !myWht) continue
    // Suggested on top of what this receipt has here now: only what is still open after it.
    const suggested = minPositive(dec(ledger.allocation.open.get(invoice.id) ?? '0'), left)
    left = left.minus(suggested)
    out.push({
      id: invoice.id,
      label: invoiceLabel(invoice),
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      hotelName: invoice.propertyId ? (names.get(invoice.propertyId) ?? null) : null,
      amount: toAmount(invoice.amount),
      open: toAmount(open),
      suggested: toAmount(suggested),
      current: toAmount(current),
      currentWht: myWht
        ? { amount: toAmount(myWht.amount), certificateNumber: myWht.certificateNumber }
        : null,
    })
  }
  return out
}

function minPositive(a: Decimal, b: Decimal): Decimal {
  const low = a.lessThan(b) ? a : b
  return low.greaterThan(0) ? low : dec('0')
}

// Oldest first, for a receipt received without the panel's rows (the default the panel suggests).
export function oldestFirst(rows: readonly OpenInvoice[]): AllocationRow[] {
  return rows
    .filter((r) => dec(r.suggested).greaterThan(0))
    .map((r) => ({ invoiceId: r.id, amount: r.suggested, wht: null }))
}

export type AllocationChange = {
  // What the receipt is on after the change, by invoice label.
  applied: { label: string; amount: string }[]
  wht: { label: string; amount: string; certificateNumber: string | null }[]
  unallocated: string
  // Rows released (a change, not a first allocation).
  released: number
  certificatesAdded: { label: string; certificateNumber: string }[]
}

type WriteArgs = {
  receipt: Receipt
  ledger: CompanyLedger
  rows: readonly AllocationRow[]
  // The receipt's hotel's business date: WHT posts on it, and releases are dated with it.
  businessDate: string
  // At receive, allocations are dated as the read-time rule dated them (the later of the receipt's
  // and the invoice's dates); a later change is dated on the business date.
  atReceive: boolean
  reason: string | null
  now: Date
}

// Checks the panel's rows against what is open and writes the difference. Throws, with the spec's
// words, on an amount over what is left on an invoice, more than the receipt, or a change without a
// reason.
export async function writeAllocation(
  tx: Tx,
  access: Access,
  args: WriteArgs,
): Promise<AllocationChange> {
  const { receipt, ledger } = args
  const own = ownRows(ledger, receipt.id)
  const issued = new Map(
    ledger.invoices.filter((i) => i.status === 'issued').map((i) => [i.id, i] as const),
  )
  const wanted = new Map<string, { amount: Decimal; wht: AllocationRow['wht'] }>()
  for (const row of args.rows) {
    const invoice = issued.get(row.invoiceId)
    if (!invoice) throw allocationUnknownInvoice()
    const before = wanted.get(row.invoiceId)
    const whtAmount = dec(row.wht?.amount ?? '0')
    wanted.set(row.invoiceId, {
      amount: (before?.amount ?? dec('0')).plus(row.amount),
      wht: whtAmount.greaterThan(0) ? row.wht : (before?.wht ?? null),
    })
  }
  let total = dec('0')
  for (const [invoiceId, want] of wanted) {
    const invoice = issued.get(invoiceId) as LedgerInvoiceRow
    const mine = own.allocations
      .filter((a) => a.invoiceId === invoiceId)
      .reduce((sum, a) => sum.plus(a.amount), dec('0'))
    const myWht = own.wht.find((w) => w.invoiceId === invoiceId)
    const open = dec(ledger.allocation.open.get(invoiceId) ?? '0')
      .plus(mine)
      .plus(myWht?.amount ?? '0')
    const asked = want.amount.plus(want.wht?.amount ?? '0')
    if (asked.greaterThan(open)) {
      throw allocationOver(toAmount(open.greaterThan(0) ? open : '0'), invoiceLabel(invoice))
    }
    total = total.plus(want.amount)
  }
  if (total.greaterThan(receipt.amount)) {
    throw allocationOver(toAmount(receipt.amount), 'this receipt')
  }
  // The difference: rows that stay as they are, rows released, rows written.
  const release = {
    allocations: [] as string[],
    wht: [] as string[],
  }
  const write = {
    allocations: [] as { invoiceId: string; amount: string }[],
    wht: [] as { invoiceId: string; amount: string; certificateNumber: string | null }[],
  }
  const certificates: { id: string; invoiceId: string; certificateNumber: string }[] = []
  const invoiceIds = new Set([
    ...wanted.keys(),
    ...own.allocations.map((a) => a.invoiceId),
    ...own.wht.map((w) => w.invoiceId),
  ])
  for (const invoiceId of invoiceIds) {
    const want = wanted.get(invoiceId)
    const mine = own.allocations.filter((a) => a.invoiceId === invoiceId)
    const current = mine.reduce((sum, a) => sum.plus(a.amount), dec('0'))
    const target = want?.amount ?? dec('0')
    // More on an invoice is a new row for the difference (allocating what was left, no reason);
    // less releases what was there and writes what stays (a change, with a reason).
    if (target.greaterThan(current)) {
      write.allocations.push({ invoiceId, amount: toAmount(target.minus(current)) })
    } else if (target.lessThan(current)) {
      release.allocations.push(...mine.map((a) => a.id))
      if (target.greaterThan(0)) write.allocations.push({ invoiceId, amount: toAmount(target) })
    }
    const myWht = own.wht.find((w) => w.invoiceId === invoiceId)
    const wantWht = want?.wht && dec(want.wht.amount).greaterThan(0) ? want.wht : null
    if (!wantWht) {
      if (myWht) release.wht.push(myWht.id)
      continue
    }
    const sameAmount = myWht && dec(myWht.amount).equals(wantWht.amount)
    if (sameAmount && myWht.certificateNumber === wantWht.certificateNumber) continue
    if (sameAmount && myWht.certificateNumber === null && wantWht.certificateNumber) {
      certificates.push({
        id: myWht.id,
        invoiceId,
        certificateNumber: wantWht.certificateNumber,
      })
      continue
    }
    if (myWht) release.wht.push(myWht.id)
    write.wht.push({
      invoiceId,
      amount: toAmount(wantWht.amount),
      certificateNumber: wantWht.certificateNumber,
    })
  }
  const released = release.allocations.length + release.wht.length
  if (released > 0 && !args.atReceive && !args.reason) throw allocationReasonRequired()
  const reason = released > 0 ? args.reason : null
  const releaseSet = {
    releasedAt: args.now,
    releasedByName: access.userName,
    releaseBusinessDate: args.businessDate,
    releaseReason: reason ?? 'Allocation changed',
    updatedAt: args.now,
  }
  if (release.allocations.length) {
    await tx
      .update(cityLedgerAllocations)
      .set(releaseSet)
      .where(
        and(
          inArray(cityLedgerAllocations.id, release.allocations),
          isNull(cityLedgerAllocations.releasedAt),
        ),
      )
  }
  if (release.wht.length) {
    await tx
      .update(cityLedgerWht)
      .set(releaseSet)
      .where(and(inArray(cityLedgerWht.id, release.wht), isNull(cityLedgerWht.releasedAt)))
  }
  const base = {
    organizationId: access.organizationId,
    entityId: receipt.entityId,
    accountId: receipt.accountId,
    receiptId: receipt.id,
    byMemberId: access.memberId || null,
    byName: access.userName,
  }
  if (write.allocations.length) {
    await tx.insert(cityLedgerAllocations).values(
      write.allocations.map((row) => {
        const invoice = issued.get(row.invoiceId) as LedgerInvoiceRow
        const dated = [receipt.receivedOn, invoice.issueDate].sort().at(-1) as string
        return {
          ...base,
          id: newId(),
          invoiceId: row.invoiceId,
          amount: row.amount,
          propertyId: receipt.propertyId,
          // Never later than the business date: a release on the same day stays after it.
          businessDate: args.atReceive && dated <= args.businessDate ? dated : args.businessDate,
        }
      }),
    )
  }
  if (write.wht.length) {
    await tx.insert(cityLedgerWht).values(
      write.wht.map((row) => ({
        ...base,
        byMemberId: access.memberId,
        id: newId(),
        invoiceId: row.invoiceId,
        amount: row.amount,
        certificateNumber: row.certificateNumber,
        certificateAddedAt: row.certificateNumber ? args.now : null,
        certificateByName: row.certificateNumber ? access.userName : null,
        propertyId: receipt.propertyId,
        businessDate: args.businessDate,
      })),
    )
  }
  for (const cert of certificates) {
    await tx
      .update(cityLedgerWht)
      .set({
        certificateNumber: cert.certificateNumber,
        certificateAddedAt: args.now,
        certificateByName: access.userName,
        updatedAt: args.now,
      })
      .where(and(eq(cityLedgerWht.id, cert.id), isNull(cityLedgerWht.certificateNumber)))
  }
  const label = (invoiceId: string) => {
    const invoice = issued.get(invoiceId)
    return invoice ? invoiceLabel(invoice) : ''
  }
  const applied = [...wanted]
    .filter(([, want]) => want.amount.greaterThan(0))
    .map(([invoiceId, want]) => ({ label: label(invoiceId), amount: toAmount(want.amount) }))
  const whtAfter = [...wanted]
    .filter(([, want]) => want.wht && dec(want.wht.amount).greaterThan(0))
    .map(([invoiceId, want]) => ({
      label: label(invoiceId),
      amount: toAmount(want.wht?.amount ?? '0'),
      certificateNumber: want.wht?.certificateNumber ?? null,
    }))
  return {
    applied,
    wht: whtAfter,
    unallocated: toAmount(dec(receipt.amount).minus(total)),
    released,
    certificatesAdded: certificates.map((c) => ({
      label: label(c.invoiceId),
      certificateNumber: c.certificateNumber,
    })),
  }
}

// The audit events of an allocation: `city_ledger.allocated` always; one `city_ledger.wht_recorded`
// per WHT written; `city_ledger.wht_certificate_added` per certificate added to WHT recorded Awaited.
export async function auditAllocation(
  tx: Tx,
  access: Access,
  facts: {
    receipt: Receipt
    account: { id: string; name: string; number: number }
    entityName: string
    businessDate: string
    reason: string | null
    before: { applied: { label: string; amount: string }[]; wht: unknown[] } | null
    change: AllocationChange
  },
) {
  const { receipt, account, change } = facts
  const common = {
    receiptId: receipt.id,
    accountId: account.id,
    accountName: account.name,
    accountNumber: formatAccountNumber(account.number),
    entityId: receipt.entityId,
    entityName: facts.entityName,
    receiptAmount: receipt.amount,
  }
  await recordAudit(tx, access, {
    action: 'city_ledger.allocated',
    entityType: 'city_ledger_receipt',
    entityId: receipt.id,
    propertyId: receipt.propertyId,
    businessDate: facts.businessDate,
    reason: facts.reason,
    before: facts.before,
    after: {
      ...common,
      applied: change.applied,
      wht: change.wht,
      unallocated: change.unallocated,
      words: `Allocated ${naira(toAmount(dec(receipt.amount).minus(change.unallocated)))} · Unallocated ${naira(change.unallocated)}`,
    },
  })
  const had = (facts.before?.wht ?? []) as { label: string; amount: string }[]
  const fresh = change.wht.filter(
    (w) => !had.some((b) => b.label === w.label && b.amount === w.amount),
  )
  for (const wht of fresh) {
    await recordAudit(tx, access, {
      action: 'city_ledger.wht_recorded',
      entityType: 'city_ledger_receipt',
      entityId: receipt.id,
      propertyId: receipt.propertyId,
      businessDate: facts.businessDate,
      after: {
        ...common,
        invoice: wht.label,
        amount: wht.amount,
        certificateNumber: wht.certificateNumber,
        awaited: wht.certificateNumber === null,
      },
    })
  }
  for (const cert of change.certificatesAdded) {
    await recordAudit(tx, access, {
      action: 'city_ledger.wht_certificate_added',
      entityType: 'city_ledger_receipt',
      entityId: receipt.id,
      propertyId: receipt.propertyId,
      businessDate: facts.businessDate,
      before: { certificateNumber: null },
      after: { ...common, invoice: cert.label, certificateNumber: cert.certificateNumber },
    })
  }
}

// What a receipt is on now, in words, for the audit's before.
export function appliedNow(ledger: CompanyLedger, receiptId: string) {
  const own = ownRows(ledger, receiptId)
  const byId = new Map(ledger.invoices.map((i) => [i.id, i]))
  const label = (id: string) => {
    const invoice = byId.get(id)
    return invoice ? invoiceLabel(invoice) : ''
  }
  return {
    applied: own.allocations.map((a) => ({
      label: label(a.invoiceId),
      amount: toAmount(a.amount),
    })),
    wht: own.wht.map((w) => ({
      label: label(w.invoiceId),
      amount: toAmount(w.amount),
      certificateNumber: w.certificateNumber,
    })),
  }
}

// A receipt undone or reversed: its allocations and WHT go with it, on the same business date.
export async function releaseReceiptRows(
  tx: Tx,
  access: Access,
  receiptId: string,
  businessDate: string,
  reason: string,
  now: Date,
) {
  const set = {
    releasedAt: now,
    releasedByName: access.userName,
    releaseBusinessDate: businessDate,
    releaseReason: reason,
    updatedAt: now,
  }
  await tx
    .update(cityLedgerAllocations)
    .set(set)
    .where(
      and(eq(cityLedgerAllocations.receiptId, receiptId), isNull(cityLedgerAllocations.releasedAt)),
    )
  await tx
    .update(cityLedgerWht)
    .set(set)
    .where(and(eq(cityLedgerWht.receiptId, receiptId), isNull(cityLedgerWht.releasedAt)))
}

// An invoice voided (reverse check-out the same business date): the money on it, receipts' and
// credit notes', goes back to Unallocated, and its WHT is released.
export async function releaseInvoiceRows(
  tx: Tx,
  access: Access,
  invoiceId: string,
  businessDate: string,
  reason: string,
  now: Date,
) {
  const set = {
    releasedAt: now,
    releasedByName: access.userName,
    releaseBusinessDate: businessDate,
    releaseReason: reason,
    updatedAt: now,
  }
  const allocations = await tx
    .update(cityLedgerAllocations)
    .set(set)
    .where(
      and(eq(cityLedgerAllocations.invoiceId, invoiceId), isNull(cityLedgerAllocations.releasedAt)),
    )
    .returning({ amount: cityLedgerAllocations.amount })
  const wht = await tx
    .update(cityLedgerWht)
    .set(set)
    .where(and(eq(cityLedgerWht.invoiceId, invoiceId), isNull(cityLedgerWht.releasedAt)))
    .returning({ amount: cityLedgerWht.amount })
  // A credit note still waiting on it can't be approved any more: withdrawn, its request cancelled.
  const waiting = await tx
    .update(creditNotes)
    .set({
      status: 'withdrawn',
      closedAt: now,
      closedByName: access.userName,
      closeReason: 'Invoice voided',
      updatedAt: now,
    })
    .where(and(eq(creditNotes.invoiceId, invoiceId), eq(creditNotes.status, 'pending')))
    .returning({ approvalId: creditNotes.approvalId })
  const approvalIds = waiting.map((w) => w.approvalId).filter((id): id is string => Boolean(id))
  if (approvalIds.length) {
    await tx
      .update(approvals)
      .set({ status: 'cancelled', reason: 'Invoice voided', updatedAt: now })
      .where(and(inArray(approvals.id, approvalIds), eq(approvals.status, 'pending')))
  }
  const sum = (rows: { amount: string }[]) =>
    toAmount(rows.reduce((total, r) => total.plus(r.amount), dec('0')))
  return { allocated: sum(allocations), wht: sum(wht), creditNotesWithdrawn: waiting.length }
}
