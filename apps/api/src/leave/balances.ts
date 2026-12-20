// Leave balances per employee per year (spec rule "Entitlements"): for each paid type, the company's
// days a year, less the days brought in with the employees import, those approved and those waiting
// for approval that year. Unpaid leave has no balance; its days are counted alone.
import {
  type LeaveBalances,
  type LeaveBalancesInput,
  leaveBalancesInputSchema,
  leaveLeft,
  PAID_LEAVE_TYPES,
} from '@vento/shared'
import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { leaveBroughtIn, leaveRequests } from '../db/schema/leave.ts'
import { findEmployee } from '../employees/context.ts'
import type { Access } from '../tenancy/access.ts'
import { type Reader, requireDepartment, requireRead } from './context.ts'
import { entitlementsOf } from './entitlements.ts'

type Select = Pick<Database, 'select'>

export async function balancesOf(
  db: Select,
  organizationId: string,
  people: readonly { id: string; entityId: string }[],
  year: number,
  // A request being decided, left out of what is waiting.
  exceptRequestId?: string,
): Promise<Map<string, LeaveBalances>> {
  const out = new Map<string, LeaveBalances>()
  if (people.length === 0) return out
  const ids = people.map((p) => p.id)
  const entitled = await entitlementsOf(db, organizationId, [
    ...new Set(people.map((p) => p.entityId)),
  ])
  const brought = await db
    .select()
    .from(leaveBroughtIn)
    .where(
      and(
        eq(leaveBroughtIn.organizationId, organizationId),
        eq(leaveBroughtIn.year, year),
        inArray(leaveBroughtIn.employeeId, ids),
      ),
    )
  const requests = await db
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      type: leaveRequests.type,
      status: leaveRequests.status,
      days: leaveRequests.days,
    })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.organizationId, organizationId),
        inArray(leaveRequests.employeeId, ids),
        inArray(leaveRequests.status, ['pending', 'approved']),
        gte(leaveRequests.firstDay, `${year}-01-01`),
        lte(leaveRequests.firstDay, `${year}-12-31`),
      ),
    )
  for (const person of people) {
    const days = entitled.get(person.entityId)
    const mine = requests.filter((r) => r.employeeId === person.id && r.id !== exceptRequestId)
    const total = (type: string, status: string) =>
      mine.filter((r) => r.type === type && r.status === status).reduce((t, r) => t + r.days, 0)
    out.set(person.id, {
      employeeId: person.id,
      year,
      balances: PAID_LEAVE_TYPES.map((type) => {
        const b = {
          type,
          entitled: days?.[type] ?? 0,
          broughtIn:
            brought.find((x) => x.employeeId === person.id && x.type === type)?.daysTaken ?? 0,
          taken: total(type, 'approved'),
          pending: total(type, 'pending'),
        }
        return { ...b, left: leaveLeft(b) }
      }),
      unpaidTaken: total('unpaid', 'approved'),
    })
  }
  return out
}

export async function getBalances(
  db: Reader,
  access: Access,
  raw: LeaveBalancesInput,
): Promise<LeaveBalances> {
  requireRead(access)
  const input = leaveBalancesInputSchema.parse(raw)
  const { row } = await findEmployee(db, access, input.employeeId)
  requireDepartment(access, row)
  const found = await balancesOf(
    db,
    access.organizationId,
    [{ id: row.id, entityId: row.entityId }],
    input.year,
  )
  return found.get(row.id) as LeaveBalances
}
