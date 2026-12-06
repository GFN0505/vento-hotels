// What every work order procedure shares (spec: docs/specs/stage-2-work-orders.md): the housekeeping
// switch and the two permissions, the errors in the spec's words, the row read in scope, and the
// people a work order can be assigned to (the hotel's maintenance people and GMs).
import { ORPCError } from '@orpc/server'
import { formatRateDate, GROUP_ADMIN_ROLES, type MemberRole } from '@vento/shared'
import { and, asc, eq, exists, inArray, or } from 'drizzle-orm'
import { members, users } from '../db/schema/auth.ts'
import { workOrders } from '../db/schema/maintenance.ts'
import { memberProperties } from '../db/schema/tenancy.ts'
import { shortName } from '../housekeeping/assign.ts'
import type { Reader, Tx } from '../reservations/context.ts'
import {
  type Access,
  effectiveRules,
  requireFeature,
  requirePermission,
  scopeToProperties,
} from '../tenancy/access.ts'

export type WorkOrderRow = typeof workOrders.$inferSelect
export type Scope = { organizationId: string; propertyId: string }

export const REPORT_ONLY = "You can't report faults here. Ask your GM."
export const MANAGE_ONLY = 'Only maintenance and the GM work the maintenance board. Ask your GM.'

export function requireReport(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'work_order.report', REPORT_ONLY)
}

export function requireManage(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'work_order.manage', MANAGE_ONLY)
}

const make = (
  status: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND' | 'PRECONDITION_FAILED',
  code: string,
  message: string,
) => new ORPCError(status, { message, data: { code } })

export const workOrderNotFound = () =>
  make('NOT_FOUND', 'WORK_ORDER_NOT_FOUND', "We couldn't find that work order.")

export const roomNotFound = () =>
  make('NOT_FOUND', 'WORK_ORDER_ROOM_NOT_FOUND', "We couldn't find that room at this hotel.")

export const roomRemoved = (number: string) =>
  make(
    'CONFLICT',
    'WORK_ORDER_ROOM_REMOVED',
    `Room ${number} was removed from the hotel. Report the fault again for the right room.`,
  )

export const keyUsed = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This fault was already reported.')

export const storageOff = () =>
  make('PRECONDITION_FAILED', 'STORAGE_OFF', "Photos aren't set up on this server yet. Ask Vento.")

// "Sani B. already started this."
export const alreadyStarted = (name: string | null) =>
  make('CONFLICT', 'WORK_ORDER_STARTED', `${shortName(name ?? 'Someone')} already started this.`)

const STATUS_WORDS: Record<WorkOrderRow['status'], string> = {
  open: 'open',
  assigned: 'assigned',
  in_progress: 'in progress',
  resolved: 'resolved',
  closed: 'closed',
}

// The action doesn't fit the work order as it is now (someone else moved it meanwhile).
export const wrongStatus = (status: WorkOrderRow['status']) =>
  make(
    'CONFLICT',
    'WORK_ORDER_CHANGED',
    `This work order is ${STATUS_WORDS[status]} now. Check it and try again.`,
  )

export const notAssignable = () =>
  make(
    'BAD_REQUEST',
    'WORK_ORDER_ASSIGNEE',
    'Pick someone from maintenance or the GM at this hotel.',
  )

// "Out of order to 27 Nov already. Change its dates on the tape chart."
export const alreadyOutOfOrder = (backInService: string) =>
  make(
    'CONFLICT',
    'WORK_ORDER_OUT_OF_ORDER',
    `Out of order to ${formatRateDate(backInService, false)} already. Change its dates on the tape chart.`,
  )

export const backInServiceNeedsOoo = () =>
  new ORPCError('FORBIDDEN', {
    message:
      'Only someone who can put rooms out of order can bring this room back in service. Resolve it without Back in service, or ask your GM.',
    data: { code: 'WORK_ORDER_BACK_IN_SERVICE' },
  })

export const notARoom = () =>
  make(
    'BAD_REQUEST',
    'WORK_ORDER_NOT_A_ROOM',
    'Only a work order on a room can take it out of order.',
  )

// One work order in the caller's group and hotels, else not found (never revealing it exists).
export async function findWorkOrder(db: Reader, access: Access, id: string): Promise<WorkOrderRow> {
  const [row] = await db
    .select()
    .from(workOrders)
    .where(
      and(
        eq(workOrders.id, id),
        eq(workOrders.organizationId, access.organizationId),
        scopeToProperties(access, workOrders.propertyId),
      ),
    )
  if (!row) throw workOrderNotFound()
  return row
}

// The same, held FOR UPDATE: every change to a work order locks it first, so two people acting at
// once are put in order (the second sees the first one's change).
export async function lockWorkOrder(tx: Tx, access: Access, id: string): Promise<WorkOrderRow> {
  const [row] = await tx
    .select()
    .from(workOrders)
    .where(
      and(
        eq(workOrders.id, id),
        eq(workOrders.organizationId, access.organizationId),
        scopeToProperties(access, workOrders.propertyId),
      ),
    )
    .for('update')
  if (!row) throw workOrderNotFound()
  return row
}

// Who a work order can be assigned to: members with every hotel or this one in their access whose
// role holds work_order.manage, read from the matrix with the group's overrides (as can() reads it).
export async function hotelPeople(db: Reader, scope: Scope) {
  const people = await boardPeople(db, scope)
  return people.map((row) => ({ id: row.id, name: row.name }))
}

// The same people with their roles (who a fault report alerts leaves owners and group admins out).
export async function boardPeople(db: Reader, scope: Scope) {
  const rows = await db
    .select({ id: members.id, name: users.name, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, scope.organizationId),
        or(
          // Owners and group admins work at every hotel (as access.ts reads them).
          inArray(members.role, [...GROUP_ADMIN_ROLES]),
          eq(members.allProperties, true),
          exists(
            db
              .select({ id: memberProperties.id })
              .from(memberProperties)
              .where(
                and(
                  eq(memberProperties.memberId, members.id),
                  eq(memberProperties.propertyId, scope.propertyId),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(users.name))
  const roles = [...new Set(rows.map((row) => row.role as MemberRole))]
  const manages = new Map<string, boolean>()
  for (const role of roles) {
    const rules = await effectiveRules(db, scope.organizationId, role)
    manages.set(role, rules['work_order.manage'].allowed)
  }
  return rows.filter((row) => manages.get(row.role))
}
