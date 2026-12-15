// Receiving at the gate (spec: "Receiving", "Average cost", "Movement", "Receipt journal"): a goods
// received note against an approved, sent or part-received order, with `stock.receive` (a PIN
// session too), a connection, the receiver's PIN and a delivery note photo. Under the hotel (FOR
// SHARE), the store, the order and the store items (FOR UPDATE, in that order) it writes the note
// and its lines, one `receipt` movement per line at V ÷ q, each item's new average cost, the journal
// (finance on), and the order's new status. Receiving above what is still to come needs a reason and
// is the exception `received_over_order`.
import {
  averageAfter,
  dec,
  issueQuantity,
  lineValue,
  quantityText,
  RECEIVABLE_STATUSES,
  type ReceiveGoodsInput,
  receiptNumber,
  receiveGoodsSchema,
  toAmount,
  WORK_ORDER_PHOTO_LINK_SECONDS,
} from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { goodsReceiptLines, goodsReceipts, purchaseOrders } from '../db/schema/purchase-orders.ts'
import { stockItems, stockMovements, storeItems } from '../db/schema/stores.ts'
import { storageOff } from '../lost-and-found/context.ts'
import { checkPhoto } from '../maintenance/report.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { loadStore, onHandOf } from '../stores/context.ts'
import { checkPin } from '../stores/count.ts'
import type { Access } from '../tenancy/access.ts'
import {
  findOrder,
  loadOrderHotel,
  lockOrder,
  orderLines,
  receivedByLine,
  requireRead,
  requireReceive,
  type Tx,
  takeNumber,
} from './context.ts'
import {
  idempotencyConflict,
  itemNotInStore,
  orderNotReceivable,
  overReasonRequired,
  photoRequired,
  receiptNotFound,
  receiveEmpty,
  receiveTooSmall,
} from './errors.ts'
import { postReceiptJournal } from './ledger.ts'
import { orderView } from './view.ts'

export type ReceiveDeps = {
  db: Pick<Database, 'select' | 'execute' | 'transaction'>
  privateStorage?: StorageProvider | undefined
}

async function byKey(db: ReceiveDeps['db'], access: Access, key: string) {
  const [row] = await db
    .select({
      id: goodsReceipts.id,
      orderId: goodsReceipts.orderId,
      by: goodsReceipts.receivedByMemberId,
    })
    .from(goodsReceipts)
    .where(
      and(
        eq(goodsReceipts.organizationId, access.organizationId),
        eq(goodsReceipts.idempotencyKey, key),
      ),
    )
  if (row && row.by !== access.memberId) throw idempotencyConflict()
  return row
}

