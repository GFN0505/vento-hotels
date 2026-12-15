// Stock counts (spec: "Count", "Posting a count", "Exception"): blind, online, `stock.count`, with the
// counter's PIN. On submit, expected = on hand at submit (under the store's lock), difference =
// counted − expected, value = difference × average cost rounded per line, total = the sum. Its size
// is the shortages or the net, whichever is larger (countSizes), so overages can't hide a shortage.
// At or below the hotel's count approval limit it posts at once; above it, it waits for one approver
// (kind `stock_count`: a GM or finance at the hotel, never the counter), whose yes posts it. Lock
// order everywhere: the hotel FOR SHARE, the store FOR UPDATE, the count, the approval, then the
// store items in id order; so two counts never post against the same stock twice.
import { createHash } from 'node:crypto'
import {
  type CountSheet,
  type CountView,
  type cancelCountSchema,
  countSizes,
  dec,
  formatStockQuantity,
  newId,
  stockDifferenceWords,
  stockValue,
  type submitStockCountSchema,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { approversFor } from '../approvals/eligibility.ts'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { lockPin, pinFailure } from '../approvals/service.ts'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { approvals } from '../db/schema/approvals.ts'
import { ledgerJournals } from '../db/schema/ledger.ts'
import {
  stockCountLines,
  stockCounts,
  stockItems,
  stockMovements,
  storeItems,
  stores,
} from '../db/schema/stores.ts'
import { properties } from '../db/schema/tenancy.ts'
import { pinBlocked, tryPin } from '../devices/pin-counter.ts'
import { needsOwnPin } from '../tax/errors.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  countLimitOf,
  loadStore,
  onHandOf,
  requireCount,
  requireStoresRead,
  type StoreRow,
  seesQuantities,
  type Tx,
} from './context.ts'
import {
  CANCEL_ONLY,
  countNotFound,
  countNotWaiting,
  countStockMoved,
  countWaiting,
  idempotencyConflict,
  itemNotFound,
  noApprover,
  noPermission,
} from './errors.ts'
import { postCountJournal } from './ledger.ts'

type Db = Pick<Database, 'select' | 'execute' | 'transaction'>
type CountRow = typeof stockCounts.$inferSelect
type LineRow = typeof stockCountLines.$inferSelect

// Asks the approver in the inbox, inside the submit's transaction (router: approvals.requestApproval).
export type RequestApproval = (
  tx: Tx,
  countId: string,
  approverMemberId: string,
  idempotencyKey: string,
) => Promise<unknown>

export const STOCK_COUNT_PERMISSION = 'stock.approve_count' as const

// "Kitchen store count", from the store's name ("Kitchen store") or its kind.
export function countTitle(storeName: string): string {
  return /store$/i.test(storeName.trim()) ? `${storeName} count` : `${storeName} store count`
}

// --- The sheet (blind) ------------------------------------------------------------------------------

// What the counter sees: the store's active items, names and units only. Never a quantity.
export async function countSheet(db: Db, access: Access, storeId: string): Promise<CountSheet> {
  requireCount(access)
  const store = await loadStore(db, access, storeId, { active: true })
  const items = await db
    .select({
      storeItemId: storeItems.id,
      name: stockItems.name,
      category: stockItems.category,
      issueUnit: stockItems.issueUnit,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(
      and(
        eq(storeItems.organizationId, access.organizationId),
        eq(storeItems.storeId, store.id),
        isNull(stockItems.archivedAt),
        isNull(storeItems.removedAt),
      ),
    )
    .orderBy(asc(stockItems.category), asc(sql`lower(${stockItems.name})`))
  return {
    storeId: store.id,
    storeName: store.name,
    hotelName: store.hotelName,
    items,
    waiting: await hasWaiting(db, store.id),
  }
}

async function hasWaiting(db: Pick<Database, 'select'>, storeId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: stockCounts.id })
    .from(stockCounts)
    .where(and(eq(stockCounts.storeId, storeId), eq(stockCounts.status, 'pending_approval')))
  return Boolean(row)
}

// --- PIN ----------------------------------------------------------------------------------------------

