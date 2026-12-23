// workOrders.board, workOrders.get and workOrders.rooms (spec: docs/specs/stage-2-work-orders.md,
// flows 4–5). The board is one hotel's work orders not closed (resolved ones only on the business
// date they were resolved), polled every 5 seconds: three small queries bounded by the open work, not
// paginated (like the housekeeping board). The detail adds the out-of-order period from the work
// order, the history from the audit log and who it can be assigned to.
import {
  type BoardInput,
  type BoardOccupancy,
  boardInputSchema,
  columnOf,
  compareWorkOrders,
  formatMoney,
  formatRateDate,
  rangeLabel,
  type SupportedCurrency,
  type WorkOrderBoard,
  type WorkOrderCard,
  type WorkOrderDetail,
  workOrderNumber,
} from '@vento/shared'
import { and, asc, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { workOrders } from '../db/schema/maintenance.ts'
import { stays } from '../db/schema/reservations.ts'
import { roomOutOfOrder, rooms } from '../db/schema/rooms.ts'
import { occupancyByRoom } from '../housekeeping/board.ts'
import { loadBookingHotel, type Reader, readBookingHotel } from '../reservations/context.ts'
import { toView } from '../rooms/out-of-order/service.ts'
import { outOfOrderCount } from '../rooms/out-of-order/tonight.ts'
import { hotelRooms } from '../tape-chart/hotel-rooms.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  findWorkOrder,
  hotelPeople,
  requireManage,
  requireReport,
  type Scope,
  type WorkOrderRow,
} from './context.ts'

type Row = WorkOrderRow & { roomNumber: string | null }
type Period = typeof roomOutOfOrder.$inferSelect

const withRoom = {
  roomNumber: rooms.number,
}

// Each room's state on the business date (occupied for the board's card), read like the
// housekeeping board's.
async function occupancyOf(db: Reader, scope: Scope, roomIds: string[], D: string) {
  if (!roomIds.length) return new Map<string, BoardOccupancy>()
  const rows = await db
    .select({
      roomId: stays.roomId,
      status: stays.status,
      arrival: stays.arrival,
      departure: stays.departure,
    })
    .from(stays)
    .where(
      and(
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
        inArray(stays.roomId, roomIds),
        inArray(stays.status, ['confirmed', 'checked_in']),
        lte(stays.arrival, D),
        gte(stays.departure, D),
      ),
    )
  return occupancyByRoom(rows, D)
}

// Periods from these work orders that haven't ended (back in service after the business date).
async function linkedPeriods(db: Reader, scope: Scope, ids: string[], D: string) {
  if (!ids.length) return new Map<string, Period>()
  const rows = await db
    .select()
    .from(roomOutOfOrder)
    .where(
      and(
        eq(roomOutOfOrder.organizationId, scope.organizationId),
        eq(roomOutOfOrder.propertyId, scope.propertyId),
        inArray(roomOutOfOrder.workOrderId, ids),
        eq(roomOutOfOrder.status, 'active'),
        gt(roomOutOfOrder.backInService, D),
      ),
    )
    .orderBy(asc(roomOutOfOrder.fromDate))
  const byOrder = new Map<string, Period>()
  for (const row of rows) {
    if (row.workOrderId && !byOrder.has(row.workOrderId)) byOrder.set(row.workOrderId, row)
  }
  return byOrder
}

function cardOf(
  row: Row,
  occupancy: Map<string, BoardOccupancy>,
  period: Period | undefined,
): WorkOrderCard {
  return {
    id: row.id,
    number: workOrderNumber(row.number),
    status: row.status,
    priority: row.priority,
    area: row.area,
    category: row.category,
    title: row.title,
    room:
      row.roomId && row.roomNumber
        ? {
            id: row.roomId,
            number: row.roomNumber,
            occupancy: occupancy.get(row.roomId) ?? 'vacant',
          }
        : null,
    location: row.location,
    reportedByName: row.reportedByName,
    reportedAt: row.reportedAt.toISOString(),
    assignee:
      row.assigneeMemberId && row.assigneeName
        ? { id: row.assigneeMemberId, name: row.assigneeName }
        : null,
    outOfOrderTo: period?.backInService ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBusinessDate: row.resolvedBusinessDate,
    resolutionNote: row.resolutionNote,
    hasPhoto: row.photoKey !== null,
  }
}

