// What every payroll procedure does first (spec: "Permissions", "Property scoping"): the hr_payroll
// switch, a personal sign-in, the procedure's permission (and employee.pay_view to see figures),
// then the run's company in the member's organization with every one of its hotels in the member's
// reach. A company the member reaches only part of is ALL_HOTELS_NEEDED; one they reach none of, and
// another group's, are "not found". Writes lock the run row first (FOR UPDATE) and check its version.
import { PAYROLL_READERS, type Permission } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { payrollRuns } from '../db/schema/payroll.ts'
import { type Company, companyById, worksAtEvery } from '../ledger/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  APPROVE_ONLY,
  allHotelsNeeded,
  companyNotFound,
  noPermission,
  PAY_ONLY,
  PREPARE_ONLY,
  personalSignIn,
  READ_ONLY,
  runChanged,
  runNotFound,
} from './errors.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
// selectDistinctOn: the attendance check reads days worked (rosters/work-days.ts) in the run's view.
export type Reader = Pick<Database, 'select' | 'selectDistinctOn' | 'execute'>
export type Db = Pick<Database, 'select' | 'selectDistinctOn' | 'execute' | 'transaction'>
export type RunRow = typeof payrollRuns.$inferSelect

function needs(access: Access, permissions: readonly Permission[], message: string): void {
  requireFeature(access, 'hr_payroll')
  // A PIN session never has these: say what to do, not "no permission".
  if (access.deviceId) throw personalSignIn()
  if (!permissions.some((p) => can(access, p))) throw noPermission(message)
  // Every payroll figure is pay: reading it needs employee.pay_view too.
  if (!can(access, 'employee.pay_view')) throw noPermission(message)
}

export const requireRead = (access: Access) => needs(access, PAYROLL_READERS, READ_ONLY)
export const requirePrepare = (access: Access) => needs(access, ['payroll.prepare'], PREPARE_ONLY)
export const requireApprove = (access: Access) => needs(access, ['payroll.approve'], APPROVE_ONLY)
export const requirePay = (access: Access) => needs(access, ['payroll.pay'], PAY_ONLY)

// The company, with every hotel in the member's reach.
export async function companyFor(
  db: Pick<Database, 'select'>,
  access: Access,
  entityId: string,
  notFound = companyNotFound,
): Promise<Company> {
  const company = await companyById(db, access.organizationId, entityId)
  if (!company) throw notFound()
  if (worksAtEvery(access, company)) return company
  const some = access.allProperties || company.hotels.some((h) => access.propertyIds.includes(h.id))
  if (!some) throw notFound()
  throw allHotelsNeeded(company.name)
}

export async function findRun(
  db: Pick<Database, 'select'>,
  access: Access,
  runId: string,
): Promise<{ run: RunRow; company: Company }> {
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.id, runId), eq(payrollRuns.organizationId, access.organizationId)))
  if (!run) throw runNotFound()
  return { run, company: await companyFor(db, access, run.entityId, runNotFound) }
}

// The run FOR UPDATE (its company checked first), its version checked when one is given.
export async function lockRun(
  tx: Tx,
  access: Access,
  runId: string,
  version?: number,
): Promise<{ run: RunRow; company: Company }> {
  const { company } = await findRun(tx, access, runId)
  const [run] = await tx
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.id, runId), eq(payrollRuns.organizationId, access.organizationId)))
    .for('update')
  if (!run) throw runNotFound()
  if (version !== undefined && run.version !== version) throw runChanged()
  return { run, company }
}

// "November 2026" → its first and last day.
export function monthBounds(month: string): { first: string; last: string } {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { first: `${month}-01`, last: `${month}-${String(last).padStart(2, '0')}` }
}
