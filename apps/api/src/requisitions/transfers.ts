// Transfers (spec: "Transfer", "Send", "Receive", "Average cost at the receiving store",
// "Shortfall", "Transfer journals", "Cancel a transfer"): from a store to another store of the same
// hotel, or of another hotel of the same company (another company is refused). Send moves the stock
// out at the sending store's average cost A_s (`transfer_out`, −q, value V_s = q × A_s rounded once)
// and, between hotels, moves its value in the ledger from the sending hotel to the receiving one.
// Receive (once, at the receiving hotel) moves r in at A_s (`transfer_in`, V_r = r × A_s rounded
// once), recomputes the receiving store's average cost as a receipt does, and posts any shortfall
// V_s − V_r (Dr cost, Cr stock), the exception `transfer_short`. Cancel, before it is received,
// reverses the `transfer_out` movements at the same cost and the Send journal.
import {
  averageAfter,
  calendarDateIn,
  dec,
  newId,
  type ReceiveTransferInput,
  receiveTransferSchema,
  type SendTransferInput,
  STOCK_CATEGORY_DEPARTMENTS,
  sendTransferSchema,
  shortWords,
  stockValue,
  type TransferDetail,
  toAmount,
  transferNumber,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { stockTransferLines, stockTransfers } from '../db/schema/requisitions.ts'
import { stockMovements, storeItems, stores } from '../db/schema/stores.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import { takeNumber } from '../purchase-orders/context.ts'
import { loadStore, type StoreRow, seesQuantities } from '../stores/context.ts'
import { checkPin } from '../stores/count.ts'
import type { Access } from '../tenancy/access.ts'
import {
  activeStoreItems,
  type Db,
  findTransfer,
  lockItems,
  lockTransfer,
  type Reader,
  requireTransfer,
  requireTransferReceive,
  type Tx,
  worksAt,
} from './context.ts'
import {
  cancelElsewhere,
  idempotencyConflict,
  itemNotInStore,
  notEnoughStock,
  reasonRequired,
  receiveElsewhere,
  receiveEveryLine,
  receiveOverSent,
  storeArchived,
  storeNotFound,
  transferNotCancellable,
  transferNotFound,
  transferNotReceivable,
  transferOtherCompany,
  transferSameStore,
} from './errors.ts'
import { costJournalLines, moveJournalLines, postStockJournal, revaluationLines } from './ledger.ts'
import { onHandFor } from './stock-check.ts'
import { transferView } from './view.ts'

const finance = (access: Access) => access.features.includes('finance')

// "Main store → Kora Ikeja GRA" (another hotel) or "Main store → Kitchen store" (the same one).
const routeWords = (from: string, to: { storeName: string; hotelName: string }, same: boolean) =>
  `${from} → ${same ? to.storeName : to.hotelName}`

// --- Send ------------------------------------------------------------------------------------------

async function bySendKey(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select({ id: stockTransfers.id, by: stockTransfers.sentByMemberId })
    .from(stockTransfers)
    .where(
      and(
        eq(stockTransfers.organizationId, access.organizationId),
        eq(stockTransfers.idempotencyKey, key),
      ),
    )
  if (row && row.by !== access.memberId) throw idempotencyConflict()
  return row
}

// The store sent to: any active store of the organization (the member needn't work there), whose
// hotel is of the sending hotel's company.
async function destination(db: Reader, access: Access, from: StoreRow, toStoreId: string) {
  const [to] = await db
    .select({
      id: stores.id,
      name: stores.name,
      propertyId: stores.propertyId,
      archivedAt: stores.archivedAt,
      hotelName: properties.name,
      entityId: properties.entityId,
      hotelArchivedAt: properties.archivedAt,
    })
    .from(stores)
    .innerJoin(properties, eq(properties.id, stores.propertyId))
    .innerJoin(entities, eq(entities.id, properties.entityId))
    .where(and(eq(stores.id, toStoreId), eq(stores.organizationId, access.organizationId)))
  if (!to) throw storeNotFound()
  if (to.id === from.id) throw transferSameStore()
  if (to.entityId !== from.entityId) throw transferOtherCompany()
  if (to.archivedAt || to.hotelArchivedAt) throw storeArchived(to.name)
  return to
}

async function holdDestination(
  tx: Reader,
  access: Access,
  to: { id: string; name: string },
): Promise<void> {
  const [row] = await tx
    .select({ archivedAt: stores.archivedAt })
    .from(stores)
    .where(and(eq(stores.id, to.id), eq(stores.organizationId, access.organizationId)))
    .for('share')
  if (!row) throw storeNotFound()
  if (row.archivedAt) throw storeArchived(to.name)
}

export async function sendTransfer(
  db: Db,
  access: Access,
  raw: SendTransferInput,
): Promise<TransferDetail> {
  requireTransfer(access)
  const input = sendTransferSchema.parse(raw)
  const replay = await bySendKey(db, access, input.idempotencyKey)
  if (replay) return transferView(db, access, replay.id)
  const peek = await loadStore(db, access, input.fromStoreId, { active: true })
  const to = await destination(db, access, peek, input.toStoreId)
  const found = await activeStoreItems(
    db,
    peek.id,
    input.lines.map((l) => l.storeItemId),
  )
  for (const f of found) {
    if (f.problem) throw itemNotInStore(f.problem === 'archived' ? f.item?.name : undefined)
  }
  // D39: for those who see quantities, too much is refused before the PIN is checked (and again
  // under the lock below), so a wrong quantity never costs a PIN try. A blind counter gets no
  // answer before the PIN: refused or not, it would tell them what the store holds without a PIN
  // try spent; they hear about it only from the check under the lock, after their PIN.
  if (seesQuantities(access)) {
    const held = await onHandFor(
      db,
      peek.id,
      input.lines.map((l) => l.storeItemId),
    )
    for (const l of input.lines) {
      if (dec(l.quantity).greaterThan(held.get(l.storeItemId) ?? '0')) {
        const name = found.find((f) => f.id === l.storeItemId)?.item?.name ?? 'that item'
        throw notEnoughStock(name, peek.name, 'Send')
      }
    }
  }
  await checkPin(db, access, peek, input.pin, 'Transfer')
  const id = newId()
  try {
    await db.transaction(async (tx) => {
      // Stores lock in id order, so two sends in opposite directions can't deadlock; the share
      // lock keeps the destination from being archived until this transfer is in.
      const toFirst = to.id < input.fromStoreId
      if (toFirst) await holdDestination(tx, access, to)
      const from = await loadStore(tx, access, input.fromStoreId, { lock: true, active: true })
      if (!toFirst) await holdDestination(tx, access, to)
      const held = await lockItems(
        tx,
        input.lines.map((l) => l.storeItemId),
      )
      const computed = input.lines.map((l, index) => {
        const item = held.find((h) => h.id === l.storeItemId)
        if (!item || item.storeId !== from.id || item.removedAt || item.archivedAt) {
          throw itemNotInStore(item?.name)
        }
        if (dec(l.quantity).greaterThan(item.onHand)) {
          throw notEnoughStock(item.name, from.name, 'Send')
        }
        const cost = dec(item.averageCost).toFixed(4)
        return { index, item, quantity: l.quantity, cost, value: stockValue(l.quantity, cost) }
      })
      const sentValue = toAmount(computed.reduce((sum, c) => sum.plus(c.value), dec('0')))
      const between = from.propertyId !== to.propertyId
      const [hotel] = await tx
        .select({ prefix: properties.bookingPrefix })
        .from(properties)
        .where(eq(properties.id, from.propertyId))
      const number = transferNumber(
        hotel?.prefix ?? '',
        await takeNumber(tx, access, from.propertyId, 'transfer'),
      )
      const memo = `${number} · ${routeWords(from.name, { storeName: to.name, hotelName: to.hotelName }, !between)}`
      // Same hotel: same account and hotel on both sides, so nothing posts on Send.
      const journal =
        between && finance(access)
          ? await postStockJournal(tx, access, {
              entityId: from.entityId,
              date: from.businessDate,
              memo,
              source: 'stock_transfer',
              idempotencyKey: input.idempotencyKey,
              lines: (accounts) =>
                moveJournalLines(
                  accounts,
                  computed.map((c) => ({
                    item: c.item.name,
                    category: c.item.category,
                    value: c.value,
                  })),
                  to.propertyId,
                  from.propertyId,
                ),
            })
          : null
      await tx.insert(stockTransfers).values({
        id,
        organizationId: access.organizationId,
        propertyId: from.propertyId,
        storeId: from.id,
        toPropertyId: to.propertyId,
        toStoreId: to.id,
        entityId: from.entityId,
        number,
        sentDate: calendarDateIn(from.timeZone),
        sentBusinessDate: from.businessDate,
        note: input.note || null,
        sentValue,
        sentByMemberId: access.memberId,
        sentByName: access.userName,
        sentDeviceId: access.deviceId,
        sendJournalId: journal?.id ?? null,
        idempotencyKey: input.idempotencyKey,
      })
      await tx.insert(stockTransferLines).values(
        computed.map((c) => ({
          organizationId: access.organizationId,
          transferId: id,
          lineNo: c.index + 1,
          storeItemId: c.item.id,
          itemId: c.item.itemId,
          itemName: c.item.name,
          category: c.item.category,
          issueUnit: c.item.issueUnit,
          quantity: c.quantity,
          unitCost: c.cost,
          value: c.value,
        })),
      )
      await tx.insert(stockMovements).values(
        computed.map((c) => ({
          organizationId: access.organizationId,
          propertyId: from.propertyId,
          storeId: from.id,
          itemId: c.item.itemId,
          storeItemId: c.item.id,
          kind: 'transfer_out' as const,
          quantity: dec(c.quantity).negated().toFixed(3),
          unitCost: c.cost,
          value: toAmount(dec(c.value).negated()),
          businessDate: from.businessDate,
          transferId: id,
          byMemberId: access.memberId,
          byName: access.userName,
          deviceId: access.deviceId,
        })),
      )
      await recordAudit(tx, access, {
        action: 'transfer.sent',
        entityType: 'stock_transfer',
        entityId: id,
        propertyId: from.propertyId,
        businessDate: from.businessDate,
        after: {
          number,
          fromStoreName: from.name,
          fromHotelName: from.hotelName,
          toStoreName: to.name,
          toHotelName: to.hotelName,
          sentValue,
          journalNumber: journal?.number ?? null,
          lines: computed.map((c) => ({
            item: c.item.name,
            quantity: c.quantity,
            unit: c.item.issueUnit,
            unitCost: c.cost,
            value: c.value,
          })),
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await bySendKey(db, access, input.idempotencyKey)
      if (again) return transferView(db, access, again.id)
    }
    throw error
  }
  return transferView(db, access, id)
}

// --- Receive ---------------------------------------------------------------------------------------

async function byReceiveKey(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select({ id: stockTransfers.id, by: stockTransfers.receivedByMemberId })
    .from(stockTransfers)
    .where(
      and(
        eq(stockTransfers.organizationId, access.organizationId),
        eq(stockTransfers.receiveIdempotencyKey, key),
      ),
    )
  if (row && row.by !== access.memberId) throw idempotencyConflict()
  return row
}

// The receiving store's item for each item, made (no levels) when the item isn't there yet, or
// brought back if it was taken out. Under the receiving store's lock.
async function receivingItems(tx: Tx, access: Access, store: StoreRow, itemIds: string[]) {
  const existing = await tx
    .select({ id: storeItems.id, itemId: storeItems.itemId, removedAt: storeItems.removedAt })
    .from(storeItems)
    .where(and(eq(storeItems.storeId, store.id), inArray(storeItems.itemId, itemIds)))
  const ids = new Map(existing.map((e) => [e.itemId, e.id]))
  const missing = itemIds.filter((itemId) => !ids.has(itemId))
  if (missing.length) {
    const made = await tx
      .insert(storeItems)
      .values(
        missing.map((itemId) => ({
          organizationId: access.organizationId,
          propertyId: store.propertyId,
          storeId: store.id,
          itemId,
        })),
      )
      .returning({ id: storeItems.id, itemId: storeItems.itemId })
    for (const m of made) ids.set(m.itemId, m.id)
  }
  const removed = existing.filter((e) => e.removedAt).map((e) => e.id)
  if (removed.length) {
    await tx
      .update(storeItems)
      .set({ removedAt: null, updatedAt: new Date() })
      .where(inArray(storeItems.id, removed))
  }
  return ids
}

export async function receiveTransfer(
  db: Db,
  access: Access,
  raw: ReceiveTransferInput,
): Promise<TransferDetail> {
  requireTransferReceive(access)
  const input = receiveTransferSchema.parse(raw)
  const replay = await byReceiveKey(db, access, input.idempotencyKey)
  if (replay) {
    if (replay.id !== input.transferId) throw idempotencyConflict()
    return transferView(db, access, replay.id)
  }
  const current = await findTransfer(db, access, input.transferId)
  if (current.status !== 'sent') throw transferNotReceivable()
  const peek = await loadStore(db, access, current.toStoreId).catch(() => null)
  if (!peek || !worksAt(access, current.toPropertyId)) {
    const [hotel] = await db
      .select({ name: properties.name })
      .from(properties)
      .where(eq(properties.id, current.toPropertyId))
    throw receiveElsewhere(hotel?.name ?? 'the receiving hotel')
  }
  const lines = await db
    .select()
    .from(stockTransferLines)
    .where(eq(stockTransferLines.transferId, current.id))
    .orderBy(asc(stockTransferLines.lineNo))
  const typed = new Map(input.lines.map((l) => [l.lineId, l.quantity]))
  if (lines.some((l) => !typed.has(l.id)) || typed.size !== lines.length) throw receiveEveryLine()
  let short = false
  for (const line of lines) {
    const r = dec(typed.get(line.id) ?? '0')
    if (r.greaterThan(line.quantity)) throw receiveOverSent()
    if (r.lessThan(line.quantity)) short = true
  }
  const reason = input.reason?.trim() ?? ''
  if (short && reason.length < 3) throw reasonRequired()
  await checkPin(db, access, peek, input.pin, 'Transfer received')
  try {
    await db.transaction(async (tx) => {
      const store = await loadStore(tx, access, current.toStoreId, { lock: true })
      const row = await lockTransfer(tx, access.organizationId, current.id)
      if (row.status !== 'sent') throw transferNotReceivable()
      const ids = await receivingItems(tx, access, store, [...new Set(lines.map((l) => l.itemId))])
      const held = await lockItems(tx, [...ids.values()])
      const computed = lines.map((line) => {
        const received = dec(typed.get(line.id) ?? '0').toFixed(3)
        const toId = ids.get(line.itemId)
        const item = held.find((h) => h.id === toId)
        if (!item) throw itemNotInStore(line.itemName)
        const value = stockValue(received, line.unitCost)
        const moves = dec(received).greaterThan(0)
        const after = moves
          ? averageAfter({
              onHand: dec(item.onHand).toFixed(3),
              average: dec(item.averageCost).toFixed(4),
              quantity: received,
              value,
            })
          : null
        // The difference of the two rounded values, so the books balance to the kobo.
        const shortValue = toAmount(dec(line.value).minus(value))
        return { line, item, received, value, after, shortValue }
      })
      const receivedValue = toAmount(computed.reduce((s, c) => s.plus(c.value), dec('0')))
      const shortValue = toAmount(dec(row.sentValue).minus(receivedValue))
      const shortQuantity = computed
        .reduce((s, c) => s.plus(dec(c.line.quantity).minus(c.received)), dec('0'))
        .toFixed(3)
      const same = row.propertyId === row.toPropertyId
      const [fromStore] = await tx
        .select({ name: stores.name })
        .from(stores)
        .where(eq(stores.id, row.storeId))
      const route = routeWords(
        fromStore?.name ?? '',
        { storeName: store.name, hotelName: store.hotelName },
        same,
      )
      const revalued = computed.some((c) => c.after && !dec(c.after.revaluation).isZero())
      const journal =
        finance(access) && (!dec(shortValue).isZero() || revalued)
          ? await postStockJournal(tx, access, {
              entityId: row.entityId,
              date: store.businessDate,
              memo: `${row.number} · ${route} · ${dec(shortValue).isZero() ? 'revalued' : 'short'}`,
              source: 'stock_transfer',
              idempotencyKey: input.idempotencyKey,
              lines: (accounts) => [
                ...costJournalLines(
                  accounts,
                  computed.map((c) => ({
                    item: c.line.itemName,
                    category: c.line.category,
                    value: c.shortValue,
                  })),
                  store.propertyId,
                  (category) => STOCK_CATEGORY_DEPARTMENTS[category],
                ),
                ...revaluationLines(
                  accounts,
                  computed.map((c) => ({
                    item: c.line.itemName,
                    category: c.line.category,
                    value: c.value,
                    revaluation: c.after?.revaluation ?? '0.00',
                  })),
                  store.propertyId,
                ),
              ],
            })
          : null
      const moving = computed.filter((c) => c.after)
      if (moving.length) {
        await tx.insert(stockMovements).values(
          moving.map((c) => ({
            organizationId: access.organizationId,
            propertyId: store.propertyId,
            storeId: store.id,
            itemId: c.item.itemId,
            storeItemId: c.item.id,
            kind: 'transfer_in' as const,
            quantity: c.received,
            unitCost: dec(c.line.unitCost).toFixed(4),
            value: c.value,
            businessDate: store.businessDate,
            transferId: row.id,
            byMemberId: access.memberId,
            byName: access.userName,
            deviceId: access.deviceId,
          })),
        )
      }
      for (const c of computed) {
        if (c.after) {
          await tx
            .update(storeItems)
            .set({ averageCost: c.after.average, updatedAt: new Date() })
            .where(eq(storeItems.id, c.item.id))
        }
        await tx
          .update(stockTransferLines)
          .set({
            received: c.received,
            receivedValue: c.value,
            toStoreItemId: c.item.id,
            updatedAt: new Date(),
          })
          .where(eq(stockTransferLines.id, c.line.id))
      }
      const now = new Date()
      await tx
        .update(stockTransfers)
        .set({
          status: 'received',
          receivedAt: now,
          receivedByMemberId: access.memberId,
          receivedByName: access.userName,
          receivedDeviceId: access.deviceId,
          receivedBusinessDate: store.businessDate,
          receiveReason: short ? reason : null,
          receivedValue,
          shortValue,
          receiveJournalId: journal?.id ?? null,
          receiveIdempotencyKey: input.idempotencyKey,
          updatedAt: now,
        })
        .where(eq(stockTransfers.id, row.id))
      const shorts = computed.filter((c) => dec(c.received).lessThan(c.line.quantity))
      await recordAudit(tx, access, {
        action: 'transfer.received',
        entityType: 'stock_transfer',
        entityId: row.id,
        propertyId: store.propertyId,
        businessDate: store.businessDate,
        reason: short ? reason : null,
        before: { status: 'sent' },
        after: {
          number: row.number,
          status: 'received',
          route,
          toStoreName: store.name,
          toHotelName: store.hotelName,
          sentValue: toAmount(row.sentValue),
          receivedValue,
          receivedByName: access.userName,
          journalNumber: journal?.number ?? null,
          lines: computed.map((c) => ({
            item: c.line.itemName,
            sent: dec(c.line.quantity).toFixed(3),
            received: c.received,
            unit: c.line.issueUnit,
            averageAfter: c.after?.average ?? null,
          })),
          ...(short
            ? {
                exception: 'transfer_short',
                liveProperty: store.liveSince !== null,
                shortQuantity,
                shortWords: shortWords(shortQuantity),
                shortValue,
                shortLines: shorts.map((c) => ({
                  item: c.line.itemName,
                  short: dec(c.line.quantity).minus(c.received).toFixed(3),
                  unit: c.line.issueUnit,
                  value: c.shortValue,
                })),
              }
            : {}),
        },
      })
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byReceiveKey(db, access, input.idempotencyKey)
      if (again) return transferView(db, access, again.id)
    }
    throw error
  }
  return transferView(db, access, current.id)
}

// --- Cancel ----------------------------------------------------------------------------------------

export async function cancelTransfer(
  db: Db,
  access: Access,
  input: { transferId: string; reason: string },
): Promise<TransferDetail> {
  requireTransfer(access)
  const current = await findTransfer(db, access, input.transferId)
  if (!worksAt(access, current.propertyId)) {
    const [hotel] = await db
      .select({ name: properties.name })
      .from(properties)
      .where(eq(properties.id, current.propertyId))
    throw cancelElsewhere(hotel?.name ?? 'the sending hotel')
  }
  if (current.status !== 'sent') throw transferNotCancellable()
  await db.transaction(async (tx) => {
    const from = await loadStore(tx, access, current.storeId, { lock: true }).catch(() => {
      throw transferNotFound()
    })
    const row = await lockTransfer(tx, access.organizationId, current.id)
    if (row.status !== 'sent') throw transferNotCancellable()
    const outs = await tx
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.organizationId, access.organizationId),
          eq(stockMovements.transferId, row.id),
          eq(stockMovements.kind, 'transfer_out'),
          isNull(stockMovements.reversesId),
        ),
      )
      .orderBy(asc(stockMovements.storeItemId))
    await lockItems(
      tx,
      outs.map((o) => o.storeItemId),
    )
    // Back at the same cost; the sending store's average cost doesn't change.
    if (outs.length) {
      await tx.insert(stockMovements).values(
        outs.map((o) => ({
          organizationId: access.organizationId,
          propertyId: o.propertyId,
          storeId: o.storeId,
          itemId: o.itemId,
          storeItemId: o.storeItemId,
          kind: 'transfer_out' as const,
          quantity: dec(o.quantity).negated().toFixed(3),
          unitCost: o.unitCost,
          value: toAmount(dec(o.value).negated()),
          businessDate: from.businessDate,
          transferId: row.id,
          reversesId: o.id,
          byMemberId: access.memberId,
          byName: access.userName,
          deviceId: access.deviceId,
        })),
      )
    }
    const sent = await tx
      .select()
      .from(stockTransferLines)
      .where(eq(stockTransferLines.transferId, row.id))
    // The Send journal (between hotels) is reversed, whatever the switch says now.
    const journal = row.sendJournalId
      ? await postStockJournal(tx, access, {
          entityId: row.entityId,
          date: from.businessDate,
          memo: `${row.number} · cancelled`,
          source: 'reversal',
          reversesId: row.sendJournalId,
          reason: input.reason,
          idempotencyKey: newId(),
          lines: (accounts) =>
            moveJournalLines(
              accounts,
              sent.map((l) => ({ item: l.itemName, category: l.category, value: l.value })),
              row.propertyId,
              row.toPropertyId,
            ),
        })
      : null
    const now = new Date()
    await tx
      .update(stockTransfers)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledByName: access.userName,
        cancelReason: input.reason,
        cancelJournalId: journal?.id ?? null,
        updatedAt: now,
      })
      .where(eq(stockTransfers.id, row.id))
    await recordAudit(tx, access, {
      action: 'transfer.cancelled',
      entityType: 'stock_transfer',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: from.businessDate,
      reason: input.reason,
      before: { status: 'sent' },
      after: {
        status: 'cancelled',
        number: row.number,
        sentValue: toAmount(row.sentValue),
        journalNumber: journal?.number ?? null,
      },
    })
  })
  return transferView(db, access, current.id)
}
