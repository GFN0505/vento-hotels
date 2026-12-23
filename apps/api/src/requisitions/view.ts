// Reading requisitions and transfers (spec: "User flow", "Pages"): a hotel's requisitions, newest
// first, filtered by status (To approve = submitted, To issue = approved) and paginated; one
// requisition with its lines (asked, issued, still to issue), its issues and what the reader may do
// now; a hotel's transfers out and in; one transfer; and what New requisition and New transfer
// offer. Values show only with stock.approve_count or ledger.view, and on hand never shows here.
import {
  dec,
  FNB_DEPARTMENTS,
  type ListRequisitionsInput,
  type ListTransfersInput,
  listRequisitionsSchema,
  listTransfersSchema,
  type RequisitionDetail,
  type RequisitionList,
  type RequisitionOptions,
  type TransferDetail,
  type TransferList,
  type TransferOptions,
  toAmount,
  toIssue,
} from '@vento/shared'
import { and, asc, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { ledgerJournals } from '../db/schema/ledger.ts'
import {
  requisitionLines,
  requisitions,
  stockIssueLines,
  stockIssues,
  stockTransferLines,
  stockTransfers,
} from '../db/schema/requisitions.ts'
import { stockItems, storeItems, stores } from '../db/schema/stores.ts'
import { properties } from '../db/schema/tenancy.ts'
import { loadOrderHotel } from '../purchase-orders/context.ts'
import { seesQuantities } from '../stores/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  findRequisition,
  findTransfer,
  issuedByLine,
  linesOf,
  type Reader,
  type RequisitionRow,
  requireRaise,
  requireRead,
  requireTransfer,
  requireTransferRead,
  seesValues,
  worksAt,
} from './context.ts'
import { onHandFor } from './stock-check.ts'

const shown = (access: Access, value: string) => (seesValues(access) ? toAmount(value) : null)

// --- Requisitions ----------------------------------------------------------------------------------

