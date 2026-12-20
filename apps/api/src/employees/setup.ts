// Settings › Payroll (spec: "Pay components", "Statutory pay rules"): the group's pay components and
// the statutory pay rules, both group-wide and kept by `payroll.setup`. Every group starts with
// Vento's defaults (Basic, Housing and Transport; the rules of PAYROLL_RULE_DEFAULTS, all To verify),
// written the first time either is needed, once. A new rule version keeps the old one; marking a
// version as checked records who, when and against what. Payroll (brick 13) refuses to approve while
// a rule in force is To verify; this brick only stores and shows them.
import {
  type AddPayrollRuleInput,
  addPayrollRuleSchema,
  calendarDateIn,
  DEFAULT_PAY_COMPONENTS,
  DEFAULT_TIME_ZONE,
  formatRateDate,
  PAYROLL_RULE_DEFAULTS,
  PAYROLL_RULE_KINDS,
  PAYROLL_RULE_VALUES,
  type PayComponent,
  type PayrollRule,
  type PayrollRuleKind,
  type PayrollRulesView,
  payrollRuleWords,
  updatePayComponentSchema,
  verifyPayrollRuleSchema,
} from '@vento/shared'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { payComponents, payrollRules } from '../db/schema/employees.ts'
import { type Access, can } from '../tenancy/access.ts'
import { type Db, type Reader, requireSetup, type Tx } from './context.ts'
import {
  componentFixed,
  componentNameTaken,
  componentNotFound,
  employeeChanged,
  ruleExists,
  ruleNotFound,
  ruleVerified,
} from './errors.ts'

type ComponentRow = typeof payComponents.$inferSelect
type RuleRow = typeof payrollRules.$inferSelect

// Vento's defaults for a group that has none yet, and a default for any rule kind added since the
// group started (the service charge share, brick 15); a race with another request inserts nothing
// twice.
export async function ensurePayrollSetup(db: Db, organizationId: string): Promise<void> {
  const found = await db.execute<{ components: boolean; kinds: string[] | null }>(sql`
    select
      exists (select 1 from pay_components where organization_id = ${organizationId}::uuid) as components,
      (select array_agg(distinct kind::text) from payroll_rules
        where organization_id = ${organizationId}::uuid) as kinds`)
  const any = found.rows[0]
  const kinds = new Set(any?.kinds ?? [])
  const missing = PAYROLL_RULE_DEFAULTS.filter((r) => !kinds.has(r.kind))
  if (any?.components && missing.length === 0) return
  await db.transaction(async (tx) => {
    if (!any?.components) {
      const made = await tx
        .insert(payComponents)
        .values(DEFAULT_PAY_COMPONENTS.map((c) => ({ organizationId, ...c })))
        .onConflictDoNothing()
        .returning()
      for (const c of made) {
        await recordSystemAudit(
          tx,
          organizationId,
          {
            action: 'pay_component.created',
            entityType: 'pay_component',
            entityId: c.id,
            after: { name: c.name, taxable: c.taxable, pensionable: c.pensionable, template: true },
          },
          'Vento',
        )
      }
    }
    if (missing.length) {
      const made = await tx
        .insert(payrollRules)
        .values(
          missing.map((r) => ({
            organizationId,
            kind: r.kind,
            effectiveFrom: r.effectiveFrom,
            values: r.values,
            source: r.source,
            addedByName: 'Vento',
          })),
        )
        .onConflictDoNothing()
        .returning()
      for (const r of made) {
        await recordSystemAudit(
          tx,
          organizationId,
          {
            action: 'payroll_rule.added',
            entityType: 'payroll_rule',
            entityId: r.id,
            after: {
              kind: r.kind,
              effectiveFrom: r.effectiveFrom,
              values: r.values,
              source: r.source,
              template: true,
            },
          },
          'Vento',
        )
      }
    }
  })
}

export const componentView = (c: ComponentRow): PayComponent => ({
  id: c.id,
  name: c.name,
  taxable: c.taxable,
  pensionable: c.pensionable,
  version: c.version,
})