// The counter's own PIN (or the receiver's, brick 10), in its own transaction so a wrong try counts
// though nothing is written.
export async function checkPin(
  db: Db,
  access: Access,
  store: Pick<StoreRow, 'propertyId' | 'timeZone'>,
  pin: string,
  actorLabel = 'Stock count',
): Promise<void> {
  const error = await db.transaction(async (tx) => {
    const row = await lockPin(tx, access.organizationId, access.memberId)
    if (!row) throw needsOwnPin()
    const blocked = pinBlocked(row)
    if (blocked) return pinFailure(blocked, access.userName, store.timeZone, true)
    const checked = await tryPin(tx, row, pin, {
      organizationId: access.organizationId,
      propertyId: store.propertyId,
      deviceId: access.deviceId,
      deviceName: null,
      actorLabel,
      actor: access,
    })
    if (!('ok' in checked)) return pinFailure(checked, access.userName, store.timeZone, true)
    return null
  })
  if (error) throw error
}

// --- Submit -------------------------------------------------------------------------------------------

// The store's active items FOR UPDATE in id order, each with on hand and average cost.
async function lockHeld(tx: Tx, storeId: string, ids?: string[]) {
  return tx
    .select({
      id: storeItems.id,
      itemId: storeItems.itemId,
      name: stockItems.name,
      issueUnit: stockItems.issueUnit,
      category: stockItems.category,
      averageCost: storeItems.averageCost,
      onHand: onHandOf,
      archivedAt: stockItems.archivedAt,
      removedAt: storeItems.removedAt,
    })
    .from(storeItems)
    .innerJoin(stockItems, eq(stockItems.id, storeItems.itemId))
    .where(and(eq(storeItems.storeId, storeId), ids ? inArray(storeItems.id, ids) : undefined))
    .orderBy(asc(storeItems.id))
    .for('update', { of: storeItems })
}

export function countBinding(count: CountRow, lines: LineRow[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: count.id,
        storeId: count.storeId,
        total: dec(count.total).toFixed(2),
        lines: [...lines]
          .sort((a, b) => a.lineNo - b.lineNo)
          .map((l) => [l.storeItemId, l.counted, l.expected, l.difference, l.unitCost, l.value]),
      }),
    )
    .digest('hex')
}

async function linesOfCount(db: Pick<Database, 'select'>, countId: string): Promise<LineRow[]> {
  return db
    .select()
    .from(stockCountLines)
    .where(eq(stockCountLines.countId, countId))
    .orderBy(asc(stockCountLines.lineNo))
}

export async function submitCount(
  db: Db,
  access: Access,
  input: z.output<typeof submitStockCountSchema>,
  request: RequestApproval,
): Promise<CountView> {
  requireCount(access)
  const replayed = await byKey(db, access, input.idempotencyKey)
  if (replayed) {
    if (replayed.storeId !== input.storeId || replayed.submittedByMemberId !== access.memberId) {
      throw idempotencyConflict()
    }
    return countView(db, access, replayed.id)
  }
  const peek = await loadStore(db, access, input.storeId, { active: true })
  await checkPin(db, access, peek, input.pin)
  const id = newId()
  try {
    await db.transaction(async (tx) => {
      const store = await loadStore(tx, access, input.storeId, { lock: true, active: true })
      if (await hasWaiting(tx, store.id)) throw countWaiting(store.name)
      const held = (await lockHeld(tx, store.id)).filter((h) => !h.archivedAt && !h.removedAt)
      const typed = new Map(input.lines.map((l) => [l.storeItemId, l.counted]))
      for (const storeItemId of typed.keys()) {
        if (!held.some((h) => h.id === storeItemId)) throw itemNotFound()
      }
      const limit = await countLimitOf(tx, store.propertyId)
      const lines = held.map((h, index) => {
        const counted = typed.get(h.id)
        const base = {
          organizationId: access.organizationId,
          countId: id,
          storeItemId: h.id,
          lineNo: index + 1,
          itemName: h.name,
          issueUnit: h.issueUnit,
          category: h.category,
        }
        const expected = dec(h.onHand).toFixed(3)
        // Left out: what it held is kept, so the approver sees the value nobody counted.
        if (counted === undefined)
          return { ...base, expected, unitCost: dec(h.averageCost).toFixed(4) }
        const difference = dec(counted).minus(expected).toFixed(3)
        return {
          ...base,
          counted,
          expected,
          difference,
          unitCost: dec(h.averageCost).toFixed(4),
          value: stockValue(difference, h.averageCost),
        }
      })
      const sizes = countSizes(lines.flatMap((l) => ('value' in l ? [l.value] : [])))
      const total = sizes.net
      const waits = dec(sizes.size).greaterThan(limit)
      // Decision 0041: the owner's own count above the limit posts at once, self-approved.
      const selfApproved = waits && ownerSelfApproves(access)
      await tx.insert(stockCounts).values({
        id,
        organizationId: access.organizationId,
        propertyId: store.propertyId,
        storeId: store.id,
        entityId: store.entityId,
        status: 'pending_approval',
        businessDate: store.businessDate,
        total,
        limitValue: limit,
        submittedByMemberId: access.memberId,
        submittedByName: access.userName,
        deviceId: access.deviceId,
        idempotencyKey: input.idempotencyKey,
      })
      await tx.insert(stockCountLines).values(lines)
      const counted = lines.filter((l) => 'value' in l)
      const left = leftOutOf(lines)
      await recordAudit(tx, access, {
        action: 'stock_count.submitted',
        entityType: 'stock_count',
        entityId: id,
        propertyId: store.propertyId,
        businessDate: store.businessDate,
        after: {
          storeName: store.name,
          total,
          short: sizes.short,
          over: sizes.over,
          size: sizes.size,
          limit,
          counted: counted.length,
          notCounted: left.count,
          notCountedValue: left.value,
          lines: counted.map((l) => ({
            item: l.itemName,
            expected: l.expected,
            counted: l.counted,
            difference: l.difference,
            value: l.value,
          })),
          waits: waits && !selfApproved,
        },
      })
      if (!waits || selfApproved) {
        const [row] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id))
        if (!row) throw countNotFound()
        await postCount(tx, access, store, row, null, selfApproved)
        if (selfApproved) {
          await recordSelfApproval(tx, access, {
            kind: 'stock_count',
            kindLabel: 'Stock count',
            entityType: 'stock_count',
            entityId: id,
            reference: countTitle(store.name),
            amount: sizes.size,
            hotel: {
              id: store.propertyId,
              name: store.hotelName,
              businessDate: store.businessDate,
              live: store.liveSince !== null,
            },
          })
        }
        return
      }
      const found = await approversFor(
        tx,
        { organizationId: access.organizationId, propertyId: store.propertyId },
        STOCK_COUNT_PERMISSION,
        sizes.size,
        access.memberId,
        'credit',
      )
      const approver = found.approvers[0]
      if (!approver) throw noApprover(store.hotelName, limit)
      await request(tx, id, approver.memberId, input.idempotencyKey)
    })
  } catch (error) {
    // The same key submitted twice at once: the second finds the first's count.
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return countView(db, access, again.id)
    }
    throw error
  }
  return countView(db, access, id)
}

