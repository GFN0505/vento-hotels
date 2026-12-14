// The Allocate panel for money already on the account (spec: "Allocation"): a receipt, or an
// approved credit note's remainder. Allocate what is left, Change allocation (with a reason), and Add
// certificate to WHT recorded Awaited (audited; it posts nothing). The same people as receiving:
// city_ledger.receive at every hotel of the company.
import {
  type AddCertificateInput,
  type AllocateInput,
  type AllocationPanel,
  addCertificateSchema,
  allocateSchema,
  allocationSourceSchema,
  formatAccountNumber,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import {
  cityLedgerAllocations,
  cityLedgerReceipts,
  cityLedgerWht,
  creditNotes,
} from '../db/schema/city-ledger.ts'
import {
  hashOf,
  inMoneyTransaction,
  type MoneyDb,
  type Reader,
  type Tx,
} from '../folios/context.ts'
import { idIn, loadLines, shortAccount } from '../matching/pool.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type AllocationSource,
  appliedNow,
  auditAllocation,
  companyLedger,
  openInvoicesFor,
  receiptSource,
  writeAllocation,
} from './allocate.ts'
import { creditNoteAllocation, invoiceLabel, receiptAllocation } from './balances.ts'
import {
  accountArchived,
  creditNoteNotFound,
  receiptNotFound,
  receiptReversed,
  whtCertificateSet,
  whtNotFound,
} from './errors.ts'
import {
  accountRow,
  companyOf,
  lockAccount,
  receiptRow,
  requireCompanyAccess,
  requireReceive,
} from './receive.ts'

type Picked = { receiptId?: string | undefined; creditNoteId?: string | undefined }

// An approved credit note of this group, as an allocation source.
async function creditNoteSource(db: Reader | Tx, access: Access, id: string, lock = false) {
  const query = db
    .select()
    .from(creditNotes)
    .where(and(eq(creditNotes.id, id), eq(creditNotes.organizationId, access.organizationId)))
  const [note] = lock ? await query.for('update') : await query
  if (note?.status !== 'approved' || !note.businessDate) throw creditNoteNotFound()
  // What it gave its own invoice when approved: its first allocation there.
  const [first] = await db
    .select({ amount: cityLedgerAllocations.amount })
    .from(cityLedgerAllocations)
    .where(
      and(
        eq(cityLedgerAllocations.creditNoteId, note.id),
        eq(cityLedgerAllocations.invoiceId, note.invoiceId),
      ),
    )
    .orderBy(asc(cityLedgerAllocations.createdAt), asc(cityLedgerAllocations.id))
    .limit(1)
  const source: AllocationSource = {
    kind: 'credit_note',
    id: note.id,
    amount: note.amount,
    entityId: note.entityId,
    accountId: note.accountId,
    propertyId: note.propertyId,
    datedFrom: note.businessDate,
    keeps: first ? { invoiceId: note.invoiceId, amount: first.amount } : null,
  }
  return { note, source }
}

// The source the request names, read outside the transaction (company access is checked on it).
async function sourceOf(db: Reader, access: Access, picked: Picked) {
  if (picked.creditNoteId) {
    const { note, source } = await creditNoteSource(db, access, picked.creditNoteId)
    return { source, from: note.numberText ?? '', receivedOn: source.datedFrom, reversed: false }
  }
  const receipt = await receiptRow(db, access, picked.receiptId ?? '')
  const [line] = await loadLines(db, access.organizationId, idIn('l.id', [receipt.statementLineId]))
  return {
    source: receiptSource(receipt),
    from: line ? shortAccount(line.bankName, line.last4) : '',
    receivedOn: receipt.receivedOn,
    reversed: receipt.reversedAt !== null,
  }
}

const leftOn = (ledger: Awaited<ReturnType<typeof companyLedger>>, source: AllocationSource) =>
  source.kind === 'receipt'
    ? receiptAllocation(ledger, source.id).unallocated
    : creditNoteAllocation(ledger, source.id).unallocated

export async function allocationPanel(
  db: Reader,
  access: Access,
  raw: Picked,
): Promise<AllocationPanel> {
  requireReceive(access)
  const picked = allocationSourceSchema.parse(raw)
  const { source, from, receivedOn, reversed } = await sourceOf(db, access, picked)
  if (reversed) throw receiptNotFound()
  const company = await companyOf(db, access.organizationId, source.entityId)
  requireCompanyAccess(access, company)
  const account = await accountRow(db, access.organizationId, source.accountId)
  const ledger = await companyLedger(db, access.organizationId, account.id, source.entityId)
  const unallocated = leftOn(ledger, source)
  const own = appliedNow(ledger, source)
  return {
    source: source.kind,
    receiptId: source.kind === 'receipt' ? source.id : null,
    creditNoteId: source.kind === 'credit_note' ? source.id : null,
    amount: source.amount,
    receivedOn,
    from,
    entityName: company.name,
    accountName: account.name,
    unallocated,
    changing: own.applied.length > 0 || own.wht.length > 0,
    invoices: await openInvoicesFor(db, ledger, { ref: source, amount: unallocated }),
  }
}

