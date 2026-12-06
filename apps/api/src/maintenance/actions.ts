// The maintenance board's actions (spec: docs/specs/stage-2-work-orders.md, flow 5): Assign to,
// Start, Resolve (a note, an optional cost, Back in service today), Reopen and Close, and Put out of
// order through the Stage 1 service, linked to the work order. Online only. Each runs in one
// transaction that locks the work order first (then, for out of order, the Stage 1 lock order:
// hotel, room, inventory), checks the status as it is now and writes one audit event.
import { ORPCError } from '@orpc/server'
import {
  assignWorkOrderInputSchema,
  canDo,
  newId,
  oooReasonOf,
  reopenWorkOrderInputSchema,
  resolveWorkOrderInputSchema,
  toAmount,
  WORK_ORDER_PHOTO_LINK_SECONDS,
  type WorkOrderAction,
  type WorkOrderDetail,
  workOrderIdInputSchema,
  workOrderNumber,
  workOrderOutOfOrderInputSchema,
} from '@vento/shared'
import { and, eq, gt } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { workOrders } from '../db/schema/maintenance.ts'
import { roomOutOfOrder } from '../db/schema/rooms.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { holdBookingHotel, type Tx } from '../reservations/context.ts'
import {
  createOutOfOrder,
  endOutOfOrder,
  requireOutOfOrder,
} from '../rooms/out-of-order/service.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import {
  alreadyOutOfOrder,
  alreadyStarted,
  backInServiceNeedsOoo,
  findWorkOrder,
  hotelPeople,
  lockWorkOrder,
  MANAGE_ONLY,
  notARoom,
  notAssignable,
  requireManage,
  storageOff,
  type WorkOrderRow,
  workOrderNotFound,
  wrongStatus,
} from './context.ts'
import { workOrderDetail } from './read.ts'

type Db = Pick<Database, 'transaction' | 'select'>

function require(row: WorkOrderRow, action: WorkOrderAction) {
  if (!canDo(row.status, action)) throw wrongStatus(row.status)
}

const snapshot = (row: WorkOrderRow) => ({
  number: workOrderNumber(row.number),
  status: row.status,
  assigneeId: row.assigneeMemberId,
  assigneeName: row.assigneeName,
})

// The change, its audit event (the hotel's business date, before and after) and the detail after.
async function change(
  tx: Tx,
  access: Access,
  row: WorkOrderRow,
  action: string,
  set: Partial<typeof workOrders.$inferInsert>,
  extra: Record<string, unknown> = {},
  reason?: string,
): Promise<WorkOrderDetail> {
  const hotel = await holdBookingHotel(tx, access, row.propertyId)
  const [updated] = await tx
    .update(workOrders)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(workOrders.id, row.id))
    .returning()
  if (!updated) throw workOrderNotFound()
  await recordAudit(tx, access, {
    action,
    entityType: 'work_order',
    entityId: row.id,
    propertyId: row.propertyId,
    businessDate: hotel.businessDate,
    reason: reason ?? null,
    before: snapshot(row),
    after: { ...snapshot(updated), roomId: row.roomId, ...extra },
  })
  return workOrderDetail(tx, access, updated)
}

export async function assignWorkOrder(
  db: Db,
  access: Access,
  input: z.input<typeof assignWorkOrderInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  const ask = assignWorkOrderInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    require(row, 'assign')
    const people = await hotelPeople(tx, {
      organizationId: access.organizationId,
      propertyId: row.propertyId,
    })
    const person = people.find((p) => p.id === ask.assigneeId)
    if (!person) throw notAssignable()
    // Already theirs: nothing changes, nothing is recorded.
    if (row.status === 'assigned' && row.assigneeMemberId === person.id) {
      return workOrderDetail(tx, access, row)
    }
    return change(tx, access, row, 'work_order.assigned', {
      status: 'assigned',
      assigneeMemberId: person.id,
      assigneeName: person.name,
      assignedAt: new Date(),
    })
  })
}

export async function startWorkOrder(
  db: Db,
  access: Access,
  input: z.input<typeof workOrderIdInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  const ask = workOrderIdInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    if (row.status === 'in_progress') {
      // A second tap of your own Start changes nothing; someone else's is theirs.
      if (row.assigneeMemberId === access.memberId) return workOrderDetail(tx, access, row)
      throw alreadyStarted(row.assigneeName)
    }
    require(row, 'start')
    const now = new Date()
    return change(tx, access, row, 'work_order.started', {
      status: 'in_progress',
      assigneeMemberId: access.memberId,
      assigneeName: access.userName,
      assignedAt: row.assigneeMemberId === access.memberId ? row.assignedAt : now,
      startedAt: now,
    })
  })
}

// The room's period from this work order that hasn't ended, if any.
async function linkedPeriod(tx: Tx, row: WorkOrderRow, businessDate: string) {
  const [period] = await tx
    .select()
    .from(roomOutOfOrder)
    .where(
      and(
        eq(roomOutOfOrder.workOrderId, row.id),
        eq(roomOutOfOrder.propertyId, row.propertyId),
        eq(roomOutOfOrder.status, 'active'),
        gt(roomOutOfOrder.backInService, businessDate),
      ),
    )
  return period ?? null
}