export async function getWorkOrderBoard(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
): Promise<WorkOrderBoard> {
  requireManage(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const D = hotel.businessDate
  const rows = await db
    .select({ order: workOrders, ...withRoom })
    .from(workOrders)
    .leftJoin(rooms, eq(rooms.id, workOrders.roomId))
    .where(
      and(
        eq(workOrders.organizationId, scope.organizationId),
        eq(workOrders.propertyId, scope.propertyId),
        or(
          inArray(workOrders.status, ['open', 'assigned', 'in_progress']),
          and(eq(workOrders.status, 'resolved'), eq(workOrders.resolvedBusinessDate, D)),
        ),
      ),
    )
  const list: Row[] = rows.map((r) => ({ ...r.order, roomNumber: r.roomNumber }))
  const roomIds = [...new Set(list.flatMap((r) => (r.roomId ? [r.roomId] : [])))]
  const [occupancy, periods, outOfOrder] = await Promise.all([
    occupancyOf(db, scope, roomIds, D),
    linkedPeriods(
      db,
      scope,
      list.map((r) => r.id),
      D,
    ),
    // Every room out of order tonight, with a work order or not: the front desk's figure (D8).
    outOfOrderCount(db, scope, D),
  ])
  const items = list
    .filter((row) => columnOf(row, D) !== null)
    .map((row) => cardOf(row, occupancy, periods.get(row.id)))
    .sort(compareWorkOrders)
  const open = items.filter((item) => item.status !== 'resolved')
  return {
    hotel: { id: hotel.id, name: hotel.name, businessDate: D, timeZone: hotel.timeZone },
    can: { manage: true, outOfOrder: can(access, 'room.out_of_order') },
    counts: {
      open: open.length,
      urgent: open.filter((item) => item.priority === 'urgent').length,
      outOfOrder,
    },
    items,
  }
}

// --- Detail -----------------------------------------------------------------------------------------

const naira = (amount: string, currency: string) =>
  formatMoney({ amount, currency: currency as SupportedCurrency })

type Event = {
  action: string
  actorName: string | null
  createdAt: Date
  after: unknown
}

// One line of the history, in plain words.
export function historyText(event: Pick<Event, 'action' | 'after'>): string | null {
  const after = (event.after ?? {}) as Record<string, string | null | undefined>
  switch (event.action) {
    case 'work_order.reported':
      return after.priority === 'urgent' ? 'Reported · urgent' : 'Reported'
    case 'work_order.assigned':
      return `Assigned to ${after.assigneeName ?? 'someone'}`
    case 'work_order.started':
      return 'Started'
    case 'work_order.resolved':
      return `Resolved: ${after.note ?? ''}${after.cost ? ` · ${naira(after.cost, after.currency ?? 'NGN')}` : ''}`
    case 'work_order.reopened':
      return `Reopened: ${after.note ?? ''}`
    case 'work_order.closed':
      return 'Closed'
    case 'room.out_of_order':
      return after.from && after.backInService
        ? `Out of order ${rangeLabel(after.from, after.backInService)}`
        : 'Out of order'
    case 'room.out_of_order_changed':
      return after.backInService
        ? `Out of order changed: back in service ${formatRateDate(after.backInService, false)}`
        : 'Out-of-order dates changed'
    case 'room.back_in_service':
      return after.ended === 'removed' ? 'Out of order removed' : 'Back in service'
    default:
      return null
  }
}

async function historyOf(db: Reader, access: Access, row: WorkOrderRow) {
  const events = await db
    .select({
      action: auditEvents.action,
      actorName: auditEvents.actorName,
      createdAt: auditEvents.createdAt,
      after: auditEvents.after,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, access.organizationId),
        or(
          and(eq(auditEvents.entityType, 'work_order'), eq(auditEvents.entityId, row.id)),
          row.roomId
            ? and(
                eq(auditEvents.entityType, 'room'),
                eq(auditEvents.entityId, row.roomId),
                sql`${auditEvents.after}->>'workOrderId' = ${row.id}`,
              )
            : undefined,
        ),
      ),
    )
    .orderBy(asc(auditEvents.createdAt))
  return events.flatMap((event) => {
    const text = historyText(event)
    return text
      ? [{ at: event.createdAt.toISOString(), byName: event.actorName ?? 'Vento', text }]
      : []
  })
}

export async function workOrderDetail(
  db: Reader,
  access: Access,
  row: WorkOrderRow,
): Promise<WorkOrderDetail> {
  const hotel = await readBookingHotel(db, access, row.propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const D = hotel.businessDate
  const [room] = row.roomId
    ? await db.select({ number: rooms.number }).from(rooms).where(eq(rooms.id, row.roomId))
    : []
  // One after another: inside a write's transaction these share one connection.
  const occupancy = await occupancyOf(db, scope, row.roomId ? [row.roomId] : [], D)
  const periods = await linkedPeriods(db, scope, [row.id], D)
  const other = row.roomId
    ? await db
        .select({ id: roomOutOfOrder.id })
        .from(roomOutOfOrder)
        .where(
          and(
            eq(roomOutOfOrder.roomId, row.roomId),
            eq(roomOutOfOrder.status, 'active'),
            lte(roomOutOfOrder.fromDate, D),
            gt(roomOutOfOrder.backInService, D),
            or(isNull(roomOutOfOrder.workOrderId), ne(roomOutOfOrder.workOrderId, row.id)),
          ),
        )
        .limit(1)
    : []
  const history = await historyOf(db, access, row)
  const people = await hotelPeople(db, scope)
  const period = periods.get(row.id)
  const card = cardOf({ ...row, roomNumber: room?.number ?? null }, occupancy, period)
  const manage = can(access, 'work_order.manage')
  return {
    ...card,
    propertyId: row.propertyId,
    businessDate: D,
    cost: row.cost,
    currency: row.currency,
    outOfOrder: period && room ? toView(period, room.number) : null,
    roomOutOfOrderOther: other.length > 0,
    history,
    people,
    can: {
      manage,
      outOfOrder: manage && can(access, 'room.out_of_order'),
      photo:
        manage || (row.reportedByMemberId === access.memberId && can(access, 'work_order.report')),
    },
  }
}

export async function getWorkOrder(
  db: Pick<Database, 'select'>,
  access: Access,
  input: { id: string },
): Promise<WorkOrderDetail> {
  requireManage(access)
  const row = await findWorkOrder(db, access, input.id)
  return workOrderDetail(db, access, row)
}

// The hotel's rooms to pick from on New work order: active rooms, by floor and number.
export async function workOrderRooms(
  db: Pick<Database, 'select'>,
  access: Access,
  input: BoardInput,
) {
  requireReport(access)
  const ask = boardInputSchema.parse(input)
  const hotel = await loadBookingHotel(db, access, ask.propertyId)
  const list = await hotelRooms(
    db,
    { organizationId: access.organizationId, propertyId: hotel.id },
    { connections: false },
  )
  return list.map((room) => ({ id: room.id, number: room.number, floor: room.floor }))
}