export async function componentsOf(db: Reader, organizationId: string): Promise<ComponentRow[]> {
  return db
    .select()
    .from(payComponents)
    .where(eq(payComponents.organizationId, organizationId))
    .orderBy(asc(payComponents.createdAt), asc(payComponents.id))
}

function ruleView(rule: RuleRow, inForce: boolean): PayrollRule {
  return {
    id: rule.id,
    kind: rule.kind,
    state: rule.state,
    effectiveFrom: rule.effectiveFrom,
    values: rule.values,
    words: payrollRuleWords(rule.kind, rule.values),
    source: rule.source,
    addedByName: rule.addedByName,
    verified:
      rule.verifiedAt && rule.verifiedByName && rule.verifiedSource
        ? {
            byName: rule.verifiedByName,
            at: rule.verifiedAt.toISOString(),
            source: rule.verifiedSource,
          }
        : null,
    inForce,
  }
}

// The version in force today for each kind and state: the latest effective on or before today.
function inForceIds(rules: RuleRow[], today: string): Set<string> {
  const best = new Map<string, RuleRow>()
  for (const rule of rules) {
    if (rule.effectiveFrom > today) continue
    const key = `${rule.kind}|${rule.state ?? ''}`
    const current = best.get(key)
    if (!current || rule.effectiveFrom > current.effectiveFrom) best.set(key, rule)
  }
  return new Set([...best.values()].map((r) => r.id))
}

export async function payrollRulesView(db: Db, access: Access): Promise<PayrollRulesView> {
  requireSetup(access)
  await ensurePayrollSetup(db, access.organizationId)
  const [rules, components] = await Promise.all([
    db
      .select()
      .from(payrollRules)
      .where(eq(payrollRules.organizationId, access.organizationId))
      .orderBy(asc(payrollRules.kind), desc(payrollRules.effectiveFrom)),
    componentsOf(db, access.organizationId),
  ])
  const live = inForceIds(rules, calendarDateIn(DEFAULT_TIME_ZONE))
  return {
    // Leave minimums belong to Leave, behind Rosters & attendance (brick 16).
    kinds: PAYROLL_RULE_KINDS.filter(
      (kind) => kind !== 'leave_minimums' || access.features.includes('rosters_attendance'),
    ).map((kind) => ({
      kind,
      versions: rules.filter((r) => r.kind === kind).map((r) => ruleView(r, live.has(r.id))),
    })),
    components: components.map(componentView),
    can: { setup: can(access, 'payroll.setup') },
  }
}

async function ruleWithForce(tx: Tx, organizationId: string, rule: RuleRow) {
  const all = await tx
    .select()
    .from(payrollRules)
    .where(
      and(
        eq(payrollRules.organizationId, organizationId),
        eq(payrollRules.kind, rule.kind as PayrollRuleKind),
      ),
    )
  return ruleView(rule, inForceIds(all, calendarDateIn(DEFAULT_TIME_ZONE)).has(rule.id))
}

