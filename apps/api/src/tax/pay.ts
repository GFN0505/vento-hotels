// Record payment and Reverse payment (spec: "Record payment", "Reverse payment"). A payment on a
// filed return: above zero and at most what is still to pay, dated not after the company's latest
// business date nor in a locked month (the ledger's own checks), from one of the company's naira bank
// accounts, with a receipt number and optionally the receipt file (an image or PDF, private bucket).
// It posts a journal, source `tax_remittance`, dated the date paid: Dr the return's payable account,
// Cr the bank's ledger account. Idempotent by key. Reversing needs a reason, the payment not matched
// to a bank line and its month open: a reversing journal dated the date paid; the return goes back
// to filed.

import { createHash } from 'node:crypto'
import {
  dec,
  formatMoney,
  ID_DOCUMENT_MAX_BYTES,
  monthFirstDay,
  newId,
  type RecordTaxPaymentInput,
  type ReverseTaxPaymentInput,
  recordTaxPaymentSchema,
  returnLabel,
  reverseTaxPaymentSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { taxRemittances, taxReturns } from '../db/schema/tax-returns.ts'
import { hashOf, inMoneyTransaction } from '../folios/context.ts'
import { holdLedger } from '../ledger/context.ts'
import { companyBank } from '../payables/context.ts'
import { postDocument, reverseDocument } from '../payables/post.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { inspectImage } from '../storage/image.ts'
import { isPdf, stripJpegMetadata } from '../storage/jpeg-strip.ts'
import type { Access } from '../tenancy/access.ts'
import { auditPlace, loadTaxCompany, requireTaxRead, requireTaxRemit, type Tx } from './context.ts'
import {
  moreThanLeft,
  noBank,
  notFiled,
  nothingToPay,
  paidBeforeMonth,
  paymentMatched,
  paymentNotFound,
  paymentReversed,
  receiptFile,
  receiptNotFound,
  returnNotFound,
  storageOff,
} from './errors.ts'
import { checkPin } from './pin.ts'

type Deps = { db: Database; privateStorage?: StorageProvider | undefined }

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const RECEIPT_LINK_SECONDS = 60
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
}

// The file as stored: its real type from the bytes and, for a JPEG, without metadata.
export function checkReceiptFile(bytes: Uint8Array): { type: string; bytes: Uint8Array } {
  if (bytes.byteLength > ID_DOCUMENT_MAX_BYTES) throw receiptFile('Use a file under 5 MB.')
  if (isPdf(bytes)) return { type: 'application/pdf', bytes }
  const image = inspectImage(bytes)
  if (image?.type === 'image/png') return { type: image.type, bytes }
  if (image?.type === 'image/jpeg') {
    const clean = stripJpegMetadata(bytes)
    if (clean) return { type: image.type, bytes: clean }
  }
  throw receiptFile('Use a photo (JPEG or PNG) or a PDF of the receipt.')
}

async function lockReturn(tx: Tx, organizationId: string, returnId: string) {
  const [row] = await tx
    .select()
    .from(taxReturns)
    .where(and(eq(taxReturns.id, returnId), eq(taxReturns.organizationId, organizationId)))
    .for('update')
  return row ?? null
}

async function paidOn(tx: Tx, returnId: string): Promise<string> {
  const [row] = (
    await tx.execute<{ paid: string | null }>(sql`
    select sum(amount)::text as paid from tax_remittances where return_id = ${returnId}::uuid
      and reversed_at is null`)
  ).rows
  return toAmount(row?.paid ?? '0')
}

