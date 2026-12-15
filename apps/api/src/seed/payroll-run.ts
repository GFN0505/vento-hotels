// The demo's payroll (spec: stage-5-payroll-run.md, "Demo seed"), through the services the screens
// use: Kunle marks the pay rules in force this year checked, so a run can be approved. The month
// before go-live was closed on the old system (the ledger seed locks it, and the opening balances
// already hold its payroll), so no earlier run is posted here: the current month is left for the
// owner to prepare as Yetunde, approve as Kunle and mark paid (As built).
import { monthLabel } from '@vento/shared'
import { and, eq, isNull, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { payrollRules } from '../db/schema/employees.ts'
import { verifyPayrollRule } from '../employees/setup.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type PayrollRunSeedContext = { kunle: Access; businessDate: string }

// What the demo's check says: it is the walkthrough's, never a real check against the law.
export const DEMO_CHECK =
  'Demo only: marked checked for the walkthrough, not checked against the law'

export async function seedPayrollRun(tx: Tx, context: PayrollRunSeedContext): Promise<string[]> {
  const { kunle, businessDate } = context
  const unchecked = await tx
    .select({ id: payrollRules.id })
    .from(payrollRules)
    .where(
      and(
        eq(payrollRules.organizationId, kunle.organizationId),
        isNull(payrollRules.verifiedAt),
        lte(payrollRules.effectiveFrom, businessDate),
      ),
    )
  for (const rule of unchecked) {
    await verifyPayrollRule(tx as unknown as Database, kunle, {
      ruleId: rule.id,
      source: DEMO_CHECK,
    })
  }
  const month = monthLabel(businessDate.slice(0, 7), false)
  return [
    `Payroll: the ${businessDate.slice(0, 4)} pay rules marked checked by Kunle (demo only)`,
    `Employees › Payroll: Prepare ${month} for Kora Hospitality Ltd as Yetunde and send it; Kunle approves it in Approvals (PIN 2671), downloads the bank schedule and marks it paid`,
  ]
}
