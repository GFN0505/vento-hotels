// The dated rules a return reads (spec: "Due dates", "Mark filed"; decision 0005): the due day in
// force for its kind and scope (the group's own rule, else Vento's template, To verify until someone
// records the source), and the statutory rules the month used, which must be verified before filing
// (the VAT or state tax rates in force in the month; the WHT rules of the month's payments).

import { ORPCError } from '@orpc/server'
import {
  calendarDateIn,
  dec,
  dueDateOf,
  monthFirstDay,
  monthLastDay,
  NRS,
  PAYEE_TYPE_LABELS,
  type PayeeType,
  type TaxReturnKind,
  taxDueWords,
  type VerifyDueRuleInput,
  type VerifyWhtRuleInput,
  verifyDueRuleSchema,
  verifyWhtRuleSchema,
  WHT_CATEGORY_LABELS,
  type WhtCategory,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { whtRules } from '../db/schema/payables.ts'
import { taxDueRules, taxDueRuleTemplates } from '../db/schema/tax-returns.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import type { Reader } from './context.ts'
import { personalSignIn, ruleNotFound } from './errors.ts'

export type Due = {
  date: string
  toVerify: boolean
  ruleId: string
  template: boolean
  words: string
}

// VAT and WHT to NRS have no state; consumption tax and WHT to a state IRS name it.
const stateOfScope = (kind: TaxReturnKind, scope: string) =>
  kind === 'vat' || scope === NRS ? null : scope

export async function dueFor(
  db: Reader,
  organizationId: string,
  kind: TaxReturnKind,
  scope: string,
  month: string,
): Promise<Due | null> {
  const state = stateOfScope(kind, scope)
  const last = monthLastDay(month)
  const rows = await db.execute<{
    id: string
    day: number
    effective_from: string
    verified: boolean
    template: boolean
  }>(sql`
    select * from (
      select id, day, effective_from::text, verified_on is not null as verified, false as template
      from tax_due_rules where organization_id = ${organizationId}::uuid and kind = ${kind}
        and coalesce(state_code, '') = ${state ?? ''} and effective_from <= ${last}::date
      union all
      select id, day, effective_from::text, false, true from tax_due_rule_templates
      where kind = ${kind} and coalesce(state_code, '') = ${state ?? ''}
        and effective_from <= ${last}::date
    ) r order by effective_from desc, template limit 1`)
  const rule = rows.rows[0]
  if (!rule) return null
  const date = dueDateOf(month, Number(rule.day))
  return {
    date,
    toVerify: !rule.verified,
    ruleId: rule.id,
    template: rule.template,
    words: taxDueWords(date, !rule.verified),
  }
}

// Vento's own words aren't a legal source: "Vento default …" or anything ending "to verify".
const PLACEHOLDER_SOURCE = /^(vento default.*|.*\bto verify\.?)$/i

const sourceRequired = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Name the act, law or notice and its section, not the Vento default.',
    data: { code: 'SOURCE_REQUIRED', field: 'source' },
  })

// Verify a due-day rule the way tax rates are verified: who, today's date and the legal source. A
// template is copied into the group's rules, verified.
export async function verifyDueRule(
  db: Database,
  access: Access,
  raw: VerifyDueRuleInput,
): Promise<{ ok: boolean }> {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'finance.setup')) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Only finance or the owner can verify due dates. Ask your finance team.',
    })
  }
  const input = verifyDueRuleSchema.parse(raw)
  if (PLACEHOLDER_SOURCE.test(input.source.trim())) throw sourceRequired()
  const today = calendarDateIn('Africa/Lagos')
  return db.transaction(async (tx) => {
    const [own] = await tx
      .select()
      .from(taxDueRules)
      .where(
        and(
          eq(taxDueRules.id, input.ruleId),
          eq(taxDueRules.organizationId, access.organizationId),
        ),
      )
      .for('update')
    let rule = own
    if (!rule) {
      const [template] = await tx
        .select()
        .from(taxDueRuleTemplates)
        .where(eq(taxDueRuleTemplates.id, input.ruleId))
      if (!template) throw ruleNotFound()
      // Copied once: a second verify of the same template finds the group's copy.
      const [copied] = await tx
        .insert(taxDueRules)
        .values({
          organizationId: access.organizationId,
          kind: template.kind,
          stateCode: template.stateCode,
          day: template.day,
          effectiveFrom: template.effectiveFrom,
          source: template.source,
        })
        .onConflictDoNothing()
        .returning()
      rule =
        copied ??
        (
          await tx
            .select()
            .from(taxDueRules)
            .where(
              and(
                eq(taxDueRules.organizationId, access.organizationId),
                eq(taxDueRules.kind, template.kind),
                sql`coalesce(${taxDueRules.stateCode}, '') = ${template.stateCode ?? ''}`,
                eq(taxDueRules.effectiveFrom, template.effectiveFrom),
              ),
            )
        )[0]
    }
    if (!rule) throw ruleNotFound()
    if (rule.verifiedOn) return { ok: true }
    await tx
      .update(taxDueRules)
      .set({
        verifiedOn: today,
        verifiedByMemberId: access.memberId,
        verifiedByName: access.userName,
        verifiedSource: input.source.trim(),
      })
      .where(eq(taxDueRules.id, rule.id))
    await recordAudit(tx, access, {
      action: 'tax_due_rule.verified',
      entityType: 'tax_due_rule',
      entityId: rule.id,
      before: { source: rule.source, verifiedByName: null },
      after: {
        kind: rule.kind,
        stateCode: rule.stateCode,
        day: rule.day,
        effectiveFrom: rule.effectiveFrom,
        source: input.source.trim(),
        verifiedOn: today,
      },
    })
    return { ok: true }
  })
}

