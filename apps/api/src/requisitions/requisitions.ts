// Requisitions (spec: "Requisition", "Approve"): raised by `requisition.raise` at a hotel they work at,
// for one of its active stores and a department, with lines of items stocked in that store (a PIN
// session too). A draft is changed and submitted only by its raiser; Submit numbers it
// (RQ-VI-0001). Approve needs `requisition.approve`, a personal sign-in and the approver's PIN,
// never the raiser, and an F&B manager approves only kitchen and bar. A decline (with a comment)
// returns it to draft. Cancel, with a reason: the raiser before approval, or an approver before
// anything is issued.
import {
  type CreateRequisitionInput,
  calendarDateIn,
  createRequisitionSchema,
  dec,
  FNB_DEPARTMENTS,
  type RequisitionDetail,
  type RequisitionFieldsInput,
  requisitionNumber,
  type UpdateRequisitionInput,
  updateRequisitionSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import { recordAudit } from '../audit/record.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { requisitionLines, requisitions } from '../db/schema/requisitions.ts'
import { loadOrderHotel, type OrderHotel, takeNumber } from '../purchase-orders/context.ts'
import { loadStore } from '../stores/context.ts'
import { checkPin } from '../stores/count.ts'
import { type Access, can } from '../tenancy/access.ts'
import {
  activeStoreItems,
  type Db,
  findRequisition,
  issuedByLine,
  linesOf,
  lockRequisition,
  type Reader,
  type RequisitionLineRow,
  requireApprove,
  requireRaise,
  requireRead,
  type Tx,
} from './context.ts'
import {
  APPROVE_ONLY,
  approverIsRequester,
  idempotencyConflict,
  itemNotInStore,
  noPermission,
  notYourDepartment,
  requisitionChanged,
  requisitionNotCancellable,
  requisitionNotDraft,
  requisitionNotSubmitted,
  storeNotFound,
} from './errors.ts'
import { requisitionView } from './view.ts'

type CleanLine = Pick<
  RequisitionLineRow,
  'storeItemId' | 'itemName' | 'category' | 'issueUnit' | 'quantity'
>
type Clean = { hotel: OrderHotel; storeName: string; lines: CleanLine[] }

async function cleanLines(
  db: Reader,
  storeId: string,
  lines: readonly { storeItemId: string; quantity: string }[],
): Promise<CleanLine[]> {
  const found = await activeStoreItems(
    db,
    storeId,
    lines.map((l) => l.storeItemId),
  )
  return lines.map((line, index) => {
    const { problem, item } = found[index] ?? { problem: 'missing' as const, item: undefined }
    if (problem || !item) throw itemNotInStore(problem === 'archived' ? item?.name : undefined)
    return {
      storeItemId: item.id,
      itemName: item.name,
      category: item.category,
      issueUnit: item.issueUnit,
      quantity: dec(line.quantity).toFixed(3),
    }
  })
}

async function cleanRequisition(
  db: Reader,
  access: Access,
  fields: RequisitionFieldsInput,
): Promise<Clean> {
  const hotel = await loadOrderHotel(db, access, fields.propertyId)
  const store = await loadStore(db, access, fields.storeId, { active: true })
  if (store.propertyId !== hotel.id) throw storeNotFound()
  return { hotel, storeName: store.name, lines: await cleanLines(db, store.id, fields.lines) }
}

async function writeLines(tx: Tx, access: Access, requisitionId: string, lines: CleanLine[]) {
  await tx.insert(requisitionLines).values(
    lines.map((line, index) => ({
      organizationId: access.organizationId,
      requisitionId,
      lineNo: index + 1,
      ...line,
    })),
  )
}

const audited = (clean: Pick<Clean, 'storeName' | 'lines'>, department: string) => ({
  storeName: clean.storeName,
  department,
  lines: clean.lines.map((l) => ({ item: l.itemName, quantity: l.quantity, unit: l.issueUnit })),
})

async function byKey(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select()
    .from(requisitions)
    .where(
      and(
        eq(requisitions.organizationId, access.organizationId),
        eq(requisitions.idempotencyKey, key),
      ),
    )
  if (row && row.raisedByMemberId !== access.memberId) throw idempotencyConflict()
  return row
}

export async function createRequisition(
  db: Db,
  access: Access,
  raw: CreateRequisitionInput,
): Promise<RequisitionDetail> {
  requireRaise(access)
  const input = createRequisitionSchema.parse(raw)
  const replay = await byKey(db, access, input.idempotencyKey)
  if (replay) return requisitionView(db, access, replay.id)
  const clean = await cleanRequisition(db, access, input)
  try {
    const id = await db.transaction(async (tx) => {
      const hotel = await loadOrderHotel(tx, access, input.propertyId, { hold: true })
      const [made] = await tx
        .insert(requisitions)
        .values({
          organizationId: access.organizationId,
          propertyId: hotel.id,
          storeId: input.storeId,
          department: input.department,
          requestDate: calendarDateIn(hotel.timeZone),
          note: input.note || null,
          raisedByMemberId: access.memberId,
          raisedByName: access.userName,
          idempotencyKey: input.idempotencyKey,
        })
        .returning({ id: requisitions.id })
      if (!made) throw requisitionChanged()
      await writeLines(tx, access, made.id, clean.lines)
      await recordAudit(tx, access, {
        action: 'requisition.created',
        entityType: 'requisition',
        entityId: made.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: audited(clean, input.department),
      })
      return made.id
    })
    return requisitionView(db, access, id)
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await byKey(db, access, input.idempotencyKey)
      if (again) return requisitionView(db, access, again.id)
    }
    throw error
  }
}

