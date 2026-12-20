// A company's leave entitlements (spec rule "Entitlements"): days a year per paid leave type, Vento's
// defaults until HR or the GM (`leave.approve`) saves the company's own, never below the statutory
// minimums in force (the dated pay rule `leave_minimums`, To verify until checked on Settings ›
// Payroll). Audited with before and after.
import {
  calendarDateIn,
  DEFAULT_LEAVE_DAYS,
  DEFAULT_TIME_ZONE,
  LEAVE_TYPE_LABELS,
  type LeaveEntitlements,
  leaveEntitlementsInputSchema,
  leaveMinimumsRuleSchema,
  PAID_LEAVE_TYPES,
  type PaidLeaveType,
  type SaveLeaveEntitlementsInput,
  saveLeaveEntitlementsSchema,
} from '@vento/shared'
import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { payrollRules } from '../db/schema/employees.ts'
import { leaveEntitlements } from '../db/schema/leave.ts'
import { entities } from '../db/schema/tenancy.ts'
import { ensurePayrollSetup } from '../employees/setup.ts'
import { loadBookingHotel } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import { canApprove, type Db, type Reader, requireApprove, requireRead } from './context.ts'
import { belowMinimum, companyNotFound } from './errors.ts'

type Select = Pick<Database, 'select'>
export type Days = Record<PaidLeaveType, number>

const KEYS: Record<PaidLeaveType, keyof z.infer<typeof leaveMinimumsRuleSchema>> = {
  annual: 'annualDays',
  sick: 'sickDays',
  maternity: 'maternityDays',
  paternity: 'paternityDays',
  compassionate: 'compassionateDays',
}

// The minimums in force on `date` (all states), and whether someone has checked them.
export async function minimumsOf(db: Select, organizationId: string, date: string) {
  const [rule] = await db
    .select()
    .from(payrollRules)
    .where(
      and(
        eq(payrollRules.organizationId, organizationId),
        eq(payrollRules.kind, 'leave_minimums'),
        isNull(payrollRules.state),
        lte(payrollRules.effectiveFrom, date),
      ),
    )
    .orderBy(desc(payrollRules.effectiveFrom), desc(payrollRules.createdAt))
    .limit(1)
  const parsed = rule ? leaveMinimumsRuleSchema.safeParse(rule.values) : null
  const days = Object.fromEntries(
    PAID_LEAVE_TYPES.map((t) => [t, parsed?.success ? parsed.data[KEYS[t]] : 0]),
  ) as Days
  return { days, verified: Boolean(rule?.verifiedAt), source: rule?.source ?? null }
}

// Each company's days a year per type: saved, else Vento's default.
export async function entitlementsOf(
  db: Select,
  organizationId: string,
  entityIds: readonly string[],
): Promise<Map<string, Days>> {
  const out = new Map<string, Days>()
  for (const id of entityIds) out.set(id, { ...DEFAULT_LEAVE_DAYS })
  if (entityIds.length === 0) return out
  const rows = await db
    .select()
    .from(leaveEntitlements)
    .where(
      and(
        eq(leaveEntitlements.organizationId, organizationId),
        inArray(leaveEntitlements.entityId, [...entityIds]),
      ),
    )
  for (const row of rows) {
    const days = out.get(row.entityId)
    if (days && row.type !== 'unpaid') days[row.type] = row.daysPerYear
  }
  return out
}

// The hotel's company, the hotel within the member's reach.
async function companyOf(db: Reader, access: Access, propertyId: string) {
  const hotel = await loadBookingHotel(db, access, propertyId)
  const [company] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.id, hotel.entityId), eq(entities.organizationId, access.organizationId)))
  if (!company) throw companyNotFound()
  return company
}

async function view(db: Reader, access: Access, propertyId: string): Promise<LeaveEntitlements> {
  const company = await companyOf(db, access, propertyId)
  const minimums = await minimumsOf(db, access.organizationId, calendarDateIn(DEFAULT_TIME_ZONE))
  const days = (await entitlementsOf(db, access.organizationId, [company.id])).get(
    company.id,
  ) as Days
  return {
    entityId: company.id,
    companyName: company.name,
    types: PAID_LEAVE_TYPES.map((type) => ({
      type,
      days: days[type],
      minimum: minimums.days[type],
      minimumVerified: minimums.verified,
    })),
    minimumSource: minimums.source,
    canEdit: canApprove(access),
  }
}

export async function getEntitlements(
  db: Db,
  access: Access,
  raw: z.input<typeof leaveEntitlementsInputSchema>,
): Promise<LeaveEntitlements> {
  requireRead(access)
  const input = leaveEntitlementsInputSchema.parse(raw)
  await ensurePayrollSetup(db, access.organizationId)
  return view(db, access, input.propertyId)
}

export async function saveEntitlements(
  db: Db,
  access: Access,
  raw: SaveLeaveEntitlementsInput,
): Promise<LeaveEntitlements> {
  requireApprove(access)
  const input = saveLeaveEntitlementsSchema.parse(raw)
  await ensurePayrollSetup(db, access.organizationId)
  await db.transaction(async (tx) => {
    const company = await companyOf(tx, access, input.propertyId)
    const minimums = await minimumsOf(tx, access.organizationId, calendarDateIn(DEFAULT_TIME_ZONE))
    for (const type of PAID_LEAVE_TYPES) {
      if (input.days[type] < minimums.days[type]) {
        throw belowMinimum(LEAVE_TYPE_LABELS[type].toLowerCase(), minimums.days[type])
      }
    }
    const before = (await entitlementsOf(tx, access.organizationId, [company.id])).get(
      company.id,
    ) as Days
    if (PAID_LEAVE_TYPES.every((t) => before[t] === input.days[t])) return
    for (const type of PAID_LEAVE_TYPES) {
      await tx
        .insert(leaveEntitlements)
        .values({
          organizationId: access.organizationId,
          entityId: company.id,
          type,
          daysPerYear: input.days[type],
        })
        .onConflictDoUpdate({
          target: [
            leaveEntitlements.organizationId,
            leaveEntitlements.entityId,
            leaveEntitlements.type,
          ],
          set: { daysPerYear: input.days[type], updatedAt: new Date() },
        })
    }
    await recordAudit(tx, access, {
      action: 'leave.entitlements_changed',
      entityType: 'entity',
      entityId: company.id,
      before,
      after: { companyName: company.name, ...input.days },
    })
  })
  return view(db, access, input.propertyId)
}