// Verify one of the group's WHT rules (Stage 5 brick 8 review): who, today's date and the legal
// source, as due days. Reached from a WHT card's "Verify the WHT rule…" line. The rate itself is
// unchanged; a wrong rate is changed by a new dated rule, not here.
export async function verifyWhtRule(
  db: Database,
  access: Access,
  raw: VerifyWhtRuleInput,
): Promise<{ ok: boolean }> {
  requireFeature(access, 'finance')
  if (access.deviceId) throw personalSignIn()
  if (!can(access, 'finance.setup')) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Only finance or the owner can verify WHT rules. Ask your finance team.',
    })
  }
  const input = verifyWhtRuleSchema.parse(raw)
  const source = input.source.trim()
  if (PLACEHOLDER_SOURCE.test(source)) throw sourceRequired()
  const today = calendarDateIn('Africa/Lagos')
  return db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(whtRules)
      .where(and(eq(whtRules.id, input.ruleId), eq(whtRules.organizationId, access.organizationId)))
      .for('update')
    if (!rule) throw ruleNotFound()
    if (rule.verifiedOn) return { ok: true }
    await tx
      .update(whtRules)
      .set({ verifiedOn: today, verifiedByName: access.userName, verifiedSource: source })
      .where(eq(whtRules.id, rule.id))
    await recordAudit(tx, access, {
      action: 'wht_rule.verified',
      entityType: 'wht_rule',
      entityId: rule.id,
      before: { source: rule.source, verifiedByName: null },
      after: {
        category: rule.category,
        payeeType: rule.payeeType,
        ratePercent: rule.ratePercent,
        rateWithoutTin: rule.rateWithoutTin,
        authority: rule.authority,
        effectiveFrom: rule.effectiveFrom,
        source,
        verifiedOn: today,
      },
    })
    return { ok: true }
  })
}

// "VAT 7.5%": a rate version's words.
const rateWords = (name: string, rate: string) => `${name} ${dec(rate).toString()}%`

// The rate versions of these taxes in force at some point in the month that nobody has verified,
// as "Verify VAT 7.5% in Settings › Taxes first."
export async function unverifiedRates(
  db: Reader,
  taxIds: readonly string[],
  month: string,
): Promise<string[]> {
  if (taxIds.length === 0) return []
  const rows = await db.execute<{
    tax_id: string
    name: string
    rate: string | null
    stop: boolean
    effective_from: string
    verified: boolean
  }>(sql`
    select r.tax_id, t.name, r.rate_percent::text as rate, r.stop, r.effective_from::text,
      r.verified_on is not null as verified
    from tax_rates r join taxes t on t.id = r.tax_id
    where r.tax_id in (${sql.join(
      taxIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) and r.cancelled_at is null and r.effective_from <= ${monthLastDay(month)}::date
    order by r.tax_id, r.effective_from`)
  const first = monthFirstDay(month)
  const out: string[] = []
  for (const taxId of taxIds) {
    const versions = rows.rows.filter((r) => r.tax_id === taxId)
    // In force in the month: the one in force on its first day, and any starting within it.
    const before = versions.filter((v) => v.effective_from <= first).at(-1)
    const inMonth = versions.filter((v) => v.effective_from > first)
    for (const v of [...(before ? [before] : []), ...inMonth]) {
      if (!v.stop && v.rate && !v.verified) {
        out.push(`Verify ${rateWords(v.name, v.rate)} in Settings › Taxes first.`)
      }
    }
  }
  return [...new Set(out)]
}

// The WHT rules behind the return's lines that nobody has verified.
export async function unverifiedWhtRules(
  db: Reader,
  ruleIds: readonly string[],
): Promise<{ ruleId: string; words: string }[]> {
  if (ruleIds.length === 0) return []
  const rows = await db.execute<{
    id: string
    category: WhtCategory
    payee_type: PayeeType
    rate: string
  }>(sql`
    select id, category, payee_type, rate_percent::text as rate from wht_rules
    where verified_on is null and id in (${sql.join(
      ruleIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) order by category, payee_type`)
  return rows.rows.map((r) => ({
    ruleId: r.id,
    words: `Verify the WHT rule for ${WHT_CATEGORY_LABELS[r.category].toLowerCase()} (${PAYEE_TYPE_LABELS[r.payee_type].toLowerCase()}, ${dec(r.rate).toString()}%) first.`,
  }))
}