export async function resolveWorkOrder(
  db: Db,
  access: Access,
  input: z.input<typeof resolveWorkOrderInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  const ask = resolveWorkOrderInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    require(row, 'resolve')
    const hotel = await holdBookingHotel(tx, access, row.propertyId)
    const cost = ask.cost === undefined ? null : toAmount(ask.cost)
    let backInService = false
    if (ask.backInService) {
      const period = await linkedPeriod(tx, row, hotel.businessDate)
      if (period) {
        // Refused before anything is written, in plain words (the Stage 1 check would say less).
        if (!can(access, 'room.out_of_order')) throw backInServiceNeedsOoo()
        // The Stage 1 service, in this transaction (a savepoint): its own checks, locks and events.
        await endOutOfOrder(tx, access, {
          idempotencyKey: newId(),
          periodId: period.id,
          version: period.version,
          status: 'dirty',
          changeReason: `${workOrderNumber(row.number)} resolved`,
        })
        backInService = true
      }
    }
    return change(
      tx,
      access,
      row,
      'work_order.resolved',
      {
        status: 'resolved',
        resolvedAt: new Date(),
        resolvedBusinessDate: hotel.businessDate,
        resolvedByMemberId: access.memberId,
        resolvedByName: access.userName,
        resolutionNote: ask.note,
        cost,
      },
      { note: ask.note, cost, currency: row.currency, backInService },
    )
  })
}

export async function reopenWorkOrder(
  db: Db,
  access: Access,
  input: z.input<typeof reopenWorkOrderInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  const ask = reopenWorkOrderInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    require(row, 'reopen')
    // Back in progress with whoever resolved it; the last resolution stays in the history.
    const owner = row.assigneeMemberId ?? row.resolvedByMemberId ?? access.memberId
    const ownerName = row.assigneeName ?? row.resolvedByName ?? access.userName
    return change(
      tx,
      access,
      row,
      'work_order.reopened',
      {
        status: 'in_progress',
        assigneeMemberId: owner,
        assigneeName: ownerName,
        resolvedAt: null,
        resolvedBusinessDate: null,
        resolvedByMemberId: null,
        resolvedByName: null,
      },
      { note: ask.note },
      ask.note,
    )
  })
}

export async function closeWorkOrder(
  db: Db,
  access: Access,
  input: z.input<typeof workOrderIdInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  const ask = workOrderIdInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    require(row, 'close')
    return change(tx, access, row, 'work_order.closed', {
      status: 'closed',
      closedAt: new Date(),
    })
  })
}

// Put out of order from the work order: the Stage 1 service with the reason from the category and
// the work order on the period. A resend with the same key returns the work order as it is.
export async function workOrderOutOfOrder(
  db: Db,
  access: Access,
  input: z.input<typeof workOrderOutOfOrderInputSchema>,
): Promise<WorkOrderDetail> {
  requireManage(access)
  // The Stage 1 permission too, before anything is read or locked.
  requireOutOfOrder(access)
  const ask = workOrderOutOfOrderInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await lockWorkOrder(tx, access, ask.id)
    if (row.area !== 'room' || !row.roomId) throw notARoom()
    const [sent] = await tx
      .select({ id: roomOutOfOrder.id })
      .from(roomOutOfOrder)
      .where(
        and(
          eq(roomOutOfOrder.organizationId, access.organizationId),
          eq(roomOutOfOrder.idempotencyKey, ask.idempotencyKey),
          eq(roomOutOfOrder.workOrderId, row.id),
        ),
      )
    if (sent) return workOrderDetail(tx, access, row)
    if (row.status === 'closed') throw wrongStatus(row.status)
    const hotel = await holdBookingHotel(tx, access, row.propertyId)
    const period = await linkedPeriod(tx, row, hotel.businessDate)
    // Already out of order from this work order: change those dates on the tape chart instead.
    if (period) throw alreadyOutOfOrder(period.backInService)
    const reason = oooReasonOf(row.category)
    await createOutOfOrder(
      tx,
      access,
      {
        idempotencyKey: ask.idempotencyKey,
        propertyId: row.propertyId,
        roomId: row.roomId,
        from: ask.from,
        backInService: ask.backInService,
        reason: reason.reason,
        ...(reason.reasonText ? { reasonText: reason.reasonText } : {}),
        note: (ask.note ?? row.title).slice(0, 200),
      },
      { workOrderId: row.id, workOrderNumber: workOrderNumber(row.number) },
    )
    return workOrderDetail(tx, access, row)
  })
}

// The photo: a 60-second link for maintenance and GMs, or the person who reported it.
export async function workOrderPhoto(
  deps: { db: Database; privateStorage?: StorageProvider | undefined },
  access: Access,
  input: z.input<typeof workOrderIdInputSchema>,
  resHeaders?: Headers,
) {
  requireFeature(access, 'housekeeping')
  const ask = workOrderIdInputSchema.parse(input)
  const row = await findWorkOrder(deps.db, access, ask.id)
  const reporter = row.reportedByMemberId === access.memberId && can(access, 'work_order.report')
  if (!can(access, 'work_order.manage') && !reporter) {
    throw new ORPCError('FORBIDDEN', { message: MANAGE_ONLY })
  }
  if (!row.photoKey || !row.photoContentType) {
    throw workOrderNotFound()
  }
  if (!deps.privateStorage) throw storageOff()
  const url = await deps.privateStorage.signedDownload(
    row.photoKey,
    WORK_ORDER_PHOTO_LINK_SECONDS,
    { contentType: row.photoContentType, disposition: 'inline' },
  )
  resHeaders?.set('cache-control', 'no-store')
  return {
    url,
    contentType: row.photoContentType,
    expiresInSeconds: WORK_ORDER_PHOTO_LINK_SECONDS,
  }
}
