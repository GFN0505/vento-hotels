// Mark filed and Unfile (spec: "Return states", "Months before go-live"). Filing needs `tax.remit`,
// the PIN, the month over (the company's latest business date after its end), the tax mapped and,
// for a month Vento has lines for, every rule the month used verified. It stores the figures as they
// are (and the tax-line sums beside them), the company's latest business date as the filing date,
// who filed and an optional reference. A month before go-live asks for the amount from the old
// system, at most the payable account's opening balance less earlier pre-go-live returns. Unfiling
// needs a reason and no payment; it stamps the row once, and a later filing is a new row.
import {
  dec,
  type FileReturnInput,
  fileReturnSchema,
  isPayrollKind,
  monthLastDay,
  parseReturnKey,
  type TaxFigures,
  toAmount,
  type UnfileReturnInput,
  unfileReturnSchema,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { taxReturns } from '../db/schema/tax-returns.ts'
import { hashOf, inMoneyTransaction, type MoneyDb } from '../folios/context.ts'
import { idempotencyConflict } from '../folios/errors.ts'
import { holdLedger } from '../ledger/context.ts'
import type { Access } from '../tenancy/access.ts'
import { auditPlace, loadTaxCompany, requireTaxRemit } from './context.ts'
import {
  aboveCap,
  alreadyFiled,
  amountRequired,
  fromPayroll,
  hasPayments,
  manyAccounts,
  monthNotOver,
  notMapped,
  returnNotFound,
  ruleToVerify,
} from './errors.ts'
import { oneCard, preGoLiveCap } from './month.ts'
import { checkPin } from './pin.ts'

export async function fileReturn(db: MoneyDb, access: Access, raw: FileReturnInput) {
  requireTaxRemit(access)
  const input = fileReturnSchema.parse(raw)
  const parsed = parseReturnKey(input.key)
  if (!parsed) throw returnNotFound()
  // Payroll remittances are written by the approved run (Stage 5 brick 13), never filed here.
  if (isPayrollKind(parsed.kind)) throw fromPayroll()
  const [replay] = await db
    .select()
    .from(taxReturns)
    .where(
      and(
        eq(taxReturns.organizationId, access.organizationId),
        eq(taxReturns.idempotencyKey, input.idempotencyKey),
      ),
    )
  if (replay) {
    // The same key for another return is a different request, never a replay.
    const same =
      replay.entityId === input.entityId &&
      replay.month === input.month &&
      replay.kind === parsed.kind &&
      replay.scope === parsed.scope
    if (!same) throw idempotencyConflict()
    return { ok: true }
  }
  const company = await loadTaxCompany(db, access, input.entityId)
  await checkPin(db, access, company, input.pin)
  try {
    await db.transaction(async (tx) => {
      // The company's ledger lock: no journal posts while the figures are read and stored.
      await holdLedger(tx, company.id)
      const card = await oneCard(tx, access, company, input.key, input.month)
      if (card.filed) throw alreadyFiled(card.filed.byName)
      if (card.live$.notMapped || !card.live$.accountId) {
        throw notMapped(card.live$.notMapped ?? 'Map the tax to an account first.')
      }
      if (card.live$.manyAccounts) throw manyAccounts(card.label, card.live$.manyAccounts)
      if (company.latestDate <= monthLastDay(input.month)) throw monthNotOver(input.month)
      const toVerify = card.blockers[0]
      if (toVerify) throw ruleToVerify(toVerify)
      let figures: TaxFigures = card.live
      if (card.live.preGoLive) {
        if (!input.amount) throw amountRequired()
        const amount = toAmount(input.amount)
        if (!dec(amount).greaterThan(0)) throw amountRequired()
        const cap = await preGoLiveCap(tx, company.id, card.live$.accountId)
        if (dec(amount).greaterThan(cap)) throw aboveCap(cap)
        figures = {
          output: amount,
          input: parsed.kind === 'vat' ? '0.00' : null,
          net: amount,
          toPay: amount,
          check: null,
          preGoLive: true,
        }
      }
      const reference = input.reference?.trim() || null
      const [row] = await tx
        .insert(taxReturns)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          kind: parsed.kind,
          scope: parsed.scope,
          month: input.month,
          accountId: card.live$.accountId,
          toPay: figures.toPay,
          figures,
          preGoLive: figures.preGoLive,
          reference,
          filedOn: company.latestDate,
          filedByMemberId: access.memberId,
          filedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: taxReturns.id })
      await recordAudit(tx, access, {
        action: 'tax_return.filed',
        entityType: 'tax_return',
        entityId: row?.id ?? null,
        ...auditPlace(company),
        after: {
          companyName: company.name,
          return: card.label,
          month: input.month,
          figures,
          reference,
          filedOn: company.latestDate,
          account: card.account,
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const card = await oneCard(db, access, company, input.key, input.month)
      if (card.filed) throw alreadyFiled(card.filed.byName)
    }
    throw error
  }
  return { ok: true }
}

export async function unfileReturn(db: MoneyDb, access: Access, raw: UnfileReturnInput) {
  requireTaxRemit(access)
  const input = unfileReturnSchema.parse(raw)
  const reason = input.reason.trim()
  const [peek] = await db
    .select()
    .from(taxReturns)
    .where(
      and(eq(taxReturns.id, input.returnId), eq(taxReturns.organizationId, access.organizationId)),
    )
  if (!peek) throw returnNotFound()
  const company = await loadTaxCompany(db, access, peek.entityId)
  if (isPayrollKind(peek.kind)) throw fromPayroll()
  const hotel = company.hotels[0]
  if (!hotel) throw returnNotFound()
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'tax_unfile', hash: hashOf(input) },
    async (tx) => {
      await holdLedger(tx, company.id)
      const [row] = await tx
        .select()
        .from(taxReturns)
        .where(eq(taxReturns.id, peek.id))
        .for('update')
      if (!row || row.unfiledAt) throw returnNotFound()
      const live = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from tax_remittances where return_id = ${row.id}::uuid
          and reversed_at is null`)
      if ((live.rows[0]?.n ?? 0) > 0) throw hasPayments()
      await tx
        .update(taxReturns)
        .set({
          unfiledAt: new Date(),
          unfiledByMemberId: access.memberId,
          unfiledByName: access.userName,
          unfileReason: reason,
        })
        .where(eq(taxReturns.id, row.id))
      await recordAudit(tx, access, {
        action: 'tax_return.unfiled',
        entityType: 'tax_return',
        entityId: row.id,
        ...auditPlace(company),
        reason,
        before: { figures: row.figures, filedByName: row.filedByName, filedOn: row.filedOn },
        after: { companyName: company.name, kind: row.kind, scope: row.scope, month: row.month },
      })
      return { propertyId: hotel.id, result: { ok: true } }
    },
  )
}
