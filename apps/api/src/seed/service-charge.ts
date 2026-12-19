// The demo's service charge sharing and casual staff (spec: stage-5-service-charge.md, "Demo seed"),
// all made up: Victoria Island's staff share its service charge (the GM, the F&B manager and sales
// don't; the housekeeping supervisor and the chef have 2 points), the three casuals share too, and
// the rule that the share is taxed is marked checked by Kunle (demo only). The pool itself is the
// ledger's: this month's service charge payable posted by the night audits since go-live, which Mr
// Mensah's stay (golden thread hop 11, ₦47,393.88) joins as the demo walks it through night audit.
// Days worked come from attendance (Rosters & attendance is on): Mary Okon and Hauwa Sani, two of the
// casuals, clocked in yesterday and today on HR-VI-01.
import { monthLabel } from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { employees, payrollRules } from '../db/schema/employees.ts'
import type { Db } from '../employees/context.ts'
import { ensurePayrollSetup, verifyPayrollRule } from '../employees/setup.ts'
import type { Access } from '../tenancy/access.ts'
import { DEMO_CHECK } from './payroll-run.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type ServiceChargeSeedContext = { entityId: string; kunle: Access; businessDate: string }

const NOT_SHARING = ['Tunde Bello', 'Femi Adeyemi', 'Tolu Bankole']
const TWO_POINTS = ['Grace Akpan', 'Bola Ajayi']

export async function seedServiceCharge(
  tx: Tx,
  context: ServiceChargeSeedContext,
): Promise<string[]> {
  const { kunle, entityId, businessDate } = context
  await ensurePayrollSetup(tx as unknown as Db, kunle.organizationId)
  const [rule] = await tx
    .select({ id: payrollRules.id })
    .from(payrollRules)
    .where(
      and(
        eq(payrollRules.organizationId, kunle.organizationId),
        eq(payrollRules.kind, 'service_charge'),
        isNull(payrollRules.verifiedAt),
      ),
    )
  if (rule) {
    await verifyPayrollRule(tx as unknown as Database, kunle, {
      ruleId: rule.id,
      source: DEMO_CHECK,
    })
  }
  // As loaded at go-live with the staff list (like the import), not changed by anyone since.
  await tx
    .update(employees)
    .set({ serviceChargeEligible: true, serviceChargePoints: '1' })
    .where(
      and(eq(employees.organizationId, kunle.organizationId), eq(employees.entityId, entityId)),
    )
  await tx
    .update(employees)
    .set({ serviceChargeEligible: false })
    .where(and(eq(employees.entityId, entityId), inArray(employees.fullName, NOT_SHARING)))
  await tx
    .update(employees)
    .set({ serviceChargePoints: '2' })
    .where(and(eq(employees.entityId, entityId), inArray(employees.fullName, TWO_POINTS)))
  const month = monthLabel(businessDate.slice(0, 7), false)
  return [
    `Service charge: Victoria Island's staff share it (Grace and Bola 2 points; the GM, F&B manager and sales don't), casuals too; Employees › Payroll › Prepare ${month} shows the pool from the ledger and each share by points × days from attendance`,
    "Golden thread hop 11: walk Mr Mensah's stay through night audit, then Recalculate the run: his ₦47,393.88 of service charge joins Victoria Island's pool",
  ]
}