// Items left out of a count and what they held at submit, at average cost.
function leftOutOf(
  lines: { counted?: string | null; expected?: string | null; unitCost?: string | null }[],
): { count: number; value: string } {
  const left = lines.filter((l) => l.counted === undefined || l.counted === null)
  const value = left.reduce(
    (sum, l) => sum.plus(stockValue(l.expected ?? '0', l.unitCost ?? '0')),
    dec('0'),
  )
  return { count: left.length, value: toAmount(value) }
}

// A count's sizes from its stored lines.
const sizesOf = (lines: LineRow[]) =>
  countSizes(lines.flatMap((l) => (l.counted !== null && l.value !== null ? [l.value] : [])))

async function byKey(db: Pick<Database, 'select'>, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(stockCounts)
    .where(
      and(
        eq(stockCounts.organizationId, access.organizationId),
        eq(stockCounts.idempotencyKey, key),
      ),
    )
  return row
}

// --- Posting ------------------------------------------------------------------------------------------

type Approver = { memberId: string; name: string; approvalId: string }

// Posts a count: a `count` movement per line with a difference, at the line's average cost, dated
// the hotel's business date now; one journal (finance on); the count marked posted. A count posted
// on approval is refused if any counted item has moved since the submit.
async function postCount(
  tx: Tx,
  access: Access,
  store: StoreRow,
  count: CountRow,
  approver: Approver | null,
  selfApproved = false,
): Promise<void> {
  const all = await linesOfCount(tx, count.id)
  const lines = all.filter((l) => l.counted !== null)
  const held = await lockHeld(
    tx,
    store.id,
    lines.map((l) => l.storeItemId),
  )
  if (approver) {
    for (const line of lines) {
      const now = held.find((h) => h.id === line.storeItemId)
      if (!now || !dec(now.onHand).equals(line.expected ?? '0'))
        throw countStockMoved(line.itemName)
    }
  }
  const moving = lines.filter((l) => !dec(l.difference ?? '0').isZero())
  const date = store.businessDate
  if (moving.length) {
    await tx.insert(stockMovements).values(
      moving.map((l) => {
        const h = held.find((x) => x.id === l.storeItemId)
        // Locked above from these very lines: missing means the store item itself is gone.
        if (!h) throw countStockMoved(l.itemName)
        return {
          organizationId: access.organizationId,
          propertyId: store.propertyId,
          storeId: store.id,
          itemId: h.itemId,
          storeItemId: l.storeItemId,
          kind: 'count' as const,
          quantity: l.difference ?? '0',
          unitCost: l.unitCost ?? '0',
          value: l.value ?? '0.00',
          businessDate: date,
          countId: count.id,
          // The person who counted; an approver is kept on the count and its audit event.
          byMemberId: count.submittedByMemberId,
          byName: count.submittedByName,
          deviceId: count.deviceId,
        }
      }),
    )
  }
  // The ledger is behind the finance switch: a group not using it keeps the movements only.
  const journal = access.features.includes('finance')
    ? await postCountJournal(tx, access, {
        // The company the count was submitted under, even if the hotel has moved since.
        entityId: count.entityId,
        propertyId: store.propertyId,
        date,
        memo: `${countTitle(store.name)} · ${store.hotelName}`,
        values: moving.map((l) => ({ category: l.category, value: l.value ?? '0.00' })),
        idempotencyKey: count.id,
      })
    : null
  const now = new Date()
  await tx
    .update(stockCounts)
    .set({
      status: 'posted',
      postedAt: now,
      postedBusinessDate: date,
      journalId: journal?.id ?? null,
      ...(approver
        ? {
            approvalId: approver.approvalId,
            approverMemberId: approver.memberId,
            approverName: approver.name,
          }
        : {}),
      updatedAt: now,
    })
    .where(eq(stockCounts.id, count.id))
  const total = toAmount(count.total)
  const sizes = sizesOf(all)
  const left = leftOutOf(all)
  await recordAudit(tx, access, {
    action: 'stock_count.posted',
    entityType: 'stock_count',
    entityId: count.id,
    propertyId: store.propertyId,
    businessDate: date,
    approverMemberId: approver?.memberId ?? null,
    after: {
      storeName: store.name,
      title: countTitle(store.name),
      total,
      difference: total,
      short: sizes.short,
      over: sizes.over,
      limit: toAmount(count.limitValue),
      notCounted: left.count,
      notCountedValue: left.value,
      submittedByName: count.submittedByName,
      approverName: approver?.name ?? null,
      journalNumber: journal?.number ?? null,
      movements: moving.length,
      ...varianceOf(sizes, count.limitValue, store.liveSince !== null),
      ...(selfApproved ? selfApprovedMark : {}),
    },
  })
}