export async function addPayrollRule(
  db: Db,
  access: Access,
  raw: AddPayrollRuleInput,
): Promise<PayrollRule> {
  requireSetup(access)
  const input = addPayrollRuleSchema.parse(raw)
  const values = PAYROLL_RULE_VALUES[input.kind].parse(input.values) as Record<string, unknown>
  await ensurePayrollSetup(db, access.organizationId)
  try {
    return await db.transaction(async (tx) => {
      const [rule] = await tx
        .insert(payrollRules)
        .values({
          organizationId: access.organizationId,
          kind: input.kind,
          state: input.state ?? null,
          effectiveFrom: input.effectiveFrom,
          values,
          source: input.source,
          addedByName: access.userName,
        })
        .returning()
      if (!rule) throw ruleNotFound()
      await recordAudit(tx, access, {
        action: 'payroll_rule.added',
        entityType: 'payroll_rule',
        entityId: rule.id,
        after: {
          kind: rule.kind,
          state: rule.state,
          effectiveFrom: rule.effectiveFrom,
          values,
          source: rule.source,
        },
      })
      return ruleWithForce(tx, access.organizationId, rule)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw ruleExists(formatRateDate(input.effectiveFrom))
    throw error
  }
}

export async function verifyPayrollRule(
  db: Db,
  access: Access,
  raw: z.input<typeof verifyPayrollRuleSchema>,
): Promise<PayrollRule> {
  requireSetup(access)
  const input = verifyPayrollRuleSchema.parse(raw)
  return db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(payrollRules)
      .where(
        and(
          eq(payrollRules.id, input.ruleId),
          eq(payrollRules.organizationId, access.organizationId),
        ),
      )
      .for('update')
    if (!rule) throw ruleNotFound()
    if (rule.verifiedAt) throw ruleVerified()
    const at = new Date()
    const [saved] = await tx
      .update(payrollRules)
      .set({
        verifiedByMemberId: access.memberId,
        verifiedByName: access.userName,
        verifiedAt: at,
        verifiedSource: input.source,
        updatedAt: at,
      })
      .where(eq(payrollRules.id, rule.id))
      .returning()
    if (!saved) throw ruleNotFound()
    await recordAudit(tx, access, {
      action: 'payroll_rule.verified',
      entityType: 'payroll_rule',
      entityId: rule.id,
      before: { verified: false },
      after: {
        verified: true,
        kind: rule.kind,
        effectiveFrom: rule.effectiveFrom,
        source: input.source,
      },
    })
    return ruleWithForce(tx, access.organizationId, saved)
  })
}

export async function addPayComponent(
  db: Db,
  access: Access,
  input: { name: string; taxable: boolean; pensionable: boolean },
): Promise<PayComponent> {
  requireSetup(access)
  await ensurePayrollSetup(db, access.organizationId)
  const name = input.name.trim()
  try {
    return await db.transaction(async (tx) => {
      const [made] = await tx
        .insert(payComponents)
        .values({ organizationId: access.organizationId, ...input, name })
        .returning()
      if (!made) throw componentNotFound()
      await recordAudit(tx, access, {
        action: 'pay_component.created',
        entityType: 'pay_component',
        entityId: made.id,
        after: { name, taxable: made.taxable, pensionable: made.pensionable },
      })
      return componentView(made)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw componentNameTaken(name)
    throw error
  }
}

const isStandard = (name: string): boolean =>
  DEFAULT_PAY_COMPONENTS.some((c) => c.name.toLowerCase() === name.toLowerCase())

export async function updatePayComponent(
  db: Db,
  access: Access,
  raw: z.input<typeof updatePayComponentSchema>,
): Promise<PayComponent> {
  requireSetup(access)
  const input = updatePayComponentSchema.parse(raw)
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(payComponents)
        .where(
          and(
            eq(payComponents.id, input.componentId),
            eq(payComponents.organizationId, access.organizationId),
          ),
        )
        .for('update')
      if (!row) throw componentNotFound()
      if (row.version !== input.version) throw employeeChanged()
      // The employees import fills Basic, Housing and Transport by name: those names stay.
      if (isStandard(row.name) && row.name.toLowerCase() !== input.name.trim().toLowerCase()) {
        throw componentFixed(row.name)
      }
      const [saved] = await tx
        .update(payComponents)
        .set({
          name: input.name,
          taxable: input.taxable,
          pensionable: input.pensionable,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(payComponents.id, row.id))
        .returning()
      if (!saved) throw componentNotFound()
      await recordAudit(tx, access, {
        action: 'pay_component.changed',
        entityType: 'pay_component',
        entityId: row.id,
        before: { name: row.name, taxable: row.taxable, pensionable: row.pensionable },
        after: { name: saved.name, taxable: saved.taxable, pensionable: saved.pensionable },
      })
      return componentView(saved)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw componentNameTaken(input.name)
    throw error
  }
}