export async function listRequisitions(
  db: Reader,
  access: Access,
  raw: ListRequisitionsInput,
): Promise<RequisitionList> {
  requireRead(access)
  const input = listRequisitionsSchema.parse(raw)
  const hotel = await loadOrderHotel(db, access, input.propertyId, { archivedToo: true })
  const where = and(
    eq(requisitions.organizationId, access.organizationId),
    eq(requisitions.propertyId, hotel.id),
    input.status ? eq(requisitions.status, input.status) : undefined,
  )
  const [total] = await db.select({ n: count() }).from(requisitions).where(where)
  const rows = await db
    .select({
      id: requisitions.id,
      number: requisitions.number,
      status: requisitions.status,
      storeName: stores.name,
      department: requisitions.department,
      requestDate: requisitions.requestDate,
      raisedByName: requisitions.raisedByName,
      lines: sql<number>`(select count(*)::int from ${requisitionLines} l where l.requisition_id = ${requisitions.id})`,
    })
    .from(requisitions)
    .innerJoin(stores, eq(stores.id, requisitions.storeId))
    .where(where)
    .orderBy(desc(requisitions.createdAt), desc(requisitions.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  return {
    items: rows.map((r) => ({ ...r, lines: Number(r.lines) })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
    hotelName: hotel.name,
    can: { raise: can(access, 'requisition.raise') },
  }
}

async function issuesOf(
  db: Reader,
  access: Access,
  requisitionId: string,
): Promise<RequisitionDetail['issues']> {
  const rows = await db
    .select({ issue: stockIssues, journalNumber: ledgerJournals.number })
    .from(stockIssues)
    .leftJoin(ledgerJournals, eq(ledgerJournals.id, stockIssues.journalId))
    .where(eq(stockIssues.requisitionId, requisitionId))
    .orderBy(asc(stockIssues.createdAt))
  if (rows.length === 0) return []
  const lines = await db
    .select()
    .from(stockIssueLines)
    .where(
      inArray(
        stockIssueLines.issueId,
        rows.map((r) => r.issue.id),
      ),
    )
    .orderBy(asc(stockIssueLines.lineNo))
  const values = seesValues(access)
  return rows.map(({ issue, journalNumber }) => ({
    id: issue.id,
    businessDate: issue.businessDate,
    issuedByName: issue.issuedByName,
    nothingMore: issue.nothingMore,
    value: shown(access, issue.value),
    journalNumber: values ? (journalNumber ?? null) : null,
    lines: lines
      .filter((l) => l.issueId === issue.id)
      .map((l) => ({
        name: l.itemName,
        issueUnit: l.issueUnit,
        quantity: dec(l.quantity).toFixed(3),
        value: shown(access, l.value),
      })),
  }))
}

// What the reader may do on a requisition now (the server checks each again).
function allowed(access: Access, row: RequisitionRow, nothingIssued: boolean) {
  const mine = row.raisedByMemberId === access.memberId
  const approver =
    can(access, 'requisition.approve') &&
    !access.deviceId &&
    !mine &&
    (access.role !== 'fnb_manager' || FNB_DEPARTMENTS.includes(row.department))
  return {
    edit: can(access, 'requisition.raise') && mine && row.status === 'draft',
    submit: can(access, 'requisition.raise') && mine && row.status === 'draft',
    approve: approver && row.status === 'submitted',
    decline: approver && row.status === 'submitted',
    cancel:
      (row.status === 'draft' || row.status === 'submitted'
        ? mine && can(access, 'requisition.raise')
        : false) ||
      (approver && ['submitted', 'approved'].includes(row.status) && nothingIssued),
    issue: can(access, 'stock.issue') && !mine && row.status === 'approved',
  }
}

export async function requisitionView(
  db: Reader,
  access: Access,
  requisitionId: string,
): Promise<RequisitionDetail> {
  requireRead(access)
  const row = await findRequisition(db, access, requisitionId)
  const hotel = await loadOrderHotel(db, access, row.propertyId, { archivedToo: true })
  const [store] = await db
    .select({ name: stores.name })
    .from(stores)
    .where(eq(stores.id, row.storeId))
  const lines = await linesOf(db, row.id)
  const issued = await issuedByLine(db, row.id)
  const nothingIssued = [...issued.values()].every((q) => dec(q).isZero())
  const done = row.status === 'issued' || row.status === 'cancelled'
  // D35: what the store holds now, beside what is asked (blind counters see only "short").
  const held = done
    ? new Map<string, string>()
    : await onHandFor(
        db,
        row.storeId,
        lines.map((l) => l.storeItemId),
      )
  const shows = seesQuantities(access)
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    version: row.version,
    propertyId: row.propertyId,
    hotelName: hotel.name,
    storeId: row.storeId,
    storeName: store?.name ?? '',
    department: row.department,
    note: row.note,
    requestDate: row.requestDate,
    raisedByName: row.raisedByName,
    raisedByMe: row.raisedByMemberId === access.memberId,
    approvedByName: row.approvedAt ? row.approvedByName : null,
    declined:
      row.status === 'draft' && row.declinedByName && row.declineComment
        ? { byName: row.declinedByName, comment: row.declineComment }
        : null,
    cancelled:
      row.status === 'cancelled' && row.cancelledByName && row.cancelReason
        ? { byName: row.cancelledByName, reason: row.cancelReason }
        : null,
    nothingMore: row.nothingMore,
    lines: lines.map((l) => {
      const got = issued.get(l.id) ?? '0.000'
      const left = done ? '0.000' : toIssue(l.quantity, got)
      const onHand = held.get(l.storeItemId) ?? '0'
      return {
        id: l.id,
        storeItemId: l.storeItemId,
        name: l.itemName,
        issueUnit: l.issueUnit,
        asked: dec(l.quantity).toFixed(3),
        issued: got,
        toIssue: left,
        onHand: shows && !done ? dec(onHand).toFixed(3) : null,
        short: !done && dec(left).greaterThan(onHand),
      }
    }),
    issues: await issuesOf(db, access, row.id),
    can: allowed(access, row, nothingIssued),
  }
}

// What New requisition offers at a hotel: its active stores with their active items.
async function storesWithItems(db: Reader, access: Access, propertyId: string) {
  const items = await db
    .select({
      storeId: stores.id,
      storeName: stores.name,
      storeItemId: storeItems.id,
      name: stockItems.name,
      issueUnit: stockItems.issueUnit,
    })
    .from(stores)
    .leftJoin(storeItems, and(eq(storeItems.storeId, stores.id), isNull(storeItems.removedAt)))
    .leftJoin(stockItems, and(eq(stockItems.id, storeItems.itemId), isNull(stockItems.archivedAt)))
    .where(
      and(
        eq(stores.organizationId, access.organizationId),
        eq(stores.propertyId, propertyId),
        isNull(stores.archivedAt),
      ),
    )
    .orderBy(asc(sql`lower(${stores.name})`), asc(sql`lower(${stockItems.name})`))
  const ids = [...new Set(items.map((i) => i.storeId))]
  return ids.map((id) => ({
    id,
    name: items.find((i) => i.storeId === id)?.storeName ?? '',
    items: items.flatMap((i) =>
      i.storeId === id && i.storeItemId && i.name && i.issueUnit
        ? [{ storeItemId: i.storeItemId, name: i.name, issueUnit: i.issueUnit }]
        : [],
    ),
  }))
}

export async function requisitionOptions(
  db: Reader,
  access: Access,
  propertyId: string,
): Promise<RequisitionOptions> {
  requireRaise(access)
  const hotel = await loadOrderHotel(db, access, propertyId)
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    stores: await storesWithItems(db, access, hotel.id),
  }
}

// --- Transfers -------------------------------------------------------------------------------------

const fromStore = alias(stores, 'from_store')
const toStore = alias(stores, 'to_store')
const fromHotel = alias(properties, 'from_hotel')
const toHotel = alias(properties, 'to_hotel')

const shortOf = sql<string>`coalesce((select sum(l.quantity - coalesce(l.received, l.quantity))
  from ${stockTransferLines} l where l.transfer_id = ${stockTransfers.id}), 0)::text`

export async function listTransfers(
  db: Reader,
  access: Access,
  raw: ListTransfersInput,
): Promise<TransferList> {
  requireTransferRead(access)
  const input = listTransfersSchema.parse(raw)
  const hotel = await loadOrderHotel(db, access, input.propertyId, { archivedToo: true })
  const here = or(
    eq(stockTransfers.propertyId, hotel.id),
    eq(stockTransfers.toPropertyId, hotel.id),
  )
  const filter =
    input.filter === 'to_receive'
      ? and(eq(stockTransfers.toPropertyId, hotel.id), eq(stockTransfers.status, 'sent'))
      : input.filter
        ? eq(stockTransfers.status, input.filter)
        : undefined
  const where = and(eq(stockTransfers.organizationId, access.organizationId), here, filter)
  const [total] = await db.select({ n: count() }).from(stockTransfers).where(where)
  const rows = await db
    .select({
      id: stockTransfers.id,
      number: stockTransfers.number,
      status: stockTransfers.status,
      propertyId: stockTransfers.propertyId,
      toPropertyId: stockTransfers.toPropertyId,
      storeId: stockTransfers.storeId,
      toStoreId: stockTransfers.toStoreId,
      fromStoreName: fromStore.name,
      toStoreName: toStore.name,
      fromHotelName: fromHotel.name,
      toHotelName: toHotel.name,
      sentDate: stockTransfers.sentDate,
      short: shortOf,
      lines: sql<number>`(select count(*)::int from ${stockTransferLines} l where l.transfer_id = ${stockTransfers.id})`,
    })
    .from(stockTransfers)
    .innerJoin(fromStore, eq(fromStore.id, stockTransfers.storeId))
    .innerJoin(toStore, eq(toStore.id, stockTransfers.toStoreId))
    .innerJoin(fromHotel, eq(fromHotel.id, stockTransfers.propertyId))
    .innerJoin(toHotel, eq(toHotel.id, stockTransfers.toPropertyId))
    .where(where)
    .orderBy(desc(stockTransfers.createdAt), desc(stockTransfers.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize)
  return {
    items: rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      from: {
        propertyId: r.propertyId,
        hotelName: r.fromHotelName,
        storeId: r.storeId,
        storeName: r.fromStoreName,
      },
      to: {
        propertyId: r.toPropertyId,
        hotelName: r.toHotelName,
        storeId: r.toStoreId,
        storeName: r.toStoreName,
      },
      sentDate: r.sentDate,
      lines: Number(r.lines),
      shortQuantity: r.status === 'received' ? dec(r.short).toFixed(3) : '0.000',
      incoming: r.toPropertyId === hotel.id && r.propertyId !== hotel.id,
    })),
    page: input.page,
    pageSize: input.pageSize,
    total: total?.n ?? 0,
    hotelName: hotel.name,
    can: { send: can(access, 'stock.transfer') && worksAt(access, hotel.id) },
  }
}