// A shortage on a count above the limit is a Stock variance on the owner's report. Every waiting
// count was above it, so a cancelled one with any shortage is one too.
function varianceOf(
  sizes: { short: string; size: string },
  limit: string,
  live: boolean,
  cancelled = false,
): Record<string, unknown> {
  const short = dec(sizes.short).greaterThan(0)
  if (!short || (!cancelled && !dec(sizes.size).greaterThan(limit))) return {}
  return { exception: 'stock_variance', liveProperty: live }
}

// --- Approval hooks (approvals/service.ts, kind stock_count) -----------------------------------------

export async function findCount(db: Pick<Database, 'select'>, access: Access, countId: string) {
  const [row] = await db
    .select()
    .from(stockCounts)
    .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, access.organizationId)))
  if (!row) throw countNotFound()
  return { count: row, lines: await linesOfCount(db, row.id) }
}

// The count's store (hotel FOR SHARE, store FOR UPDATE), then the count FOR UPDATE.
export async function lockCountForAnswer(tx: Tx, access: Access, countId: string) {
  const [peek] = await tx
    .select({ storeId: stockCounts.storeId })
    .from(stockCounts)
    .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, access.organizationId)))
  if (!peek) throw countNotFound()
  const store = await loadStore(tx, access, peek.storeId, { lock: true })
  const [count] = await tx
    .select()
    .from(stockCounts)
    .where(eq(stockCounts.id, countId))
    .for('update')
  if (!count) throw countNotFound()
  return { store, count }
}

export async function markCountSent(
  tx: Tx,
  countId: string,
  approval: { id: string; approverMemberId: string; approverName: string },
): Promise<void> {
  await tx
    .update(stockCounts)
    .set({
      approvalId: approval.id,
      approverMemberId: approval.approverMemberId,
      approverName: approval.approverName,
      updatedAt: new Date(),
    })
    .where(eq(stockCounts.id, countId))
}