// The raiser's draft FOR UPDATE (after its hotel).
async function lockDraft(tx: Tx, access: Access, requisitionId: string, version: number) {
  const row = await lockRequisition(tx, access.organizationId, requisitionId)
  if (row.version !== version) throw requisitionChanged()
  if (row.status !== 'draft') throw requisitionNotDraft(row.status)
  if (row.raisedByMemberId !== access.memberId) {
    throw noPermission(`Only ${row.raisedByName}, who raised it, changes this draft.`)
  }
  return row
}

export async function updateRequisition(
  db: Db,
  access: Access,
  raw: UpdateRequisitionInput,
): Promise<RequisitionDetail> {
  requireRaise(access)
  const input = updateRequisitionSchema.parse(raw)
  const current = await findRequisition(db, access, input.requisitionId)
  if (current.propertyId !== input.propertyId) throw storeNotFound()
  const clean = await cleanRequisition(db, access, input)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.requisitionId, input.version)
    const was = await linesOf(tx, draft.id)
    await tx.delete(requisitionLines).where(eq(requisitionLines.requisitionId, draft.id))
    await tx
      .update(requisitions)
      .set({
        storeId: input.storeId,
        department: input.department,
        note: input.note || null,
        version: draft.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(requisitions.id, draft.id))
    await writeLines(tx, access, draft.id, clean.lines)
    await recordAudit(tx, access, {
      action: 'requisition.changed',
      entityType: 'requisition',
      entityId: draft.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: {
        storeId: draft.storeId,
        department: draft.department,
        note: draft.note,
        lines: was.map((l) => ({ item: l.itemName, quantity: l.quantity, unit: l.issueUnit })),
      },
      after: { ...audited(clean, input.department), note: input.note || null },
    })
  })
  return requisitionView(db, access, input.requisitionId)
}

export async function submitRequisition(
  db: Db,
  access: Access,
  input: { requisitionId: string; version: number },
): Promise<RequisitionDetail> {
  requireRaise(access)
  const current = await findRequisition(db, access, input.requisitionId)
  // A double tap: the first submit already moved it on from this version.
  if (
    current.version === input.version + 1 &&
    current.raisedByMemberId === access.memberId &&
    // The owner's goes straight to approved (decision 0041).
    (current.status === 'submitted' || current.status === 'approved')
  ) {
    return requisitionView(db, access, current.id)
  }
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const draft = await lockDraft(tx, access, input.requisitionId, input.version)
    const lines = await linesOf(tx, draft.id)
    // Checked again now: an item or the store may have been archived since the draft was saved.
    await loadStore(tx, access, draft.storeId, { active: true })
    await cleanLines(tx, draft.storeId, lines)
    const number =
      draft.number ??
      requisitionNumber(hotel.prefix, await takeNumber(tx, access, hotel.id, 'requisition'))
    // Decision 0041: the owner's requisition is approved at once, self-approved.
    const selfApproved = ownerSelfApproves(access) && can(access, 'requisition.approve')
    const now = new Date()
    await tx
      .update(requisitions)
      .set({
        number,
        status: selfApproved ? 'approved' : 'submitted',
        declinedByName: null,
        declineComment: null,
        ...(selfApproved
          ? {
              approvedByMemberId: access.memberId,
              approvedByName: access.userName,
              approvedAt: now,
            }
          : {}),
        version: draft.version + 1,
        updatedAt: now,
      })
      .where(eq(requisitions.id, draft.id))
    await recordAudit(tx, access, {
      action: 'requisition.submitted',
      entityType: 'requisition',
      entityId: draft.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { status: 'draft' },
      after: { status: 'submitted', number, department: draft.department, lines: lines.length },
    })
    if (!selfApproved) return
    await recordAudit(tx, access, {
      action: 'requisition.approved',
      entityType: 'requisition',
      entityId: draft.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { status: 'submitted' },
      after: {
        status: 'approved',
        number,
        department: draft.department,
        raisedByName: draft.raisedByName,
        approverName: access.userName,
        ...selfApprovedMark,
      },
    })
    await recordSelfApproval(tx, access, {
      kind: 'requisition',
      kindLabel: 'Requisition',
      entityType: 'requisition',
      entityId: draft.id,
      reference: number,
      amount: null,
      hotel: { id: hotel.id, name: hotel.name, businessDate: hotel.businessDate, live: hotel.live },
    })
  })
  return requisitionView(db, access, input.requisitionId)
}