// The store's items on the receipt FOR UPDATE in id order, with on hand and average cost.
async function lockItems(tx: Tx, ids: string[]) {
  return tx
    .select({
      id: storeItems.id,
      itemId: storeItems.itemId,
      name: stockItems.name,
      averageCost: storeItems.averageCost,
      onHand: onHandOf,
      archivedAt: stockItems.archivedAt,
      removedAt: storeItems.removedAt,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(inArray(storeItems.id, ids))
    .orderBy(asc(storeItems.id))
    .for('update', { of: storeItems })
}

export async function receiveGoods(deps: ReceiveDeps, access: Access, raw: ReceiveGoodsInput) {
  requireReceive(access)
  const input = receiveGoodsSchema.parse(raw)
  const { db } = deps
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) {
    if (replay.orderId !== input.orderId) throw idempotencyConflict()
    return orderView(db, access, replay.orderId)
  }
  const current = await findOrder(db, access, input.orderId)
  if (!RECEIVABLE_STATUSES.includes(current.status)) throw orderNotReceivable(current.status)
  const typed = input.lines.filter((l) => dec(l.quantity).greaterThan(0))
  if (typed.length === 0) throw receiveEmpty()
  // Before the PIN and photo: a line whose issue quantity rounds to 0.000 moves no stock and has no
  // average cost (the lines are fixed once the order is approved, so the check holds in the write).
  const fixed = await orderLines(db, current.id)
  for (const t of typed) {
    const line = fixed.find((l) => l.id === t.orderLineId)
    if (!line) throw itemNotInStore()
    if (!dec(issueQuantity(t.quantity, line.perPurchase)).greaterThan(0)) {
      throw receiveTooSmall(line.itemName)
    }
  }
  if (!input.photo) throw photoRequired()
  const photo = checkPhoto(Buffer.from(input.photo.data, 'base64'))
  if (!deps.privateStorage) throw storageOff()
  const peek = await loadStore(db, access, current.storeId, { active: true })
  await checkPin(db, access, peek, input.pin, 'Receiving')
  // Ids only in the key; stored before the transaction, deleted if it fails.
  const photoKey = `goods-receipts/${access.organizationId}/${current.propertyId}/${input.idempotencyKey}.jpg`
  await deps.privateStorage.put(photoKey, photo.bytes, photo.type)
  try {
    await db.transaction(async (tx) => {
      const store = await loadStore(tx, access, current.storeId, { lock: true, active: true })
      const order = await lockOrder(tx, access.organizationId, input.orderId)
      if (!RECEIVABLE_STATUSES.includes(order.status)) throw orderNotReceivable(order.status)
      const lines = await orderLines(tx, order.id)
      const before = await receivedByLine(tx, order.id)
      const asked = typed.map((t) => {
        const line = lines.find((l) => l.id === t.orderLineId)
        if (!line) throw itemNotInStore()
        const already = before.get(line.id) ?? '0.000'
        const left = dec(line.quantity).minus(already)
        const over = dec(t.quantity).minus(left.isNegative() ? 0 : left)
        return {
          line,
          quantity: dec(t.quantity).toFixed(3),
          over: over.greaterThan(0) ? over : null,
        }
      })
      const overs = asked.filter((a) => a.over)
      const firstOver = overs[0]
      if (firstOver && !input.overReason) throw overReasonRequired(firstOver.line.itemName)
      const held = await lockItems(
        tx,
        asked.map((a) => a.line.storeItemId),
      )
      const hotel = await loadOrderHotel(tx, access, store.propertyId, { archivedToo: true })
      const number = receiptNumber(
        hotel.prefix,
        await takeNumber(tx, access, hotel.id, 'goods_receipt'),
      )
      const computed = asked.map((a, index) => {
        const item = held.find((h) => h.id === a.line.storeItemId)
        if (!item || item.removedAt || item.archivedAt) throw itemNotInStore(a.line.itemName)
        const value = lineValue(a.quantity, a.line.price)
        const issued = issueQuantity(a.quantity, a.line.perPurchase)
        if (!dec(issued).greaterThan(0)) throw receiveTooSmall(a.line.itemName)
        const onHand = dec(item.onHand).toFixed(3)
        const average = dec(item.averageCost).toFixed(4)
        const after = averageAfter({ onHand, average, quantity: issued, value })
        return { ...a, index, item, value, issued, onHand, average, after }
      })
      const value = toAmount(computed.reduce((sum, c) => sum.plus(c.value), dec('0')))
      const memo = `${number} · ${order.number ?? ''} · ${hotel.name}`
      // The ledger is behind the finance switch: a group not using it keeps the movements only.
      const journal = access.features.includes('finance')
        ? await postReceiptJournal(tx, access, {
            entityId: store.entityId,
            propertyId: store.propertyId,
            date: store.businessDate,
            memo,
            values: computed.map((c) => ({
              item: c.line.itemName,
              category: c.line.category,
              value: c.value,
              revaluation: c.after.revaluation,
            })),
            idempotencyKey: input.idempotencyKey,
          })
        : null
      const [receipt] = await tx
        .insert(goodsReceipts)
        .values({
          organizationId: access.organizationId,
          propertyId: store.propertyId,
          entityId: store.entityId,
          storeId: store.id,
          orderId: order.id,
          supplierId: order.supplierId,
          number,
          businessDate: store.businessDate,
          value,
          deliveryNote: input.deliveryNote || null,
          photoKey,
          photoContentType: photo.type,
          overReason: overs.length ? (input.overReason ?? null) : null,
          receivedByMemberId: access.memberId,
          receivedByName: access.userName,
          deviceId: access.deviceId,
          journalId: journal?.id ?? null,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: goodsReceipts.id })
      if (!receipt) throw receiptNotFound()
      await tx.insert(goodsReceiptLines).values(
        computed.map((c) => ({
          organizationId: access.organizationId,
          receiptId: receipt.id,
          orderLineId: c.line.id,
          storeItemId: c.line.storeItemId,
          lineNo: c.index + 1,
          itemName: c.line.itemName,
          category: c.line.category,
          purchaseUnit: c.line.purchaseUnit,
          issueUnit: c.line.issueUnit,
          quantity: c.quantity,
          issueQuantity: c.issued,
          price: c.line.price,
          value: c.value,
          onHandBefore: c.onHand,
          averageBefore: c.average,
          averageAfter: c.after.average,
          revaluation: c.after.revaluation,
          over: c.over !== null,
        })),
      )
      await tx.insert(stockMovements).values(
        computed.map((c) => ({
          organizationId: access.organizationId,
          propertyId: store.propertyId,
          storeId: store.id,
          itemId: c.item.itemId,
          storeItemId: c.item.id,
          kind: 'receipt' as const,
          quantity: c.issued,
          unitCost: dec(c.value).dividedBy(c.issued).toFixed(4),
          value: c.value,
          businessDate: store.businessDate,
          goodsReceiptId: receipt.id,
          byMemberId: access.memberId,
          byName: access.userName,
          deviceId: access.deviceId,
        })),
      )
      for (const c of computed) {
        await tx
          .update(storeItems)
          .set({ averageCost: c.after.average, updatedAt: new Date() })
          .where(eq(storeItems.id, c.item.id))
      }
      const now = await receivedByLine(tx, order.id)
      const full = lines.every((l) => dec(now.get(l.id) ?? '0').greaterThanOrEqualTo(l.quantity))
      const status = full ? 'received' : 'partially_received'
      await tx
        .update(purchaseOrders)
        .set({ status, version: order.version + 1, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, order.id))
      const overValue = toAmount(
        overs.reduce(
          (sum, o) => sum.plus(lineValue((o.over ?? dec('0')).toFixed(3), o.line.price)),
          dec('0'),
        ),
      )
      await recordAudit(tx, access, {
        action: 'goods.received',
        entityType: 'goods_receipt',
        entityId: receipt.id,
        propertyId: store.propertyId,
        businessDate: store.businessDate,
        reason: overs.length ? (input.overReason ?? null) : null,
        after: {
          number,
          orderNumber: order.number,
          orderId: order.id,
          storeName: store.name,
          value,
          status,
          receivedByName: access.userName,
          journalNumber: journal?.number ?? null,
          deliveryNote: input.deliveryNote || null,
          lines: computed.map((c) => ({
            item: c.line.itemName,
            quantity: c.quantity,
            unit: c.line.purchaseUnit,
            price: c.line.price,
            value: c.value,
            averageBefore: c.average,
            averageAfter: c.after.average,
            revaluation: c.after.revaluation,
          })),
          ...(overs.length
            ? {
                exception: 'received_over_order',
                liveProperty: store.liveSince !== null,
                overValue,
                overLines: overs.map((o) => ({
                  item: o.line.itemName,
                  overWords: `${quantityText(
                    dec(o.over ?? '0')
                      .times(o.line.perPurchase)
                      .toFixed(3),
                  )} ${o.line.issueUnit} over order`,
                })),
              }
            : {}),
        },
      })
    })
  } catch (error) {
    // The same key received twice at once: the second finds the first's note (whatever it failed
    // on, as it waited on the first's locks) and keeps the photo they share.
    const kept = await byKey(db, access, input.idempotencyKey)
    if (kept) return orderView(db, access, kept.orderId)
    await deps.privateStorage.delete(photoKey).catch(() => undefined)
    throw error
  }
  return orderView(db, access, input.orderId)
}

// A short link to a receipt's delivery note photo, for whoever may read the hotel's orders.
export async function receiptPhotoLink(deps: ReceiveDeps, access: Access, receiptId: string) {
  requireRead(access)
  const [row] = await deps.db
    .select()
    .from(goodsReceipts)
    .where(
      and(eq(goodsReceipts.id, receiptId), eq(goodsReceipts.organizationId, access.organizationId)),
    )
  if (!row || !(access.allProperties || access.propertyIds.includes(row.propertyId))) {
    throw receiptNotFound()
  }
  if (!deps.privateStorage) throw storageOff()
  const url = await deps.privateStorage.signedDownload(
    row.photoKey,
    WORK_ORDER_PHOTO_LINK_SECONDS,
    {
      contentType: row.photoContentType,
      disposition: 'inline',
    },
  )
  return {
    url,
    contentType: row.photoContentType,
    expiresInSeconds: WORK_ORDER_PHOTO_LINK_SECONDS,
  }
}
