// The Allocate panel for a receipt already received (spec: "Allocation"): Allocate what is left,
// Change allocation (with a reason), and Add certificate to WHT recorded Awaited (audited; it posts
// nothing). The same people as receiving: city_ledger.receive at every hotel of the company.
import {
  type AddCertificateInput,
  type AllocateInput,
  type AllocationPanel,
  addCertificateSchema,
  allocateSchema,
  formatAccountNumber,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { cityLedgerReceipts, cityLedgerWht } from '../db/schema/city-ledger.ts'
import { hashOf, inMoneyTransaction, type MoneyDb, type Reader } from '../folios/context.ts'
import { idIn, loadLines, shortAccount } from '../matching/pool.ts'
import { holdBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  appliedNow,
  auditAllocation,
  companyLedger,
  openInvoicesFor,
  writeAllocation,
} from './allocate.ts'
import { invoiceLabel, receiptAllocation } from './balances.ts'
import {
  accountArchived,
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

export async function allocationPanel(
  db: Reader,
  access: Access,
  input: { receiptId: string },
): Promise<AllocationPanel> {
  requireReceive(access)
  const receipt = await receiptRow(db, access, input.receiptId)
  const company = await companyOf(db, access.organizationId, receipt.entityId)
  requireCompanyAccess(access, company)
  if (receipt.reversedAt) throw receiptNotFound()
  const account = await accountRow(db, access.organizationId, receipt.accountId)
  const ledger = await companyLedger(db, access.organizationId, account.id, receipt.entityId)
  const mine = receiptAllocation(ledger, receipt.id)
  const own = appliedNow(ledger, receipt.id)
  const [line] = await loadLines(db, access.organizationId, idIn('l.id', [receipt.statementLineId]))
  return {
    receiptId: receipt.id,
    amount: receipt.amount,
    receivedOn: receipt.receivedOn,
    from: line ? shortAccount(line.bankName, line.last4) : '',
    entityName: company.name,
    accountName: account.name,
    unallocated: mine.unallocated,
    changing: own.applied.length > 0 || own.wht.length > 0,
    invoices: await openInvoicesFor(db, ledger, { id: receipt.id, amount: mine.unallocated }),
  }
}

export async function allocate(
  db: MoneyDb,
  access: Access,
  raw: AllocateInput,
): Promise<{ ok: boolean }> {
  requireReceive(access)
  const input = allocateSchema.parse(raw)
  const found = await receiptRow(db, access, input.receiptId)
  const company = await companyOf(db, access.organizationId, found.entityId)
  requireCompanyAccess(access, company)
  const hotel = company.hotels.find((h) => h.id === found.propertyId)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'city_ledger_allocate', hash: hashOf(input) },
    async (tx) => {
      const held = await holdBookingHotel(tx, access, hotel?.id ?? found.propertyId)
      const account = await lockAccount(tx, access.organizationId, found.accountId)
      if (account.archivedAt) throw accountArchived(account.name)
      const [receipt] = await tx
        .select()
        .from(cityLedgerReceipts)
        .where(eq(cityLedgerReceipts.id, found.id))
        .for('update')
      if (!receipt) throw receiptNotFound()
      if (receipt.reversedAt) {
        throw receiptReversed(receipt.reversedByName, receipt.reversedAt, held.timeZone)
      }
      const ledger = await companyLedger(tx, access.organizationId, account.id, receipt.entityId)
      const before = appliedNow(ledger, receipt.id)
      const reason = input.reason?.trim() || null
      const change = await writeAllocation(tx, access, {
        receipt,
        ledger,
        rows: input.allocations,
        businessDate: held.businessDate,
        atReceive: false,
        reason,
        now: new Date(),
      })
      await auditAllocation(tx, access, {
        receipt,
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