// The approver's rules: never the raiser; an F&B manager only for kitchen and bar.
function requireApproverOf(access: Access, row: { raisedByMemberId: string; department: string }) {
  if (row.raisedByMemberId === access.memberId) throw approverIsRequester()
  const department = row.department as (typeof FNB_DEPARTMENTS)[number]
  if (access.role === 'fnb_manager' && !FNB_DEPARTMENTS.includes(department)) {
    throw notYourDepartment(row.department as Parameters<typeof notYourDepartment>[0])
  }
}

export async function approveRequisition(
  db: Db,
  access: Access,
  input: { requisitionId: string; pin: string },
): Promise<RequisitionDetail> {
  requireApprove(access)
  const current = await findRequisition(db, access, input.requisitionId)
  requireApproverOf(access, current)
  if (current.status !== 'submitted') throw requisitionNotSubmitted(current.status)
  const hotel = await loadOrderHotel(db, access, current.propertyId)
  await checkPin(
    db,
    access,
    { propertyId: hotel.id, timeZone: hotel.timeZone },
    input.pin,
    'Requisition approval',
  )
  await db.transaction(async (tx) => {
    await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const row = await lockRequisition(tx, access.organizationId, input.requisitionId)
    if (row.status !== 'submitted') throw requisitionNotSubmitted(row.status)
    const now = new Date()
    await tx
      .update(requisitions)
      .set({
        status: 'approved',
        approvedByMemberId: access.memberId,
        approvedByName: access.userName,
        approvedAt: now,
        version: row.version + 1,
        updatedAt: now,
      })
      .where(eq(requisitions.id, row.id))
    await recordAudit(tx, access, {
      action: 'requisition.approved',
      entityType: 'requisition',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      approverMemberId: access.memberId,
      before: { status: 'submitted' },
      after: {
        status: 'approved',
        number: row.number,
        department: row.department,
        raisedByName: row.raisedByName,
        approverName: access.userName,
      },
    })
  })
  return requisitionView(db, access, input.requisitionId)
}

export async function declineRequisition(
  db: Db,
  access: Access,
  input: { requisitionId: string; reason: string },
): Promise<RequisitionDetail> {
  requireApprove(access)
  const current = await findRequisition(db, access, input.requisitionId)
  requireApproverOf(access, current)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, { hold: true })
    const row = await lockRequisition(tx, access.organizationId, input.requisitionId)
    if (row.status !== 'submitted') throw requisitionNotSubmitted(row.status)
    await tx
      .update(requisitions)
      .set({
        status: 'draft',
        declinedByName: access.userName,
        declineComment: input.reason,
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(requisitions.id, row.id))
    await recordAudit(tx, access, {
      action: 'requisition.declined',
      entityType: 'requisition',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: 'submitted' },
      after: { status: 'draft', number: row.number, raisedByName: row.raisedByName },
    })
  })
  return requisitionView(db, access, input.requisitionId)
}

// The raiser before approval (draft or submitted), or an approver (not the raiser) while it is
// submitted or approved with nothing issued yet.
export async function cancelRequisition(
  db: Db,
  access: Access,
  input: { requisitionId: string; reason: string },
): Promise<RequisitionDetail> {
  requireCancel(access)
  const current = await findRequisition(db, access, input.requisitionId)
  await db.transaction(async (tx) => {
    const hotel = await loadOrderHotel(tx, access, current.propertyId, {
      hold: true,
      archivedToo: true,
    })
    const row = await lockRequisition(tx, access.organizationId, input.requisitionId)
    const mine = row.raisedByMemberId === access.memberId
    const asRaiser =
      mine && can(access, 'requisition.raise') && ['draft', 'submitted'].includes(row.status)
    const asApprover =
      !mine &&
      can(access, 'requisition.approve') &&
      !access.deviceId &&
      ['submitted', 'approved'].includes(row.status)
    if (!asRaiser && !asApprover) {
      if (row.status === 'issued' || row.status === 'cancelled') throw requisitionNotCancellable()
      if (!mine && can(access, 'requisition.approve')) throw requisitionNotCancellable()
      throw noPermission(
        mine
          ? 'Once it is approved, the approver cancels it.'
          : `Only ${row.raisedByName}, who raised it, or an approver cancels this requisition.`,
      )
    }
    if (asApprover) requireApproverOf(access, row)
    const issued = await issuedByLine(tx, row.id)
    if ([...issued.values()].some((q) => !dec(q).isZero())) throw requisitionNotCancellable()
    const now = new Date()
    await tx
      .update(requisitions)
      .set({
        status: 'cancelled',
        cancelledAt: now,
        cancelledByName: access.userName,
        cancelReason: input.reason,
        version: row.version + 1,
        updatedAt: now,
      })
      .where(eq(requisitions.id, row.id))
    await recordAudit(tx, access, {
      action: 'requisition.cancelled',
      entityType: 'requisition',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: hotel.businessDate,
      reason: input.reason,
      before: { status: row.status },
      after: { status: 'cancelled', number: row.number },
    })
  })
  return requisitionView(db, access, input.requisitionId)
}

// Cancel is open to raisers and approvers alike: the switch and one of the two permissions.
function requireCancel(access: Access): void {
  requireRead(access)
  if (!can(access, 'requisition.raise') && !can(access, 'requisition.approve')) {
    throw noPermission(APPROVE_ONLY)
  }
}