export async function recordPayment(deps: Deps, access: Access, raw: RecordTaxPaymentInput) {
  requireTaxRemit(access)
  const input = recordTaxPaymentSchema.parse(raw)
  const [peek] = await deps.db
    .select()
    .from(taxReturns)
    .where(
      and(eq(taxReturns.id, input.returnId), eq(taxReturns.organizationId, access.organizationId)),
    )
  if (!peek) throw returnNotFound()
  const company = await loadTaxCompany(deps.db, access, peek.entityId)
  const hotel = company.hotels[0]
  if (!hotel) throw returnNotFound()
  const banks = await deps.db.execute<{ n: number }>(sql`
    select count(*)::int as n from bank_accounts where entity_id = ${company.id}::uuid
      and organization_id = ${access.organizationId}::uuid and currency = 'NGN'
      and archived_at is null`)
  if ((banks.rows[0]?.n ?? 0) === 0) throw noBank()
  await checkPin(deps.db, access, company, input.pin)
  const file = input.receipt ? checkReceiptFile(Buffer.from(input.receipt.data, 'base64')) : null
  if (file && !deps.privateStorage) throw storageOff()
  // The file's fingerprint is part of the request: the same key with another file is a conflict.
  const fileHash = file ? createHash('sha256').update(file.bytes).digest('hex') : null
  const { pin: _pin, receipt: _receipt, ...hashed } = input
  const hash = hashOf({ ...hashed, fileHash })
  // A replay (or a conflicting reuse) of a recorded payment's key uploads nothing: the money
  // transaction answers it from what was stored.
  const [already] = await deps.db
    .select({ id: taxRemittances.id })
    .from(taxRemittances)
    .where(
      and(
        eq(taxRemittances.organizationId, access.organizationId),
        eq(taxRemittances.idempotencyKey, input.idempotencyKey),
      ),
    )
  // A fresh object key per attempt (ids only), stored on the row inside the transaction, so no
  // attempt can overwrite another's file; removed again if this attempt's row isn't the one kept.
  const receiptKey =
    file && !already
      ? `tax-receipts/${access.organizationId}/${company.id}/${newId()}.${EXTENSIONS[file.type]}`
      : null
  if (file && receiptKey) await deps.privateStorage?.put(receiptKey, file.bytes, file.type)
  let result: { journalNumber: string }
  try {
    result = await inMoneyTransaction(
      deps.db,
      access,
      { key: input.idempotencyKey, kind: 'tax_payment', hash },
      async (tx) => {
        await holdLedger(tx, company.id)
        const row = await lockReturn(tx, access.organizationId, peek.id)
        if (!row || row.unfiledAt) throw notFiled()
        if (dec(row.toPay).isZero()) throw nothingToPay()
        if (input.paidOn < monthFirstDay(row.month)) throw paidBeforeMonth(row.month)
        const left = toAmount(dec(row.toPay).minus(await paidOn(tx, row.id)))
        const amount = toAmount(input.amount)
        if (dec(amount).greaterThan(left)) throw moreThanLeft(left)
        const bank = await companyBank(tx, access, company.id, input.bankAccountId)
        const label = returnLabel(row.kind, row.scope)
        const memo = `${label} · ${row.month} · receipt ${input.receiptNumber}`.slice(0, 200)
        const journal = await postDocument(tx, access, company, {
          date: input.paidOn,
          source: 'tax_remittance',
          memo,
          lines: [
            {
              accountId: row.accountId,
              propertyId: null,
              department: null,
              debit: amount,
              credit: '0.00',
              memo,
            },
            {
              accountId: bank.ledgerAccountId,
              propertyId: null,
              department: null,
              debit: '0.00',
              credit: amount,
              memo,
            },
          ],
          idempotencyKey: newId(),
        })
        const [made] = await tx
          .insert(taxRemittances)
          .values({
            organizationId: access.organizationId,
            entityId: company.id,
            returnId: row.id,
            amount,
            paidOn: input.paidOn,
            bankAccountId: bank.id,
            receiptNumber: input.receiptNumber.trim(),
            receiptKey,
            receiptContentType: file?.type ?? null,
            journalId: journal.id,
            byMemberId: access.memberId,
            byName: access.userName,
            idempotencyKey: input.idempotencyKey,
          })
          .returning({ id: taxRemittances.id })
        await recordAudit(tx, access, {
          action: 'tax_remittance.recorded',
          entityType: 'tax_return',
          entityId: row.id,
          ...auditPlace(company),
          after: {
            remittanceId: made?.id ?? null,
            companyName: company.name,
            return: label,
            month: row.month,
            amount,
            paidOn: input.paidOn,
            bank: bank.label,
            receiptNumber: input.receiptNumber.trim(),
            receiptFile: receiptKey !== null,
            journal: journal.number,
            words: `${naira(amount)} of ${naira(left)} still to pay`,
          },
        })
        return { propertyId: hotel.id, result: { journalNumber: journal.number } }
      },
    )
  } catch (error) {
    if (receiptKey) await deps.privateStorage?.delete(receiptKey).catch(() => undefined)
    throw error
  }
  // Two attempts racing on one key: the one whose row was kept owns its file; drop the other.
  if (receiptKey) {
    const [kept] = await deps.db
      .select({ receiptKey: taxRemittances.receiptKey })
      .from(taxRemittances)
      .where(
        and(
          eq(taxRemittances.organizationId, access.organizationId),
          eq(taxRemittances.idempotencyKey, input.idempotencyKey),
        ),
      )
    if (kept?.receiptKey !== receiptKey) {
      await deps.privateStorage?.delete(receiptKey).catch(() => undefined)
    }
  }
  return result
}