// The approver's yes posts the count in their transaction; the approver is named on it.
export async function applyCountApproval(
  tx: Tx,
  access: Access,
  row: { id: string; actionKey: string; bindingHash: string },
): Promise<void> {
  const { store, count } = await lockCountForAnswer(tx, access, row.actionKey)
  if (count.status !== 'pending_approval' || count.approvalId !== row.id) throw countNotWaiting()
  if (countBinding(count, await linesOfCount(tx, count.id)) !== row.bindingHash) {
    throw countNotWaiting()
  }
  await postCount(tx, access, store, count, {
    memberId: access.memberId,
    name: access.userName,
    approvalId: row.id,
  })
}

async function closeCount(
  tx: Tx,
  access: Access,
  store: StoreRow,
  count: CountRow,
  reason: string,
): Promise<void> {
  const now = new Date()
  await tx
    .update(stockCounts)
    .set({
      status: 'cancelled',
      cancelledAt: now,
      cancelledByName: access.userName,
      cancelReason: reason,
      updatedAt: now,
    })
    .where(eq(stockCounts.id, count.id))
  await recordAudit(tx, access, {
    action: 'stock_count.cancelled',
    entityType: 'stock_count',
    entityId: count.id,
    propertyId: store.propertyId,
    businessDate: store.businessDate,
    reason,
    before: { status: count.status },
    after: await cancelledAfter(tx, count, store.name, store.liveSince !== null),
  })
}

async function cancelledAfter(
  tx: Tx,
  count: CountRow,
  storeName: string,
  live: boolean,
): Promise<Record<string, unknown>> {
  const sizes = sizesOf(await linesOfCount(tx, count.id))
  return {
    status: 'cancelled',
    storeName,
    title: countTitle(storeName),
    total: toAmount(count.total),
    short: sizes.short,
    over: sizes.over,
    submittedByName: count.submittedByName,
    ...varianceOf(sizes, count.limitValue, live, true),
  }
}

// The approvals.expire job: a stock count whose request expired is cancelled in the same
// transaction (the job holds the count FOR UPDATE), so the store can be counted again.
export async function expireCount(tx: Tx, organizationId: string, countId: string): Promise<void> {
  const [found] = await tx
    .select({
      count: stockCounts,
      storeName: stores.name,
      businessDate: properties.businessDate,
      liveSince: properties.liveSince,
    })
    .from(stockCounts)
    .innerJoin(stores, eq(stores.id, stockCounts.storeId))
    .innerJoin(properties, eq(properties.id, stockCounts.propertyId))
    .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
  if (found?.count.status !== 'pending_approval') return
  const reason = 'Approval expired'
  const now = new Date()
  await tx
    .update(stockCounts)
    .set({
      status: 'cancelled',
      cancelledAt: now,
      cancelledByName: 'Vento',
      cancelReason: reason,
      updatedAt: now,
    })
    .where(eq(stockCounts.id, countId))
  await recordSystemAudit(
    tx,
    organizationId,
    {
      action: 'stock_count.cancelled',
      entityType: 'stock_count',
      entityId: countId,
      propertyId: found.count.propertyId,
      businessDate: found.businessDate,
      reason,
      before: { status: found.count.status },
      after: await cancelledAfter(tx, found.count, found.storeName, found.liveSince !== null),
    },
    'Approvals',
  )
}

// The approver said no, or the counter withdrew the request in the inbox: the count is cancelled
// with those words. Nothing moved, so there is nothing to reverse.
export async function countAnswered(
  tx: Tx,
  access: Access,
  countId: string,
  reason: string,
): Promise<void> {
  const { store, count } = await lockCountForAnswer(tx, access, countId)
  if (count.status !== 'pending_approval') return
  await closeCount(tx, access, store, count, reason)
}

// Only someone who approves counts (never the counter): a counter who could cancel would see the
// result and count again to match it.
const canCancel = (access: Access, count: CountRow) =>
  count.status === 'pending_approval' &&
  count.submittedByMemberId !== access.memberId &&
  can(access, 'stock.approve_count')

