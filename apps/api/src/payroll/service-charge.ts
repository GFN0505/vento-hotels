// The service charge on a payroll run (spec: stage-5-service-charge.md): each hotel's pool is the
// service charge payable posted to its company's ledger in the month (corrections and manual
// journals included, the payroll journals that pay it out left out), less the hotel's retained %.
// Days worked come from attendance when Rosters & attendance is on for the group, else from what was
// typed into the run (a casual with nothing typed: 0; anyone else: their days employed). The share
// itself is share.ts; Settings › Payroll keeps each hotel's retained %.
import {
  type ServiceChargeSettings,
  type SetServiceChargeRetainedInput,
  setServiceChargeRetainedSchema,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { employees } from '../db/schema/employees.ts'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { payrollRunDays, serviceChargeSettings } from '../db/schema/payroll.ts'
import { properties } from '../db/schema/tenancy.ts'
import { requireSetup } from '../employees/context.ts'
import { daysWorked } from '../rosters/work-days.ts'
import { type Access, can } from '../tenancy/access.ts'
import { daysEmployed } from './calc.ts'
import { type Db, monthBounds, type RunRow, type Tx } from './context.ts'
import { hotelNotFound } from './errors.ts'
import type { PoolInput } from './share.ts'

type EmployeeRow = typeof employees.$inferSelect
type Reader = Pick<Tx, 'select' | 'selectDistinctOn' | 'execute'>
export type DaysWorked = { days: number; from: 'attendance' | 'typed' | 'assumed' }

export const usesAttendance = (access: Access) => access.features.includes('rosters_attendance')

// Days worked in the run's month for the casuals and the service charge sharers.
export async function daysFor(
  tx: Reader,
  run: RunRow,
  people: readonly EmployeeRow[],
  attendance: boolean,
): Promise<Map<string, DaysWorked>> {
  const needed = people.filter((p) => p.engagement === 'casual' || p.serviceChargeEligible)
  const out = new Map<string, DaysWorked>()
  if (needed.length === 0) return out
  const { first, last } = monthBounds(run.month)
  if (attendance) {
    const counted = await daysWorked(
      tx,
      run.organizationId,
      run.month,
      needed.map((p) => p.id),
    )
    for (const p of needed) out.set(p.id, { days: counted.get(p.id) ?? 0, from: 'attendance' })
    return out
  }
  const typed = await tx
    .select({ employeeId: payrollRunDays.employeeId, days: payrollRunDays.days })
    .from(payrollRunDays)
    .where(eq(payrollRunDays.runId, run.id))
  const typedOf = new Map(typed.map((t) => [t.employeeId, t.days]))
  for (const p of needed) {
    const days = typedOf.get(p.id)
    if (days !== undefined) out.set(p.id, { days, from: 'typed' })
    else
      out.set(p.id, {
        days: p.engagement === 'casual' ? 0 : daysEmployed({ first, last }, p),
        from: 'assumed',
      })
  }
  return out
}

// The service charge taxes of the company's hotels, by hotel.
async function serviceChargeTaxes(tx: Pick<Tx, 'execute'>, run: RunRow) {
  const rows = await tx.execute<{ property_id: string; tax_id: string }>(sql`
    select t.property_id, t.id as tax_id from taxes t
    join properties p on p.id = t.property_id and p.organization_id = t.organization_id
    where t.organization_id = ${run.organizationId}::uuid and t.kind = 'service_charge'
      and p.entity_id = ${run.entityId}::uuid
    order by t.created_at, t.id`)
  return rows.rows
}

// Each hotel of the company with its service charge collected in the month and its retained %.
export async function poolInputs(tx: Pick<Tx, 'execute'>, run: RunRow): Promise<PoolInput[]> {
  const { first, last } = monthBounds(run.month)
  const rows = await tx.execute<{
    property_id: string
    collected: string
    retained_percent: string
  }>(sql`
    select p.id as property_id,
      coalesce((
        select sum(l.credit - l.debit) from ledger_journal_lines l
        join ledger_journals j on j.id = l.journal_id and j.entity_id = l.entity_id
        where l.entity_id = ${run.entityId}::uuid and j.status = 'posted'
          and j.date between ${first}::date and ${last}::date
          and j.source not in ('payroll', 'payroll_payment')
          and coalesce(l.property_id, j.property_id) = p.id
          and (
            (l.account_id in (
              select m.account_id from ledger_mappings m
              join taxes t on t.id::text = m.key and t.kind = 'service_charge' and t.property_id = p.id
              where m.entity_id = ${run.entityId}::uuid and m.kind = 'tax')
              -- A journal that clears Suspense into the account moves service charge already
              -- counted from its Suspense line below; counting it again would grow the pool.
              and not (j.source <> 'night_audit' and exists (
                select 1 from ledger_journal_lines c
                join ledger_accounts a on a.id = c.account_id and a.role = 'suspense'
                where c.journal_id = j.id)))
            or (l.unmapped_kind = 'tax' and l.unmapped_key in (
              select t.id::text from taxes t where t.kind = 'service_charge' and t.property_id = p.id))
          )
      ), 0)::text as collected,
      coalesce(s.retained_percent, 0)::text as retained_percent
    from properties p
    left join service_charge_settings s on s.property_id = p.id
    where p.organization_id = ${run.organizationId}::uuid and p.entity_id = ${run.entityId}::uuid
      and exists (select 1 from taxes t where t.kind = 'service_charge' and t.property_id = p.id)
    order by p.name, p.id`)
  return rows.rows.map((r) => ({
    propertyId: r.property_id,
    collected: r.collected,
    retainedPercent: r.retained_percent,
  }))
}

// The account each hotel's service charge payable is in (the run's journal debits it), or Suspense
// with the tax as the unmapped item, as night audit does.
export async function serviceChargeAccounts(
  tx: Pick<Tx, 'select' | 'execute'>,
  run: RunRow,
  suspenseId: string,
): Promise<Map<string, { accountId: string; taxId: string; mapped: boolean }>> {
  const taxes = await serviceChargeTaxes(tx, run)
  const mapped = taxes.length
    ? await tx
        .select({ key: ledgerMappings.key, accountId: ledgerAccounts.id })
        .from(ledgerMappings)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
        .where(
          and(
            eq(ledgerMappings.entityId, run.entityId),
            eq(ledgerMappings.kind, 'tax'),
            inArray(
              ledgerMappings.key,
              taxes.map((t) => t.tax_id),
            ),
            isNull(ledgerAccounts.archivedAt),
          ),
        )
    : []
  const out = new Map<string, { accountId: string; taxId: string; mapped: boolean }>()
  for (const t of taxes) {
    if (out.has(t.property_id)) continue
    const found = mapped.find((m) => m.key === t.tax_id)
    out.set(t.property_id, {
      accountId: found?.accountId ?? suspenseId,
      taxId: t.tax_id,
      mapped: Boolean(found),
    })
  }
  return out
}

// --- Settings › Payroll: the retained % per hotel ---------------------------------------------------

export async function serviceChargeSettingsView(
  db: Pick<Db, 'select'>,
  access: Access,
): Promise<ServiceChargeSettings> {
  requireSetup(access)
  const hotels = await db
    .select({
      id: properties.id,
      name: properties.name,
      retained: serviceChargeSettings.retainedPercent,
    })
    .from(properties)
    .leftJoin(serviceChargeSettings, eq(serviceChargeSettings.propertyId, properties.id))
    .where(and(eq(properties.organizationId, access.organizationId), isNull(properties.archivedAt)))
    .orderBy(asc(properties.name), asc(properties.id))
  return {
    hotels: hotels
      .filter((h) => access.allProperties || access.propertyIds.includes(h.id))
      .map((h) => ({ propertyId: h.id, hotelName: h.name, retainedPercent: h.retained ?? '0.00' })),
    can: { setup: can(access, 'payroll.setup') },
  }
}

export async function setRetained(
  db: Db,
  access: Access,
  raw: SetServiceChargeRetainedInput,
): Promise<ServiceChargeSettings> {
  requireSetup(access)
  const input = setServiceChargeRetainedSchema.parse(raw)
  if (!access.allProperties && !access.propertyIds.includes(input.propertyId)) throw hotelNotFound()
  await db.transaction(async (tx) => {
    const [hotel] = await tx
      .select({ id: properties.id, name: properties.name })
      .from(properties)
      .where(
        and(
          eq(properties.id, input.propertyId),
          eq(properties.organizationId, access.organizationId),
          isNull(properties.archivedAt),
        ),
      )
    if (!hotel) throw hotelNotFound()
    const [before] = await tx
      .select()
      .from(serviceChargeSettings)
      .where(eq(serviceChargeSettings.propertyId, hotel.id))
      .for('update')
    const was = before?.retainedPercent ?? '0.00'
    if (was === input.retainedPercent) return
    await tx
      .insert(serviceChargeSettings)
      .values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        retainedPercent: input.retainedPercent,
      })
      .onConflictDoUpdate({
        target: serviceChargeSettings.propertyId,
        set: {
          retainedPercent: input.retainedPercent,
          version: sql`${serviceChargeSettings.version} + 1`,
          updatedAt: new Date(),
        },
      })
    await recordAudit(tx, access, {
      action: 'service_charge.retained_changed',
      entityType: 'property',
      entityId: hotel.id,
      propertyId: hotel.id,
      reason: input.reason,
      before: { retainedPercent: was },
      after: { retainedPercent: input.retainedPercent, hotelName: hotel.name },
    })
  })
  return serviceChargeSettingsView(db, access)
}