export async function allocate(
  db: MoneyDb,
  access: Access,
  raw: AllocateInput,
): Promise<{ ok: boolean }> {
  requireReceive(access)
  const input = allocateSchema.parse(raw)
  const { source: found } = await sourceOf(db, access, input)
  const company = await companyOf(db, access.organizationId, found.entityId)
  requireCompanyAccess(access, company)
  const hotel = company.hotels.find((h) => h.id === found.propertyId)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'city_ledger_allocate', hash: hashOf(input) },
    async (tx) => {
      // Lock order: hotel (step 2), account (2e), then the source row.
      const held = await holdBookingHotel(tx, access, hotel?.id ?? found.propertyId)
      const account = await lockAccount(tx, access.organizationId, found.accountId)
      if (account.archivedAt) throw accountArchived(account.name)
      const source = await lockedSource(tx, access, found, held.timeZone)
      const ledger = await companyLedger(tx, access.organizationId, account.id, source.entityId)
      const before = appliedNow(ledger, source)
      const reason = input.reason?.trim() || null
      const change = await writeAllocation(tx, access, {
        source,
        ledger,
        rows: input.allocations,
        businessDate: held.businessDate,
        atReceive: false,
        reason,
        now: new Date(),
      })
      await auditAllocation(tx, access, {
        source,
        account,
        entityName: company.name,
        businessDate: held.businessDate,
        reason: change.released > 0 ? reason : null,
        before,
        change,
      })
      return { propertyId: held.id, result: { ok: true } }
    },
  )
  return { ok: true }
}

// The source again, under the lock: a receipt reversed or a credit note gone meanwhile is refused.
async function lockedSource(
  tx: Tx,
  access: Access,
  found: AllocationSource,
  timeZone: string,
): Promise<AllocationSource> {
  if (found.kind === 'credit_note') {
    return (await creditNoteSource(tx, access, found.id, true)).source
  }
  const [receipt] = await tx
    .select()
    .from(cityLedgerReceipts)
    .where(eq(cityLedgerReceipts.id, found.id))
    .for('update')
  if (!receipt) throw receiptNotFound()
  if (receipt.reversedAt) {
    throw receiptReversed(receipt.reversedByName, receipt.reversedAt, timeZone)
  }
  return receiptSource(receipt)
}

// The certificate number for WHT recorded Awaited, once. Nothing posts: the WHT already did.
export async function addCertificate(
  db: MoneyDb,
  access: Access,
  raw: AddCertificateInput,
): Promise<{ ok: boolean }> {
  requireReceive(access)
  const input = addCertificateSchema.parse(raw)
  const [found] = await db
    .select()
    .from(cityLedgerWht)
    .where(
      and(
        eq(cityLedgerWht.id, input.whtId),
        eq(cityLedgerWht.organizationId, access.organizationId),
      ),
    )
  if (!found) throw whtNotFound()
  const company = await companyOf(db, access.organizationId, found.entityId)
  requireCompanyAccess(access, company)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'city_ledger_wht_certificate', hash: hashOf(input) },
    async (tx) => {
      const [wht] = await tx
        .select()
        .from(cityLedgerWht)
        .where(eq(cityLedgerWht.id, found.id))
        .for('update')
      if (!wht || wht.releasedAt) throw whtNotFound()
      if (wht.certificateNumber) throw whtCertificateSet(wht.certificateNumber)
      const now = new Date()
      await tx
        .update(cityLedgerWht)
        .set({
          certificateNumber: input.certificateNumber,
          certificateAddedAt: now,
          certificateByName: access.userName,
          updatedAt: now,
        })
        .where(eq(cityLedgerWht.id, wht.id))
      const account = await accountRow(tx, access.organizationId, wht.accountId)
      const ledger = await companyLedger(tx, access.organizationId, wht.accountId, wht.entityId)
      const invoice = ledger.invoices.find((i) => i.id === wht.invoiceId)
      const hotel = company.hotels.find((h) => h.id === wht.propertyId)
      await recordAudit(tx, access, {
        action: 'city_ledger.wht_certificate_added',
        entityType: 'city_ledger_receipt',
        entityId: wht.receiptId,
        propertyId: wht.propertyId,
        businessDate: hotel?.businessDate ?? wht.businessDate,
        before: { certificateNumber: null },
        after: {
          receiptId: wht.receiptId,
          accountId: account.id,
          accountName: account.name,
          accountNumber: formatAccountNumber(account.number),
          entityId: wht.entityId,
          entityName: company.name,
          invoice: invoice ? invoiceLabel(invoice) : null,
          amount: wht.amount,
          certificateNumber: input.certificateNumber,
        },
      })
      return { propertyId: wht.propertyId, result: { ok: true } }
    },
  )
  return { ok: true }
}