export async function reversePayment(db: Database, access: Access, raw: ReverseTaxPaymentInput) {
  requireTaxRemit(access)
  const input = reverseTaxPaymentSchema.parse(raw)
  const reason = input.reason.trim()
  const [peek] = await db
    .select()
    .from(taxRemittances)
    .where(
      and(
        eq(taxRemittances.id, input.paymentId),
        eq(taxRemittances.organizationId, access.organizationId),
      ),
    )
  if (!peek) throw paymentNotFound()
  const company = await loadTaxCompany(db, access, peek.entityId)
  const hotel = company.hotels[0]
  if (!hotel) throw paymentNotFound()
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'tax_reverse', hash: hashOf(input) },
    async (tx) => {
      await holdLedger(tx, company.id)
      const [row] = await tx
        .select()
        .from(taxRemittances)
        .where(eq(taxRemittances.id, peek.id))
        .for('update')
      if (!row) throw paymentNotFound()
      if (row.reversedAt) throw paymentReversed()
      const matched = await tx.execute<{ id: string }>(sql`
        select id from bank_line_links where tax_remittance_id = ${row.id}::uuid
          and released_at is null limit 1`)
      if (matched.rows[0]) throw paymentMatched()
      const reversal = await reverseDocument(tx, access, company, {
        journalId: row.journalId,
        date: row.paidOn,
        reason,
        idempotencyKey: newId(),
      })
      await tx
        .update(taxRemittances)
        .set({
          reversedAt: new Date(),
          reversedByMemberId: access.memberId,
          reversedByName: access.userName,
          reverseReason: reason,
          reversalJournalId: reversal.id,
        })
        .where(eq(taxRemittances.id, row.id))
      await recordAudit(tx, access, {
        action: 'tax_remittance.reversed',
        entityType: 'tax_return',
        entityId: row.returnId,
        ...auditPlace(company),
        reason,
        before: { remittanceId: row.id, amount: row.amount, paidOn: row.paidOn },
        after: {
          companyName: company.name,
          amount: row.amount,
          receiptNumber: row.receiptNumber,
          reversal: reversal.number,
        },
      })
      return { propertyId: hotel.id, result: { ok: true } }
    },
  )
}

// A short link to a payment's receipt file, for whoever may read the company's returns.
export async function receiptLink(deps: Deps, access: Access, paymentId: string) {
  requireTaxRead(access)
  const [row] = await deps.db
    .select()
    .from(taxRemittances)
    .where(
      and(
        eq(taxRemittances.id, paymentId),
        eq(taxRemittances.organizationId, access.organizationId),
      ),
    )
  if (!row) throw paymentNotFound()
  await loadTaxCompany(deps.db, access, row.entityId)
  if (!row.receiptKey || !row.receiptContentType) throw receiptNotFound()
  if (!deps.privateStorage) throw storageOff()
  const url = await deps.privateStorage.signedDownload(row.receiptKey, RECEIPT_LINK_SECONDS, {
    contentType: row.receiptContentType,
    disposition: 'inline',
  })
  return { url, contentType: row.receiptContentType, expiresInSeconds: RECEIPT_LINK_SECONDS }
}