export async function transferView(
  db: Reader,
  access: Access,
  transferId: string,
): Promise<TransferDetail> {
  requireTransferRead(access)
  const row = await findTransfer(db, access, transferId)
  const [names] = await db
    .select({
      fromStoreName: fromStore.name,
      toStoreName: toStore.name,
      fromHotelName: fromHotel.name,
      toHotelName: toHotel.name,
    })
    .from(stockTransfers)
    .innerJoin(fromStore, eq(fromStore.id, stockTransfers.storeId))
    .innerJoin(toStore, eq(toStore.id, stockTransfers.toStoreId))
    .innerJoin(fromHotel, eq(fromHotel.id, stockTransfers.propertyId))
    .innerJoin(toHotel, eq(toHotel.id, stockTransfers.toPropertyId))
    .where(eq(stockTransfers.id, row.id))
  const lines = await db
    .select()
    .from(stockTransferLines)
    .where(eq(stockTransferLines.transferId, row.id))
    .orderBy(asc(stockTransferLines.lineNo))
  const journalIds = [row.sendJournalId, row.receiveJournalId, row.cancelJournalId].filter(
    (id): id is string => id !== null,
  )
  const journals = journalIds.length
    ? await db
        .select({ id: ledgerJournals.id, number: ledgerJournals.number })
        .from(ledgerJournals)
        .where(inArray(ledgerJournals.id, journalIds))
    : []
  const values = seesValues(access)
  const numberOf = (id: string | null) =>
    values && id ? (journals.find((j) => j.id === id)?.number ?? null) : null
  const short = lines.reduce(
    (sum, l) => sum.plus(l.received === null ? 0 : dec(l.quantity).minus(l.received)),
    dec('0'),
  )
  const open = row.status === 'sent'
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    from: {
      propertyId: row.propertyId,
      hotelName: names?.fromHotelName ?? '',
      storeId: row.storeId,
      storeName: names?.fromStoreName ?? '',
    },
    to: {
      propertyId: row.toPropertyId,
      hotelName: names?.toHotelName ?? '',
      storeId: row.toStoreId,
      storeName: names?.toStoreName ?? '',
    },
    betweenHotels: row.propertyId !== row.toPropertyId,
    note: row.note,
    sentByName: row.sentByName,
    sentAt: row.createdAt.toISOString(),
    sentBusinessDate: row.sentBusinessDate,
    received:
      row.status === 'received' && row.receivedByName && row.receivedBusinessDate
        ? {
            byName: row.receivedByName,
            businessDate: row.receivedBusinessDate,
            reason: row.receiveReason,
          }
        : null,
    cancelled:
      row.status === 'cancelled' && row.cancelledByName && row.cancelReason
        ? { byName: row.cancelledByName, reason: row.cancelReason }
        : null,
    lines: lines.map((l) => ({
      id: l.id,
      name: l.itemName,
      issueUnit: l.issueUnit,
      sent: dec(l.quantity).toFixed(3),
      received: l.received === null ? null : dec(l.received).toFixed(3),
      short: l.received === null ? null : dec(l.quantity).minus(l.received).toFixed(3),
      unitCost: values ? dec(l.unitCost).toFixed(4) : null,
      sentValue: shown(access, l.value),
      receivedValue: l.receivedValue === null ? null : shown(access, l.receivedValue),
    })),
    shortQuantity: short.toFixed(3),
    sentValue: shown(access, row.sentValue),
    shortValue: row.shortValue === null ? null : shown(access, row.shortValue),
    journals: {
      send: numberOf(row.sendJournalId),
      receive: numberOf(row.receiveJournalId),
      cancel: numberOf(row.cancelJournalId),
    },
    can: {
      receive:
        open &&
        (can(access, 'stock.transfer') || can(access, 'stock.receive')) &&
        worksAt(access, row.toPropertyId),
      cancel: open && can(access, 'stock.transfer') && worksAt(access, row.propertyId),
    },
  }
}

// What New transfer offers at a hotel: its active stores and items to send from, and every active
// store of its company's active hotels to send to (another company's are never offered).
export async function transferOptions(
  db: Reader,
  access: Access,
  propertyId: string,
): Promise<TransferOptions> {
  requireTransfer(access)
  const hotel = await loadOrderHotel(db, access, propertyId)
  const destinations = await db
    .select({
      storeId: stores.id,
      storeName: stores.name,
      propertyId: properties.id,
      hotelName: properties.name,
    })
    .from(stores)
    .innerJoin(properties, eq(properties.id, stores.propertyId))
    .where(
      and(
        eq(stores.organizationId, access.organizationId),
        eq(properties.entityId, hotel.entityId),
        isNull(stores.archivedAt),
        isNull(properties.archivedAt),
      ),
    )
    .orderBy(
      sql`${properties.id} <> ${hotel.id}`,
      asc(sql`lower(${properties.name})`),
      asc(sql`lower(${stores.name})`),
    )
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    stores: await storesWithItems(db, access, hotel.id),
    destinations,
  }
}
