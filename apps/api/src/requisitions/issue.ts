// Issuing on a requisition (spec: "Issue", "Issue movement and value", "Issue journal"): an approved
// requisition, `stock.issue` (a PIN session too), never its raiser, with the issuer's PIN. Per line
// "Issue now" up to what is still to issue; part issues allowed. Under the hotel (FOR SHARE), the
// store, the requisition and the store items (FOR UPDATE, in that order) it refuses anything above
// on hand without saying how much is there, then writes one issue with its lines, an `issue`
// movement per line (−q at the average cost A, value q × A rounded once), the journal (finance on)
// and the requisition's status: Issued when every line is, or when "Nothing more to come" is ticked.
import {
  dec,
  type IssueStockInput,
  issueStockSchema,
  REQUISITION_LEDGER_DEPARTMENTS,
  type RequisitionDetail,
  stockValue,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { requisitions, stockIssueLines, stockIssues } from '../db/schema/requisitions.ts'
import { stockMovements } from '../db/schema/stores.ts'
import { loadStore } from '../stores/context.ts'
import { checkPin } from '../stores/count.ts'
import type { Access } from '../tenancy/access.ts'
import {
  type Db,
  findRequisition,
  issuedByLine,
  linesOf,
  lockItems,
  lockRequisition,
  type Reader,
  requireIssue,
} from './context.ts'
import {
  idempotencyConflict,
  issueEmpty,
  issuerIsRequester,
  issueTooMuch,
  itemNotInStore,
  notEnoughStock,
  requisitionNotFound,
  requisitionNotIssuable,
} from './errors.ts'
import { costJournalLines, postStockJournal } from './ledger.ts'
import { requisitionView } from './view.ts'

async function byKey(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select({
      id: stockIssues.id,
      requisitionId: stockIssues.requisitionId,
      by: stockIssues.issuedByMemberId,
    })
    .from(stockIssues)
    .where(
      and(
        eq(stockIssues.organizationId, access.organizationId),
        eq(stockIssues.idempotencyKey, key),
      ),
    )
  if (row && row.by !== access.memberId) throw idempotencyConflict()
  return row
}

export async function issueStock(
  db: Db,
  access: Access,
  raw: IssueStockInput,
): Promise<RequisitionDetail> {
  requireIssue(access)
  const input = issueStockSchema.parse(raw)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) {
    if (replay.requisitionId !== input.requisitionId) throw idempotencyConflict()
    return requisitionView(db, access, replay.requisitionId)
  }
  const current = await findRequisition(db, access, input.requisitionId)
  if (current.raisedByMemberId === access.memberId) throw issuerIsRequester()
  if (current.status !== 'approved') throw requisitionNotIssuable(current.status)
  const typed = input.lines.filter((l) => dec(l.quantity).greaterThan(0))
  const before = await issuedByLine(db, current.id)
  const anyBefore = [...before.values()].some((q) => !dec(q).isZero())
  // "Nothing more to come" with nothing now closes a part-issued requisition; never an empty one.
  if (typed.length === 0 && !(input.nothingMore && anyBefore)) throw issueEmpty()
  const peek = await loadStore(db, access, current.storeId)
  await checkPin(db, access, peek, input.pin, 'Issue')
  try {
    await db.transaction(async (tx) => {
      // An archived store's approved lines can still be issued (spec: "Archived store or item").
      const store = await loadStore(tx, access, current.storeId, { lock: true })
      const row = await lockRequisition(tx, access.organizationId, input.requisitionId)
      if (row.status !== 'approved') throw requisitionNotIssuable(row.status)
      const lines = await linesOf(tx, row.id)
      const issued = await issuedByLine(tx, row.id)
      const asked = typed.map((t) => {
        const line = lines.find((l) => l.id === t.lineId)
        if (!line) throw itemNotInStore()
        const left = dec(line.quantity).minus(issued.get(line.id) ?? '0')
        if (dec(t.quantity).greaterThan(left)) throw issueTooMuch(line.itemName)
        return { line, quantity: dec(t.quantity).toFixed(3) }
      })
      const held = await lockItems(
        tx,
        asked.map((a) => a.line.storeItemId),
      )
      const computed = asked.map((a, index) => {
        const item = held.find((h) => h.id === a.line.storeItemId)
        // Taken out of the store: nothing to issue from. An archived item still issues.
        if (!item || item.removedAt) throw itemNotInStore(a.line.itemName)
        // Refused rather than going negative, and without saying how much is there.
        if (dec(a.quantity).greaterThan(item.onHand)) {
          throw notEnoughStock(a.line.itemName, store.name, 'Issue')
        }
        const cost = dec(item.averageCost).toFixed(4)
        return { ...a, index, item, cost, value: stockValue(a.quantity, cost) }
      })
      const value = toAmount(computed.reduce((sum, c) => sum.plus(c.value), dec('0')))
      const department = REQUISITION_LEDGER_DEPARTMENTS[row.department]
      // The ledger is behind the finance switch: a group not using it keeps the movements only.
      const journal = access.features.includes('finance')
        ? await postStockJournal(tx, access, {
            entityId: store.entityId,
            date: store.businessDate,
            memo: `${row.number ?? 'Requisition'} · ${store.name} · ${store.hotelName}`,
            source: 'stock_issue',
            idempotencyKey: input.idempotencyKey,
            lines: (accounts) =>
              costJournalLines(
                accounts,
                computed.map((c) => ({
                  item: c.line.itemName,
                  category: c.line.category,
                  value: c.value,
                })),
                store.propertyId,
                () => department,
              ),
          })
        : null
      const [issue] = await tx
        .insert(stockIssues)
        .values({
          organizationId: access.organizationId,
          propertyId: store.propertyId,
          entityId: store.entityId,
          storeId: store.id,
          requisitionId: row.id,
          department: row.department,
          businessDate: store.businessDate,
          value,
          nothingMore: input.nothingMore,
          issuedByMemberId: access.memberId,
          issuedByName: access.userName,
          deviceId: access.deviceId,
          journalId: journal?.id ?? null,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: stockIssues.id })
      if (!issue) throw requisitionNotFound()
      if (computed.length) {
        await tx.insert(stockIssueLines).values(
          computed.map((c) => ({
            organizationId: access.organizationId,
            issueId: issue.id,
            requisitionLineId: c.line.id,
            storeItemId: c.line.storeItemId,
            lineNo: c.index + 1,
            itemName: c.line.itemName,
            category: c.line.category,
            issueUnit: c.line.issueUnit,
            quantity: c.quantity,
            unitCost: c.cost,
            value: c.value,
          })),
        )
        await tx.insert(stockMovements).values(
          computed.map((c) => ({
            organizationId: access.organizationId,
            propertyId: store.propertyId,
            storeId: store.id,
            itemId: c.item.itemId,
            storeItemId: c.item.id,
            kind: 'issue' as const,
            quantity: dec(c.quantity).negated().toFixed(3),
            unitCost: c.cost,
            value: toAmount(dec(c.value).negated()),
            businessDate: store.businessDate,
            stockIssueId: issue.id,
            byMemberId: access.memberId,
            byName: access.userName,
            deviceId: access.deviceId,
          })),
        )
      }
      const now = await issuedByLine(tx, row.id)
      const full = lines.every((l) => dec(now.get(l.id) ?? '0').greaterThanOrEqualTo(l.quantity))
      const done = full || input.nothingMore
      await tx
        .update(requisitions)
        .set({
          status: done ? 'issued' : 'approved',
          nothingMore: !full && input.nothingMore,
          version: row.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(requisitions.id, row.id))
      await recordAudit(tx, access, {
        action: 'stock.issued',
        entityType: 'requisition',
        entityId: row.id,
        propertyId: store.propertyId,
        businessDate: store.businessDate,
        before: { status: 'approved' },
        after: {
          number: row.number,
          issueId: issue.id,
          storeName: store.name,
          department: row.department,
          status: done ? 'issued' : 'approved',
          nothingMore: !full && input.nothingMore,
          value,
          raisedByName: row.raisedByName,
          approvedByName: row.approvedByName,
          issuedByName: access.userName,
          journalNumber: journal?.number ?? null,
          lines: computed.map((c) => ({
            item: c.line.itemName,
            quantity: c.quantity,
            unit: c.line.issueUnit,
            unitCost: c.cost,
            value: c.value,
          })),
        },
      })
    })
  } catch (error) {
    // The same key issued twice at once: the second finds the first's issue.
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return requisitionView(db, access, again.requisitionId)
    }
    throw error
  }
  return requisitionView(db, access, input.requisitionId)
}