// Cancel a waiting count with a reason (the approver, or anyone else with stock.approve_count): its
// open approval request is cancelled with it.
export async function cancelCount(
  db: Db,
  access: Access,
  input: z.output<typeof cancelCountSchema>,
): Promise<CountView> {
  requireStoresRead(access)
  const found = await findCount(db, access, input.countId)
  await loadStore(db, access, found.count.storeId)
  if (!can(access, 'stock.approve_count')) throw noPermission(CANCEL_ONLY)
  await db.transaction(async (tx) => {
    const { store, count } = await lockCountForAnswer(tx, access, input.countId)
    if (count.status !== 'pending_approval') throw countNotWaiting()
    if (!canCancel(access, count)) throw noPermission(CANCEL_ONLY)
    if (count.approvalId) {
      const [open] = await tx
        .update(approvals)
        .set({ status: 'cancelled', draft: null, reason: input.reason, updatedAt: new Date() })
        .where(
          and(
            eq(approvals.id, count.approvalId),
            inArray(approvals.status, ['pending', 'approved']),
            isNull(approvals.usedAt),
          ),
        )
        .returning({ id: approvals.id, status: approvals.status })
      if (open) {
        await recordAudit(tx, access, {
          action: 'approval.cancelled',
          entityType: 'approval',
          entityId: open.id,
          propertyId: store.propertyId,
          businessDate: store.businessDate,
          reason: input.reason,
          before: { status: 'pending' },
          after: { status: 'cancelled', approverName: count.approverName },
        })
      }
    }
    await closeCount(tx, access, store, count, input.reason)
  })
  return countView(db, access, input.countId)
}

// --- Reading ------------------------------------------------------------------------------------------

// A count, after it was submitted: expected, counted, difference and value per line, and the items
// left out. Readable by anyone who sees the store, and by the counter.
export async function countView(db: Db, access: Access, countId: string): Promise<CountView> {
  requireStoresRead(access)
  const found = await findCount(db, access, countId)
  const store = await loadStore(db, access, found.count.storeId)
  const count = found.count
  // The count is blind: someone who only counts reads their own results, never another's expected.
  if (!seesQuantities(access) && count.submittedByMemberId !== access.memberId) {
    throw countNotFound()
  }
  const [journal] = count.journalId
    ? await db
        .select({ number: ledgerJournals.number })
        .from(ledgerJournals)
        .where(eq(ledgerJournals.id, count.journalId))
    : []
  const counted = found.lines.filter((l) => l.counted !== null)
  const left = found.lines.filter((l) => l.counted === null)
  // Without STOCK_VALUE_READERS the counter reads what they typed and the outcome, never what was
  // expected: else they could cancel and count again to match (and a waiting count would leak).
  const shows = seesQuantities(access)
  const sizes = sizesOf(found.lines)
  const shown = (value: string) => (shows ? value : null)
  return {
    id: count.id,
    storeId: store.id,
    storeName: store.name,
    propertyId: store.propertyId,
    hotelName: store.hotelName,
    status: count.status,
    businessDate: count.businessDate,
    total: shown(toAmount(count.total)),
    short: shown(sizes.short),
    over: shown(sizes.over),
    limit: toAmount(count.limitValue),
    submittedByName: count.submittedByName,
    submittedAt: count.createdAt.toISOString(),
    approverName: count.approverName,
    postedBusinessDate: count.postedBusinessDate,
    journalNumber: journal?.number ?? null,
    cancelReason: count.cancelReason,
    cancelledByName: count.cancelledByName,
    lines: counted.map((l) => ({
      name: l.itemName,
      issueUnit: l.issueUnit,
      expected: shown(dec(l.expected ?? '0').toFixed(3)),
      counted: dec(l.counted ?? '0').toFixed(3),
      difference: shown(dec(l.difference ?? '0').toFixed(3)),
      unitCost: shown(dec(l.unitCost ?? '0').toFixed(4)),
      value: shown(toAmount(l.value ?? '0')),
    })),
    // Counts from before migration 0079 kept no expected for items left out: no value then.
    notCounted: left.map((l) => ({
      name: l.itemName,
      issueUnit: l.issueUnit,
      value:
        shows && l.expected !== null && l.unitCost !== null
          ? stockValue(l.expected, l.unitCost)
          : null,
    })),
    notCountedValue: shown(leftOutOf(left).value),
    canCancel: canCancel(access, count),
  }
}

// What an approver is asked, in words: the lines that differ ("Tilapia (whole) −3 kg ₦14,400.00").
export function countLinesInWords(lines: LineRow[]): string {
  const differing = lines.filter((l) => l.counted !== null && !dec(l.difference ?? '0').isZero())
  const shown = differing
    .slice(0, 5)
    .map(
      (l) =>
        `${l.itemName} ${formatStockQuantity(l.difference ?? '0', l.issueUnit)} ${stockDifferenceWords(l.value ?? '0')}`,
    )
  const more = differing.length - shown.length
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join(' · ')
}
