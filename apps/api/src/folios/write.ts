// Writing postings: a charge with its stored tax lines (net + lines + rounding = gross, from the
// shared `taxLines`), and a reversal that copies its original's lines negated, never recomputed.
// Every posting carries the hotel's business date when it was written (non-negotiable 6).
import {
  type ChargeCode,
  chargeOf,
  dec,
  newId,
  type PostingSource,
  type ReversalKind,
  type TaxBreakdown,
  toAmount,
} from '@vento/shared'
import { asc, eq } from 'drizzle-orm'
import { folioPostings, postingTaxLines } from '../db/schema/folios.ts'
import type { Access } from '../tenancy/access.ts'
import type { Tx } from './context.ts'

export type PostingRow = typeof folioPostings.$inferSelect
type Where = { propertyId: string; businessDate: string }
type Who = Pick<Access, 'organizationId' | 'memberId' | 'userName' | 'deviceId'>

const negate = (value: string) => toAmount(dec(value).negated())

export async function writeCharge(
  tx: Tx,
  who: Who,
  where: Where,
  charge: {
    id?: string
    folioId: string
    code: ChargeCode
    breakdown: TaxBreakdown
    qty?: number | null
    unitGross?: string | null
    description?: string | null
    reference?: string | null
    source: PostingSource
    serviceDate?: string | null
    stayNightId?: string | null
    penaltyId?: string | null
  },
): Promise<PostingRow> {
  const definition = chargeOf(charge.code)
  const id = charge.id ?? newId()
  const [row] = await tx
    .insert(folioPostings)
    .values({
      id,
      organizationId: who.organizationId,
      propertyId: where.propertyId,
      folioId: charge.folioId,
      kind: 'charge',
      chargeCode: charge.code,
      department: definition.department,
      taxCategory: charge.breakdown.category,
      description: charge.description ?? null,
      qty: charge.qty ?? null,
      unitGross: charge.unitGross ?? null,
      gross: charge.breakdown.gross,
      net: charge.breakdown.net,
      rounding: charge.breakdown.rounding,
      businessDate: where.businessDate,
      serviceDate: charge.serviceDate ?? null,
      stayNightId: charge.stayNightId ?? null,
      penaltyId: charge.penaltyId ?? null,
      reference: charge.reference ?? null,
      source: charge.source,
      // None for a guest cancelling on the booking site (decision 0056); the table allows it for a
      // penalty only.
      byMemberId: who.memberId || null,
      byName: who.userName,
      deviceId: who.deviceId,
    })
    .returning()
  if (charge.breakdown.lines.length) {
    await tx.insert(postingTaxLines).values(
      charge.breakdown.lines.map((line, position) => ({
        organizationId: who.organizationId,
        propertyId: where.propertyId,
        postingId: id,
        taxId: line.taxId,
        taxRateId: line.rateId,
        kind: line.kind,
        name: line.name,
        ratePercent: line.ratePercent,
        base: line.base,
        amount: line.amount,
        position,
      })),
    )
  }
  if (!row) throw new Error('posting not written')
  return row
}

export async function linesOf(db: Pick<Tx, 'select'>, postingId: string) {
  return db
    .select()
    .from(postingTaxLines)
    .where(eq(postingTaxLines.postingId, postingId))
    .orderBy(asc(postingTaxLines.position))
}

// A payment or refund's posting: no tax, the folio's side of the payment row.
export async function writePaymentPosting(
  tx: Tx,
  who: Who,
  where: Where,
  payment: {
    folioId: string
    paymentId: string
    kind: 'payment' | 'refund'
    // Signed: negative for money in, positive for a refund.
    gross: string
    description: string
    reference: string | null
    reason?: string | null
    approvalId?: string | null
  },
): Promise<PostingRow> {
  const [row] = await tx
    .insert(folioPostings)
    .values({
      organizationId: who.organizationId,
      propertyId: where.propertyId,
      folioId: payment.folioId,
      kind: payment.kind,
      description: payment.description,
      gross: payment.gross,
      net: payment.gross,
      businessDate: where.businessDate,
      paymentId: payment.paymentId,
      reference: payment.reference,
      reason: payment.reason ?? null,
      approvalId: payment.approvalId ?? null,
      source: 'payment',
      // No person for a booking site payment (Stage 4 brick 2): "Booking site" by name.
      byMemberId: who.memberId || null,
      byName: who.userName,
      deviceId: who.deviceId,
    })
    .returning()
  if (!row) throw new Error('posting not written')
  return row
}

// The reversal of a posting on the current business date: the negative of its amounts, its tax
// lines copied negated, linked by `reversesId` (unique: a posting is reversed once). A move then
// writes the copy on the target folio with `writeMovedCopy`.
export async function writeReversal(
  tx: Tx,
  who: Who,
  where: Where,
  original: PostingRow,
  reversal: {
    kind: ReversalKind
    reason: string
    approvalId?: string | null
    paymentId?: string | null
  },
): Promise<PostingRow> {
  const id = newId()
  const [row] = await tx
    .insert(folioPostings)
    .values({
      id,
      organizationId: who.organizationId,
      propertyId: where.propertyId,
      folioId: original.folioId,
      kind: 'reversal',
      chargeCode: original.chargeCode,
      department: original.department,
      taxCategory: original.taxCategory,
      description: original.description,
      qty: original.qty,
      unitGross: original.unitGross,
      gross: negate(original.gross),
      net: negate(original.net),
      rounding: negate(original.rounding),
      businessDate: where.businessDate,
      serviceDate: original.serviceDate,
      stayNightId: original.stayNightId,
      penaltyId: original.penaltyId,
      paymentId: reversal.paymentId ?? null,
      reversesId: original.id,
      reversalKind: reversal.kind,
      reason: reversal.reason,
      reference: original.reference,
      source: original.source,
      byMemberId: who.memberId,
      byName: who.userName,
      deviceId: who.deviceId,
      approvalId: reversal.approvalId ?? null,
    })
    .returning()
  await copyLines(tx, who, where.propertyId, original.id, id, true)
  if (!row) throw new Error('reversal not written')
  return row
}

async function copyLines(
  tx: Tx,
  who: Who,
  propertyId: string,
  fromId: string,
  toId: string,
  negated: boolean,
) {
  const lines = await linesOf(tx, fromId)
  if (lines.length === 0) return
  await tx.insert(postingTaxLines).values(
    lines.map((line) => ({
      organizationId: who.organizationId,
      propertyId,
      postingId: toId,
      taxId: line.taxId,
      taxRateId: line.taxRateId,
      kind: line.kind,
      name: line.name,
      ratePercent: line.ratePercent,
      base: negated ? negate(line.base) : line.base,
      amount: negated ? negate(line.amount) : line.amount,
      position: line.position,
    })),
  )
}

// The moved posting on its new folio: the same line and tax lines, the move's business date.
export async function writeMovedCopy(
  tx: Tx,
  who: Who,
  where: Where,
  original: PostingRow,
  toFolioId: string,
  reason: string,
): Promise<PostingRow> {
  const id = newId()
  const [row] = await tx
    .insert(folioPostings)
    .values({
      ...original,
      id,
      folioId: toFolioId,
      businessDate: where.businessDate,
      movedFromId: original.id,
      reversesId: null,
      reversalKind: null,
      reason,
      byMemberId: who.memberId,
      byName: who.userName,
      deviceId: who.deviceId,
      approvalId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning()
  await copyLines(tx, who, where.propertyId, original.id, id, false)
  if (!row) throw new Error('copy not written')
  return row
}
