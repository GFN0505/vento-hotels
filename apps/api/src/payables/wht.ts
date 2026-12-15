// WHT at payment (spec: "Payment", "WHT rules"; plan ⚑ 5). The rates are dated configuration, never
// code: Vento's templates (seeded by migration, every value To verify) are copied into the group's
// own `wht_rules` the first time a payment needs one, where finance can confirm or date new ones.
// WHT = gross × the rate of the supplier's category and payee type in force on the payment date
// (the TIN-less rate when the supplier has no TIN), rounded once, half-up. To verify never blocks.
import { dec, type PayeeType, toAmount, type WhtCategory, whtOf } from '@vento/shared'
import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { whtRules, whtRuleTemplates } from '../db/schema/payables.ts'

export type WhtRule = {
  id: string
  rate: string
  withoutTin: boolean
  toVerify: boolean
}

export type WhtFigures = {
  rule: WhtRule | null
  category: WhtCategory
  wht: string
  net: string
}

// Copies the templates into the group's rules once (a template already copied is skipped).
export async function ensureWhtRules(
  db: Pick<Database, 'select' | 'insert'>,
  organizationId: string,
): Promise<void> {
  const [any] = await db
    .select({ id: whtRules.id })
    .from(whtRules)
    .where(eq(whtRules.organizationId, organizationId))
    .limit(1)
  if (any) return
  const templates = await db.select().from(whtRuleTemplates)
  if (templates.length === 0) return
  await db
    .insert(whtRules)
    .values(
      templates.map((t) => ({
        organizationId,
        category: t.category,
        payeeType: t.payeeType,
        ratePercent: t.ratePercent,
        rateWithoutTin: t.rateWithoutTin,
        effectiveFrom: t.effectiveFrom,
        effectiveTo: t.effectiveTo,
        source: t.source,
        authority: t.authority,
      })),
    )
    .onConflictDoNothing()
}

// The rule in force on `date` for the category and payee type; null for "No WHT" or none dated yet.
export async function ruleFor(
  db: Pick<Database, 'select' | 'insert'>,
  organizationId: string,
  supplier: { whtCategory: WhtCategory; payeeType: PayeeType; tin: string | null },
  date: string,
): Promise<WhtRule | null> {
  if (supplier.whtCategory === 'none') return null
  await ensureWhtRules(db, organizationId)
  const [row] = await db
    .select()
    .from(whtRules)
    .where(
      and(
        eq(whtRules.organizationId, organizationId),
        eq(whtRules.category, supplier.whtCategory),
        eq(whtRules.payeeType, supplier.payeeType),
        lte(whtRules.effectiveFrom, date),
        or(isNull(whtRules.effectiveTo), gt(whtRules.effectiveTo, date)),
      ),
    )
    .orderBy(desc(whtRules.effectiveFrom))
    .limit(1)
  if (!row) return null
  const withoutTin = !supplier.tin
  return {
    id: row.id,
    rate: dec(withoutTin ? row.rateWithoutTin : row.ratePercent).toString(),
    withoutTin,
    toVerify: row.verifiedOn === null,
  }
}

export function whtFigures(rule: WhtRule | null, category: WhtCategory, gross: string): WhtFigures {
  const wht = rule ? whtOf(gross, rule.rate) : '0.00'
  return { rule, category, wht, net: toAmount(dec(gross).minus(wht)) }
}

// Whether any rule the group uses (or would copy) is still To verify: for the report's note.
export async function anyToVerify(db: Pick<Database, 'select'>, organizationId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(whtRules)
    .where(and(eq(whtRules.organizationId, organizationId), isNull(whtRules.verifiedOn)))
  return (row?.n ?? 0) > 0
}
