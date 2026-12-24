// Approvals (spec: docs/specs/stage-1-approvals.md, decision 0027). Every read and write filters by
// the organization from the auth context and the member's hotels. Approve, decline and cancel take
// the approval's row lock, so the first to commit wins. PIN checks share the lock screen's counter
// and always commit, so a wrong try sticks even though the answer is refused.
import type { ORPCError } from '@orpc/server'
import {
  type AnyApprovalSubject,
  APPROVAL_MINUTES,
  type ApprovalDetail,
  type ApprovalKind,
  type ApprovalView,
  type Approvers,
  type approvalActionSchema,
  type approveHereSchema,
  CANCEL_REASON_LABELS,
  type CancelReason,
  createReservationSchema,
  effectiveStatus,
  type FolioApprovalSubject,
  firstNameOf,
  formatPercent,
  type listApprovalsSchema,
  newId,
  overLimit,
  type Page,
  type Permission,
  pageOffset,
  type requestApprovalSchema,
  toPage,
  type WaiverSubject,
} from '@vento/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  not,
  or,
  type SQL,
} from 'drizzle-orm'
import type { z } from 'zod'
import { type AuditEvent, recordAudit } from '../audit/record.ts'
import { needsApproval } from '../cash/context.ts'
import { naira, withinLimit } from '../cash/errors.ts'
import {
  applyCreditNoteApproval,
  closeCreditNote,
  lockCreditNoteForAnswer,
  markCreditNoteSent,
} from '../city-ledger/credit-notes.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { approvals } from '../db/schema/approvals.ts'
import { members, users } from '../db/schema/auth.ts'
import { memberPins, properties } from '../db/schema/tenancy.ts'
import { type PinCheck, pinBlocked, tryPin } from '../devices/pin-counter.ts'
import { deviceBySecret, deviceSecretFrom } from '../devices/service.ts'
import { transferBinding } from '../folios/bindings.ts'
import { holdStay } from '../folios/context.ts'
import { selfConfirm } from '../folios/errors.ts'
import { backToDraft, markPending } from '../ledger/journals.ts'
import {
  applyBillApproval,
  billBackToDraft,
  lockBillForAnswer,
  markBillSent,
} from '../payables/bills.ts'
import { applyConfirmation, findTransfer } from '../payments/confirm.ts'
import {
  applyRunApproval,
  lockRunForAnswer,
  markRunSent,
  runBackToDraft,
} from '../payroll/approve.ts'
import {
  applyOrderApproval,
  lockOrderForAnswer,
  markOrderSent,
  orderBackToDraft,
} from '../purchase-orders/orders.ts'
import {
  applyWaiver,
  findPenalty,
  lockPenalty,
  lockReservationRow,
} from '../reservations/change/waive.ts'
import { type BookingHotel, holdBookingHotel } from '../reservations/context.ts'
import { discountLimitOf } from '../reservations/pricing.ts'
import { seesQuantities } from '../stores/context.ts'
import {
  applyCountApproval,
  countAnswered,
  lockCountForAnswer,
  markCountSent,
} from '../stores/count.ts'
import { countNoWithdraw } from '../stores/errors.ts'
import {
  type Access,
  can,
  propertyScope,
  requireFeature,
  scopeToProperties,
} from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound } from '../tenancy/errors.ts'
import { approversFor, type Candidate, candidate, stillWorksAt } from './eligibility.ts'
import {
  approvalNotFound,
  approvalNotMatching,
  approverNotEligible,
  cantCancel,
  commentRequired,
  inboxNeedsRecordedPenalty,
  journalInboxOnly,
  needsPin,
  notNeeded,
  notPending,
  ownerNeedsNoApproval,
  pinHereNeedsDevice,
  pinLocked,
  pinNeedsReset,
  requesterLeft,
  selfApproval,
  tooManyOpenRequests,
  tooManyWrongPins,
  waiverNotNeeded,
  wrongPin,
} from './errors.ts'
import { BILL, evaluateBill } from './kinds/bill.ts'
import { CASH_VARIANCE, evaluateCashVariance } from './kinds/cash-variance.ts'
import {
  evaluateModifyDiscount,
  evaluateWaiver,
  MODIFY_DISCOUNT,
  PENALTY_WAIVER,
} from './kinds/change-kinds.ts'
import { waiverBinding } from './kinds/change-rules.ts'
import { CREDIT_LIMIT, creditLimitNeeded, evaluateCreditLimit } from './kinds/credit-limit.ts'
import { CREDIT_NOTE, evaluateCreditNote } from './kinds/credit-note.ts'
import {
  evaluateRefund,
  evaluateTransfer,
  evaluateVoid,
  folioApprovalNeeded,
  isFolioKind,
} from './kinds/folio-kinds.ts'
import {
  applyJournalApproval,
  coversCompany,
  evaluateManualJournal,
  lockJournalRow,
} from './kinds/manual-journal.ts'
import { evaluatePayLater, payLaterNeeded } from './kinds/pay-later.ts'
import { evaluatePayrollRun, PAYROLL_RUN } from './kinds/payroll-run.ts'
import { evaluatePos, posApprovalNeeded } from './kinds/pos-kinds.ts'
import { evaluatePurchaseOrder, PURCHASE_ORDER } from './kinds/purchase-order.ts'
import { evaluateStayDiscount, STAY_DISCOUNT } from './kinds/stay-discount.ts'
import { evaluateStockCount, STOCK_COUNT } from './kinds/stock-count.ts'
import { ownerSelfApproves } from './owner-self-approval.ts'
import { countWrongTry, wrongTriesLeft } from './wrong-tries.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
// The database, or a transaction (the demo seed asks and answers inside its own).
type ServiceDb = Pick<Database, 'transaction' | 'select' | 'execute'>
type Reader = Pick<Database, 'select'>
type Action = z.output<typeof approvalActionSchema>
type Failure = { error: ORPCError<string, unknown> }

const MINUTES = APPROVAL_MINUTES * 60 * 1000
const later = (from: Date) => new Date(from.getTime() + MINUTES)

// The device this request comes from, when the browser is a live registered device of the group.
export async function thisDevice(db: Reader, access: Access, headers: Headers) {
  const device = await deviceBySecret(db, deviceSecretFrom(headers))
  if (!device || device.revokedAt || device.organizationId !== access.organizationId) return null
  return { id: device.id, name: device.name, propertyId: device.propertyId }
}

const rowColumns = {
  ...getTableColumns(approvals),
  hotelBusinessDate: properties.businessDate,
  timeZone: properties.timeZone,
  hotelArchivedAt: properties.archivedAt,
}

type Row = Awaited<ReturnType<typeof selectRows>>[number]

function selectRows(db: Reader, where: SQL | undefined) {
  return db
    .select(rowColumns)
    .from(approvals)
    .innerJoin(properties, eq(properties.id, approvals.propertyId))
    .where(where)
}

// The organization and the member's hotels: every approvals query starts here.
const inScope = (access: Access) =>
  and(
    eq(approvals.organizationId, access.organizationId),
    scopeToProperties(access, approvals.propertyId),
  ) as SQL

// Only the requester and the addressed approver ever see a request.
const mine = (access: Access) =>
  or(
    eq(approvals.requesterMemberId, access.memberId),
    eq(approvals.approverMemberId, access.memberId),
  )

// Kinds that wait their own days (JOURNAL_APPROVAL_DAYS) and are answered only from the inbox.
const LONG_WAIT: readonly ApprovalKind[] = [
  'manual_journal',
  'credit_note',
  'bill',
  'stock_count',
  'purchase_order',
  'payroll_run',
]
const longWait = (kind: ApprovalKind) => LONG_WAIT.includes(kind)

function statusOf(row: Row, now: Date) {
  return effectiveStatus(
    { status: row.status, expiresAt: row.expiresAt, usedAt: row.usedAt },
    // A journal's or credit note's approval isn't bound to a hotel's business date, only to its
    // own expiry.
    longWait(row.kind)
      ? { asked: row.businessDate, now: row.businessDate }
      : { asked: row.businessDate, now: row.hotelBusinessDate },
    now,
  )
}

const blindCountSubject = (subject: FolioApprovalSubject): FolioApprovalSubject => ({
  ...subject,
  amount: '0.00',
  what: 'sent for approval',
  detail: null,
})

function toView(row: Row, access: Access, now = new Date()): ApprovalView {
  const status = statusOf(row, now)
  // The count is blind: its counter (without STOCK_VALUE_READERS) sees the request, not the sizes.
  const blind =
    row.kind === 'stock_count' &&
    row.requesterMemberId === access.memberId &&
    !seesQuantities(access)
  return {
    id: row.id,
    kind: row.kind,
    propertyId: row.propertyId,
    status,
    method: row.method,
    value: blind ? '0.00' : row.value,
    subject: blind
      ? blindCountSubject(row.subject as FolioApprovalSubject)
      : (row.subject as ApprovalView['subject']),
    requester: { memberId: row.requesterMemberId, name: row.requesterName },
    approver:
      row.approverMemberId && row.approverName
        ? { memberId: row.approverMemberId, name: row.approverName }
        : null,
    comment: row.comment ?? (status === 'cancelled' ? row.reason : null),
    requestedAt: row.requestedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
    usedAt: row.usedAt?.toISOString() ?? null,
    usedFor: row.usedReference,
    role: row.requesterMemberId === access.memberId ? 'requester' : 'approver',
    hotelArchived: row.hotelArchivedAt !== null,
    timeZone: row.timeZone,
  }
}

async function loadRow(db: Reader, access: Access, id: string) {
  const [row] = await selectRows(db, and(inScope(access), eq(approvals.id, id), mine(access)))
  if (!row) throw approvalNotFound()
  return row
}

// The row, locked for an answer or a cancel (approve, decline and cancel race on this lock).
async function lockRow(tx: Tx, access: Access, id: string) {
  const [row] = await selectRows(tx, and(inScope(access), eq(approvals.id, id), mine(access))).for(
    'update',
    { of: approvals },
  )
  if (!row) throw approvalNotFound()
  return row
}

// Every kind registers its permission, how its value is measured and who is asked first; the
// action is evaluated with the kind's own functions (the client sends no figures).
type Evaluated = {
  kind: ApprovalKind
  permission: Permission
  valueKind: 'percent' | 'amount_ngn'
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: AnyApprovalSubject
  // One open request per action: the booking's or change's key, or the penalty's id.
  actionKey: string
  // The booking to resume it ("Continue booking"); only for a new booking's discount.
  draft: unknown
  requesterLimit: string | null
  order: 'limit' | 'role' | 'credit' | 'pos'
  // Never an approver for this one (a transfer's taker).
  excluded?: string | null
  // A credit_limit settlement: over the limit at all, and the account's name (brick 12).
  over?: boolean
  accountName?: string
  // A pay_later action already covered (brick 13b): asking is refused.
  covered?: boolean
  // A manual_journal (stage 5 brick 1): approvers work at every hotel of the company, and the
  // request waits its own days.
  companyHotelIds?: string[]
  expiresAt?: Date
}

async function evaluate(
  db: Pick<Database, 'select' | 'execute'>,
  access: Access,
  action: Action,
  now: Date,
  deviceName: string | null,
): Promise<Evaluated> {
  const context = { now, deviceName }
  // Journals are behind finance (checked in evaluateManualJournal).
  if (action.kind === 'manual_journal') {
    const e = await evaluateManualJournal(db, access, action.journal, context)
    return { ...e, valueKind: 'amount_ngn', draft: null }
  }
  // Supplier bills are behind finance (checked in evaluateBill).
  if (action.kind === 'bill') {
    const e = await evaluateBill(db, access, action.bill, context)
    return { ...e, valueKind: BILL.valueKind, draft: null }
  }
  // Purchase orders are behind inventory (checked in evaluatePurchaseOrder).
  if (action.kind === 'purchase_order') {
    const e = await evaluatePurchaseOrder(db, access, action.order, context)
    return { ...e, valueKind: PURCHASE_ORDER.valueKind, draft: null }
  }
  // Payroll runs are behind hr_payroll (checked in evaluatePayrollRun).
  if (action.kind === 'payroll_run') {
    const e = await evaluatePayrollRun(db, access, action.run, context)
    return { ...e, valueKind: PAYROLL_RUN.valueKind, draft: null }
  }
  // Stock counts are behind inventory (checked in evaluateStockCount).
  if (action.kind === 'stock_count') {
    const e = await evaluateStockCount(db, access, action.count, context)
    return { ...e, valueKind: STOCK_COUNT.valueKind, draft: null }
  }
  // Credit notes are city ledger work, behind front desk (checked in evaluateCreditNote).
  if (action.kind === 'credit_note') {
    const e = await evaluateCreditNote(db, access, action.creditNote, context)
    return { ...e, valueKind: 'amount_ngn', draft: null }
  }
  // POS kinds are behind restaurant_pos (checked in evaluatePos), not the reservations switch.
  if (action.kind === 'pos_void' || action.kind === 'pos_comp') {
    const e = await evaluatePos(db, access, action.kind, action.pos, context)
    return { ...e, valueKind: 'amount_ngn', draft: null }
  }
  requireFeature(access, STAY_DISCOUNT.feature)
  if (action.kind === 'stay_discount') {
    const e = await evaluateStayDiscount(db, access, action, context)
    return {
      kind: STAY_DISCOUNT.kind,
      permission: STAY_DISCOUNT.permission,
      valueKind: STAY_DISCOUNT.valueKind,
      hotel: e.hotel,
      value: e.value,
      bindingHash: e.bindingHash,
      subject: e.subject,
      actionKey: action.booking.idempotencyKey,
      draft: action.booking,
      requesterLimit: discountLimitOf(access),
      order: 'limit',
    }
  }
  if (action.kind === 'modify_discount') {
    const e = await evaluateModifyDiscount(db, access, action, context)
    return {
      ...e,
      kind: MODIFY_DISCOUNT.kind,
      permission: MODIFY_DISCOUNT.permission,
      valueKind: MODIFY_DISCOUNT.valueKind,
      draft: null,
      requesterLimit: discountLimitOf(access),
      order: 'limit',
    }
  }
  if (action.kind === 'cash_variance') {
    const e = await evaluateCashVariance(db, access, action.variance, context)
    return {
      ...e,
      kind: CASH_VARIANCE.kind,
      permission: CASH_VARIANCE.permission,
      valueKind: CASH_VARIANCE.valueKind,
      draft: null,
      requesterLimit: e.subject.requesterLimit,
      order: 'limit',
    }
  }
  if (
    action.kind === 'refund' ||
    action.kind === 'posting_void' ||
    action.kind === 'transfer_confirmation'
  ) {
    const e =
      action.kind === 'refund'
        ? await evaluateRefund(db, access, action.refund, context)
        : action.kind === 'posting_void'
          ? await evaluateVoid(db, access, action.void, context)
          : await evaluateTransfer(db, access, action.transfer, context)
    return { ...e, valueKind: 'amount_ngn', draft: null }
  }
  if (action.kind === 'credit_limit') {
    const e = await evaluateCreditLimit(db, access, action.settlement, context)
    return { ...e, valueKind: CREDIT_LIMIT.valueKind, draft: null }
  }
  if (action.kind === 'pay_later') {
    const e = await evaluatePayLater(db, access, action.payLater, context)
    return { ...e, valueKind: 'amount_ngn', draft: null }
  }
  const e = await evaluateWaiver(db, access, action, context)
  return {
    ...e,
    kind: PENALTY_WAIVER.kind,
    permission: PENALTY_WAIVER.permission,
    valueKind: PENALTY_WAIVER.valueKind,
    draft: null,
    requesterLimit: null,
    order: 'role',
  }
}

// "15%", or "this waiver": what an approver is asked to approve, as people say it.
const whatOf = (kind: ApprovalKind, value: string) =>
  kind === 'penalty_waiver'
    ? 'this waiver'
    : kind === 'manual_journal'
      ? `a ${naira(value)} journal`
      : kind === 'credit_note'
        ? `a ${naira(value)} credit note`
        : kind === 'bill'
          ? `a ${naira(value)} bill`
          : kind === 'stock_count'
            ? `a ${naira(value)} stock count difference`
            : kind === 'purchase_order'
              ? `a ${naira(value)} purchase order`
              : kind === 'payroll_run'
                ? `a ${naira(value)} payroll`
                : kind === 'cash_variance'
                  ? `a ${naira(value)} difference`
                  : kind === 'refund'
                    ? `a ${naira(value)} refund`
                    : kind === 'posting_void'
                      ? `this ${naira(value)} void`
                      : kind === 'transfer_confirmation'
                        ? `this ${naira(value)} transfer`
                        : kind === 'credit_limit'
                          ? `a settlement ${naira(value)} over the credit limit`
                          : kind === 'pay_later'
                            ? `Pay later ${naira(value)}`
                            : kind === 'pos_void'
                              ? `this ${naira(value)} void after send`
                              : kind === 'pos_comp'
                                ? `this ${naira(value)} comp`
                                : `${formatPercent(value)}%`

// Asking only makes sense over the requester's own limit, or without the permission.
function requireNeeded(access: Access, evaluated: Evaluated) {
  // Decision 0041: the owner never asks; each kind completes the owner's action at once. Safe for
  // every kind because effectiveRules gives the owner every permission with no limit whatever the
  // overrides, so no limit check can leave the owner blocked with nobody to ask.
  if (ownerSelfApproves(access)) throw ownerNeedsNoApproval()
  // Every manual journal needs a second person (plan ⚑ 3), whatever the drafter may do.
  if (evaluated.kind === 'manual_journal') return
  // Every credit note too (plan ⚑ 9).
  if (evaluated.kind === 'credit_note') return
  // Nobody approves their own bill or order (stage-6 test fixes, D42), so both are asked whatever
  // the requester's own limit; the owner, who approves their own, never gets here (above).
  if (evaluated.kind === 'bill' || evaluated.kind === 'purchase_order') return
  // Every payroll run needs a second person, unless the owner sends it (approved at once there).
  if (evaluated.kind === 'payroll_run') return
  // A count waits for approval only above the hotel's count limit, decided by Submit count.
  if (evaluated.kind === 'stock_count') return
  if (evaluated.kind === 'pos_void' || evaluated.kind === 'pos_comp') {
    if (!posApprovalNeeded(access)) throw notNeeded(evaluated.value)
    return
  }
  if (evaluated.kind === 'pay_later') {
    payLaterNeeded(access, { covered: evaluated.covered ?? false })
    return
  }
  if (evaluated.kind === 'credit_limit') {
    creditLimitNeeded(access, {
      ...evaluated,
      kind: 'credit_limit',
      order: 'credit',
      subject: evaluated.subject as never,
      excluded: null,
      over: evaluated.over ?? false,
      accountName: evaluated.accountName ?? '',
    })
    return
  }
  if (isFolioKind(evaluated.kind)) {
    if (
      !folioApprovalNeeded(access, {
        ...evaluated,
        kind: evaluated.kind,
        order: evaluated.order === 'limit' ? 'limit' : 'role',
        subject: evaluated.subject as never,
        excluded: evaluated.excluded ?? null,
      })
    ) {
      throw notNeeded(evaluated.value)
    }
    return
  }
  if (evaluated.kind === 'cash_variance') {
    if (!needsApproval(access, evaluated.value)) throw withinLimit(evaluated.value)
    return
  }
  if (evaluated.kind === 'penalty_waiver') {
    if (can(access, PENALTY_WAIVER.permission)) throw waiverNotNeeded()
    return
  }
  if (!overLimit(evaluated.value, discountLimitOf(access))) throw notNeeded(evaluated.value)
}

async function requireApprover(
  db: Reader,
  access: Access,
  evaluated: Evaluated,
  approverMemberId: string,
): Promise<Candidate> {
  if (approverMemberId === access.memberId) throw selfApproval(evaluated.kind)
  if (evaluated.excluded && approverMemberId === evaluated.excluded) {
    throw longWait(evaluated.kind) ? selfApproval(evaluated.kind) : selfConfirm()
  }
  const where = { organizationId: access.organizationId, propertyId: evaluated.hotel.id }
  const found = await candidate(db, where, evaluated.permission, evaluated.value, approverMemberId)
  if (!found) {
    // Never reveals whether the id is a member elsewhere: the same words for anyone not eligible.
    const [named] = await db
      .select({ name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(eq(members.id, approverMemberId), eq(members.organizationId, access.organizationId)),
      )
    throw approverNotEligible(
      named?.name ?? 'That person',
      whatOf(evaluated.kind, evaluated.value),
      evaluated.hotel.name,
    )
  }
  if (
    evaluated.companyHotelIds &&
    !(await coversCompany(db, access.organizationId, found.memberId, evaluated.companyHotelIds))
  ) {
    throw approverNotEligible(
      found.name,
      whatOf(evaluated.kind, evaluated.value),
      evaluated.hotel.name,
    )
  }
  if (!found.hasPin) throw needsPin(found.name)
  if (found.pinNeedsReset) throw pinNeedsReset(`${firstNameOf(found.name)}'s`)
  return found
}

export async function lockPin(tx: Tx, organizationId: string, memberId: string) {
  const [row] = await tx
    .select({
      pinId: memberPins.id,
      pinHash: memberPins.pinHash,
      offlineKey: memberPins.offlineKey,
      failedAttempts: memberPins.failedAttempts,
      lockedUntil: memberPins.lockedUntil,
      lockCount: memberPins.lockCount,
      memberId: memberPins.memberId,
      name: users.name,
    })
    .from(memberPins)
    .innerJoin(members, eq(members.id, memberPins.memberId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(memberPins.memberId, memberId), eq(memberPins.organizationId, organizationId)))
    .for('update', { of: memberPins })
  return row
}

export function pinFailure(
  check: Exclude<PinCheck, { ok: true }>,
  name: string,
  tz: string,
  own: boolean,
) {
  const whose = own ? 'Your' : `${firstNameOf(name)}'s`
  if (check.code === 'WRONG_PIN') return wrongPin(check.triesLeft)
  if (check.code === 'PIN_LOCKED') return pinLocked(whose, check.lockedUntil, tz, own)
  return pinNeedsReset(whose)
}

// Earlier open requests for the same booking are cancelled when it is asked again.
// Asking again for the same booking supersedes what was asked before: a pending request, and an
// approval given but not used, so one booking never holds two usable approvals.
const SUPERSEDED = 'Asked again'

async function cancelOthers(tx: Tx, access: Access, actionKey: string, businessDate: string) {
  const open = await tx
    .select({ id: approvals.id, status: approvals.status, propertyId: approvals.propertyId })
    .from(approvals)
    .where(
      and(
        eq(approvals.organizationId, access.organizationId),
        eq(approvals.requesterMemberId, access.memberId),
        eq(approvals.actionKey, actionKey),
        inArray(approvals.status, ['pending', 'approved']),
        isNull(approvals.usedAt),
      ),
    )
    .orderBy(asc(approvals.id))
    .for('update')
  if (open.length === 0) return
  await tx
    .update(approvals)
    .set({ status: 'cancelled', draft: null, reason: SUPERSEDED, updatedAt: new Date() })
    .where(
      inArray(
        approvals.id,
        open.map((row) => row.id),
      ),
    )
  for (const row of open) {
    await recordAudit(tx, access, {
      action: 'approval.cancelled',
      entityType: 'approval',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate,
      reason: SUPERSEDED,
      before: { status: row.status },
      after: { status: 'cancelled' },
    })
  }
}

// A requester can have a few requests waiting at once, not a flood of them.
export const MAX_OPEN_REQUESTS = 5

async function requireRoomForAnother(db: Reader, access: Access, actionKey: string, now: Date) {
  const [row] = await db
    .select({ value: count() })
    .from(approvals)
    .innerJoin(properties, eq(properties.id, approvals.propertyId))
    .where(
      and(
        eq(approvals.organizationId, access.organizationId),
        eq(approvals.requesterMemberId, access.memberId),
        not(eq(approvals.actionKey, actionKey)),
        openNow(now),
      ),
    )
  if ((row?.value ?? 0) >= MAX_OPEN_REQUESTS) throw tooManyOpenRequests(MAX_OPEN_REQUESTS)
}

// --- Asking ---------------------------------------------------------------------------------------

export type ThisDevice = Awaited<ReturnType<typeof thisDevice>>

export async function listApprovers(
  db: Database,
  access: Access,
  action: Action,
  device: ThisDevice,
): Promise<Approvers> {
  const evaluated = await evaluate(db, access, action, new Date(), device?.name ?? null)
  requireNeeded(access, evaluated)
  const found = await approversFor(
    db,
    { organizationId: access.organizationId, propertyId: evaluated.hotel.id },
    evaluated.permission,
    evaluated.value,
    access.memberId,
    evaluated.order,
  )
  const excluded = (c: { memberId: string }) => c.memberId !== evaluated.excluded
  const covering = new Set<string>()
  for (const c of found.approvers) {
    if (
      !evaluated.companyHotelIds ||
      (await coversCompany(db, access.organizationId, c.memberId, evaluated.companyHotelIds))
    ) {
      covering.add(c.memberId)
    }
  }
  return {
    approvers: found.approvers
      .filter((c) => excluded(c) && covering.has(c.memberId))
      .map((c) => ({
        memberId: c.memberId,
        name: c.name,
        role: c.roleLabel,
        limit: c.limit,
      })),
    withoutPin: found.withoutPin,
    canApproveHere: !longWait(evaluated.kind) && device?.propertyId === evaluated.hotel.id,
    subject: evaluated.subject,
    value: evaluated.value,
  }
}

// Before a credit note is drafted: who can approve one at the invoice's hotel (finance, group admins
// and the owner, never the drafter). The same list the inbox request is checked against.
export async function creditNoteApproverList(
  db: Reader,
  access: Access,
  propertyId: string,
  value: string,
): Promise<{ approvers: Approvers['approvers']; withoutPin: string[] }> {
  const found = await approversFor(
    db,
    { organizationId: access.organizationId, propertyId },
    CREDIT_NOTE.permission,
    value,
    access.memberId,
    'credit',
  )
  return {
    approvers: found.approvers.map((c) => ({
      memberId: c.memberId,
      name: c.name,
      role: c.roleLabel,
      limit: c.limit,
    })),
    withoutPin: found.withoutPin,
  }
}

// Before a bill is submitted: who can approve it at its hotel (bill.approve with a limit covering
// the total, never the enterer). The same list the inbox request is checked against.
export async function billApproverList(
  db: Reader,
  access: Access,
  propertyId: string,
  value: string,
): Promise<{ approvers: Approvers['approvers']; withoutPin: string[] }> {
  const found = await approversFor(
    db,
    { organizationId: access.organizationId, propertyId },
    BILL.permission,
    value,
    access.memberId,
    'limit',
  )
  return {
    approvers: found.approvers.map((c) => ({
      memberId: c.memberId,
      name: c.name,
      role: c.roleLabel,
      limit: c.limit,
    })),
    withoutPin: found.withoutPin,
  }
}

// Approve here: the approver types their PIN on the requester's screen, which must be a registered
// device of the hotel (a 4-digit PIN is safe only behind the device secret, decision 0022). The
// requester's session is unchanged; no session is made for the approver.
export async function approveHere(
  db: Database,
  access: Access,
  input: z.output<typeof approveHereSchema>,
  device: ThisDevice,
): Promise<ApprovalView> {
  // A double submit or a retry returns the approval already given, never a second one.
  const replayed = await replay(db, access, input.idempotencyKey)
  if (replayed) return replayed
  const now = new Date()
  const evaluated = await evaluate(db, access, input, now, device?.name ?? null)
  if (longWait(evaluated.kind)) throw journalInboxOnly()
  if (!device || device.propertyId !== evaluated.hotel.id) throw pinHereNeedsDevice()
  if (wrongTriesLeft(access.memberId) <= 0) throw tooManyWrongPins()
  requireNeeded(access, evaluated)
  const approver = await requireApprover(db, access, evaluated, input.approverMemberId)
  const businessDate = evaluated.hotel.businessDate
  const id = newId()
  let outcome: { id: string } | Failure
  try {
    outcome = await db.transaction(async (tx): Promise<{ id: string } | Failure> => {
      const pin = await lockPin(tx, access.organizationId, approver.memberId)
      if (!pin) return { error: needsPin(approver.name) }
      const checked = await tryPin(tx, pin, input.pin, {
        organizationId: access.organizationId,
        propertyId: evaluated.hotel.id,
        deviceId: device.id,
        deviceName: device.name,
        actorLabel: 'Approvals',
        actor: { ...access, deviceId: device.id },
      })
      if (!('ok' in checked)) {
        // A wrong PIN (or the one that locks it) counts against this desk as well as the approver.
        if (!pinBlocked(pin)) countWrongTry(access.memberId)
        return { error: pinFailure(checked, approver.name, evaluated.hotel.timeZone, false) }
      }
      await cancelOthers(tx, access, evaluated.actionKey, businessDate)
      await tx.insert(approvals).values({
        id,
        organizationId: access.organizationId,
        propertyId: evaluated.hotel.id,
        kind: evaluated.kind,
        permission: evaluated.permission,
        value: evaluated.value,
        valueKind: evaluated.valueKind,
        status: 'approved',
        method: 'pin_here',
        requesterMemberId: access.memberId,
        requesterName: access.userName,
        requesterLimit: evaluated.requesterLimit,
        approverMemberId: approver.memberId,
        approverName: approver.name,
        approverLimit: approver.limit,
        bindingHash: evaluated.bindingHash,
        subject: evaluated.subject,
        actionKey: evaluated.actionKey,
        businessDate,
        requestedAt: now,
        answeredAt: now,
        expiresAt: later(now),
        requestDeviceId: device.id,
        approverDeviceId: device.id,
        idempotencyKey: input.idempotencyKey,
      })
      await recordAudit(
        tx,
        { ...access, deviceId: device.id },
        {
          action: 'approval.granted',
          entityType: 'approval',
          entityId: id,
          propertyId: evaluated.hotel.id,
          businessDate,
          approverMemberId: approver.memberId,
          after: {
            approvalId: id,
            kind: evaluated.kind,
            permission: evaluated.permission,
            value: evaluated.value,
            method: 'pin_here',
            device: device.name,
            requesterMemberId: access.memberId,
            requesterName: access.userName,
            requesterLimit: evaluated.requesterLimit,
            approverName: approver.name,
            approverLimit: approver.limit,
            subject: evaluated.subject,
            expiresAt: later(now).toISOString(),
          },
        },
      )
      return { id }
    })
  } catch (error) {
    // The same key submitted twice at once: the second finds the first's approval.
    if (isUniqueViolation(error)) {
      const again = await replay(db, access, input.idempotencyKey)
      if (again) return again
    }
    throw error
  }
  if ('error' in outcome) throw outcome.error
  return toView(await loadRow(db, access, outcome.id), access, now)
}

// Ask in the inbox: a pending request to the one manager the requester picked, with what they see
// and, for the requester only, the booking to resume it. A double tap or a retry returns it again.
export async function requestApproval(
  db: ServiceDb,
  access: Access,
  input: z.output<typeof requestApprovalSchema>,
  device: ThisDevice,
): Promise<ApprovalView> {
  const replayed = await replay(db, access, input.idempotencyKey)
  if (replayed) return replayed
  const now = new Date()
  // A waiver goes to the inbox only for a penalty already recorded: the approver then applies it.
  if (input.kind === 'penalty_waiver' && input.waiver.target !== 'penalty') {
    throw inboxNeedsRecordedPenalty()
  }
  // A POS void or comp is approved on the tablet, where the item is (spec: stage-3-voids-and-comps).
  if (input.kind === 'pos_void' || input.kind === 'pos_comp') throw pinHereNeedsDevice()
  const evaluated = await evaluate(db, access, input, now, device?.name ?? null)
  requireNeeded(access, evaluated)
  const approver = await requireApprover(db, access, evaluated, input.approverMemberId)
  await requireRoomForAnother(db, access, evaluated.actionKey, now)
  const businessDate = evaluated.hotel.businessDate
  const id = newId()
  try {
    await db.transaction(async (tx) => {
      // A journal is locked before any approval row: the order approve and decline take.
      if (evaluated.kind === 'manual_journal') await lockJournalRow(tx, evaluated.actionKey)
      if (evaluated.kind === 'credit_note') {
        await lockCreditNoteForAnswer(tx, access.organizationId, evaluated.actionKey)
      }
      if (evaluated.kind === 'bill') {
        await lockBillForAnswer(tx, access.organizationId, evaluated.actionKey)
      }
      if (evaluated.kind === 'stock_count') {
        await lockCountForAnswer(tx, access, evaluated.actionKey)
      }
      if (evaluated.kind === 'purchase_order') {
        await lockOrderForAnswer(tx, access.organizationId, evaluated.actionKey)
      }
      if (evaluated.kind === 'payroll_run') await lockRunForAnswer(tx, access, evaluated.actionKey)
      await cancelOthers(tx, access, evaluated.actionKey, businessDate)
      await tx.insert(approvals).values({
        id,
        organizationId: access.organizationId,
        propertyId: evaluated.hotel.id,
        kind: evaluated.kind,
        permission: evaluated.permission,
        value: evaluated.value,
        valueKind: evaluated.valueKind,
        status: 'pending',
        requesterMemberId: access.memberId,
        requesterName: access.userName,
        requesterLimit: evaluated.requesterLimit,
        approverMemberId: approver.memberId,
        approverName: approver.name,
        bindingHash: evaluated.bindingHash,
        subject: evaluated.subject,
        draft: evaluated.draft,
        actionKey: evaluated.actionKey,
        businessDate,
        requestedAt: now,
        expiresAt: evaluated.expiresAt ?? later(now),
        requestDeviceId: device?.id ?? null,
        idempotencyKey: input.idempotencyKey,
      })
      await recordAudit(
        tx,
        { ...access, deviceId: device?.id ?? access.deviceId },
        {
          action: 'approval.requested',
          entityType: 'approval',
          entityId: id,
          propertyId: evaluated.hotel.id,
          businessDate,
          after: {
            approvalId: id,
            kind: evaluated.kind,
            permission: evaluated.permission,
            value: evaluated.value,
            requesterName: access.userName,
            requesterLimit: evaluated.requesterLimit,
            approverMemberId: approver.memberId,
            approverName: approver.name,
            subject: evaluated.subject,
            expiresAt: (evaluated.expiresAt ?? later(now)).toISOString(),
          },
        },
      )
      if (evaluated.kind === 'manual_journal') {
        await markPending(tx, access, evaluated.actionKey, id, approver.name)
      }
      if (evaluated.kind === 'credit_note') await markCreditNoteSent(tx, evaluated.actionKey, id)
      if (evaluated.kind === 'bill') await markBillSent(tx, evaluated.actionKey, id)
      if (evaluated.kind === 'stock_count') {
        await markCountSent(tx, evaluated.actionKey, {
          id,
          approverMemberId: approver.memberId,
          approverName: approver.name,
        })
      }
      if (evaluated.kind === 'purchase_order') {
        await markOrderSent(tx, evaluated.actionKey, {
          id,
          approverMemberId: approver.memberId,
          approverName: approver.name,
        })
      }
      if (evaluated.kind === 'payroll_run') {
        await markRunSent(tx, evaluated.actionKey, {
          id,
          approverMemberId: approver.memberId,
          approverName: approver.name,
        })
      }
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      const again = await replay(db, access, input.idempotencyKey)
      if (again) return again
    }
    throw error
  }
  return toView(await loadRow(db, access, id), access, now)
}

async function replay(db: Reader, access: Access, key: string) {
  const [row] = await selectRows(
    db,
    and(
      inScope(access),
      eq(approvals.idempotencyKey, key),
      eq(approvals.requesterMemberId, access.memberId),
    ),
  )
  return row ? toView(row, access) : undefined
}

// --- Reading --------------------------------------------------------------------------------------

export async function getApproval(
  db: Database,
  access: Access,
  id: string,
): Promise<ApprovalDetail> {
  const row = await loadRow(db, access, id)
  const view = toView(row, access)
  const open = view.status === 'pending' || (view.status === 'approved' && !view.usedAt)
  const draft =
    view.role === 'requester' && open && row.draft && row.kind === 'stay_discount'
      ? createReservationSchema.safeParse(row.draft)
      : undefined
  return { ...view, draft: draft?.success ? draft.data : null }
}

const openNow = (now: Date) =>
  and(
    eq(approvals.status, 'pending'),
    gt(approvals.expiresAt, now),
    or(
      inArray(approvals.kind, [...LONG_WAIT]),
      eq(approvals.businessDate, properties.businessDate),
    ),
  ) as SQL

// The hotel picked in the top bar: in the member's scope; an archived hotel stays readable.
async function requireReadableHotel(db: Reader, access: Access, propertyId: string) {
  const [hotel] = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  if (!hotel) throw hotelNotFound()
}

function viewWhere(
  access: Access,
  input: {
    view: 'waiting' | 'asked' | 'done'
    propertyId?: string | undefined
    today?: boolean | undefined
  },
  now: Date,
) {
  const byView =
    input.view === 'waiting'
      ? and(eq(approvals.approverMemberId, access.memberId), openNow(now))
      : input.view === 'done'
        ? and(eq(approvals.approverMemberId, access.memberId), not(openNow(now)))
        : eq(approvals.requesterMemberId, access.memberId)
  return and(
    inScope(access),
    input.propertyId ? eq(approvals.propertyId, input.propertyId) : undefined,
    input.today ? eq(approvals.businessDate, properties.businessDate) : undefined,
    byView,
  ) as SQL
}

export async function listApprovals(
  db: Database,
  access: Access,
  input: z.output<typeof listApprovalsSchema>,
): Promise<Page<ApprovalView>> {
  if (input.propertyId) await requireReadableHotel(db, access, input.propertyId)
  const now = new Date()
  const where = viewWhere(access, input, now)
  const order = input.view === 'waiting' ? asc(approvals.requestedAt) : desc(approvals.requestedAt)
  const [rows, [total]] = await Promise.all([
    selectRows(db, where)
      .orderBy(order, asc(approvals.id))
      .limit(input.pageSize)
      .offset(pageOffset(input)),
    db
      .select({ value: count() })
      .from(approvals)
      .innerJoin(properties, eq(properties.id, approvals.propertyId))
      .where(where),
  ])
  return toPage(
    rows.map((row) => toView(row, access, now)),
    total?.value ?? 0,
    input,
  )
}

export async function countWaiting(
  db: Database,
  access: Access,
  input: { propertyId?: string | undefined },
): Promise<{ waiting: number }> {
  if (input.propertyId) await requireReadableHotel(db, access, input.propertyId)
  const [row] = await db
    .select({ value: count() })
    .from(approvals)
    .innerJoin(properties, eq(properties.id, approvals.propertyId))
    .where(viewWhere(access, { view: 'waiting', propertyId: input.propertyId }, new Date()))
  return { waiting: row?.value ?? 0 }
}

// Every approval still open at one hotel, whoever it waits on: the Vento support view's figure
// (decision 0050), which no member's "waiting for you" filter would give. Same "open" as above.
export async function countOpenAtHotel(
  db: Database,
  organizationId: string,
  propertyId: string,
  now: Date = new Date(),
): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(approvals)
    .innerJoin(properties, eq(properties.id, approvals.propertyId))
    .where(
      and(
        eq(approvals.organizationId, organizationId),
        eq(approvals.propertyId, propertyId),
        openNow(now),
      ),
    )
  return row?.value ?? 0
}

// --- Answering ------------------------------------------------------------------------------------

// Answering follows the kind's module: journals are behind finance, the rest behind front desk.
const featureOf = (kind: ApprovalKind) =>
  kind === 'manual_journal' || kind === 'bill'
    ? 'finance'
    : kind === 'stock_count' || kind === 'purchase_order'
      ? 'inventory'
      : kind === 'payroll_run'
        ? 'hr_payroll'
        : STAY_DISCOUNT.feature

// A credit note's hotel FOR SHARE (lock step 2: its business date can't roll while it is stamped),
// then its account (2e) and the credit note, before the approval row.
async function holdCreditNote(tx: Tx, access: Access, peek: Row) {
  const hotel = await holdBookingHotel(tx, access, peek.propertyId)
  await lockCreditNoteForAnswer(tx, access.organizationId, peek.actionKey)
  return hotel
}

function requireAnswerable(row: Row, access: Access, now: Date) {
  if (row.approverMemberId !== access.memberId) {
    // The requester reading their own request can't answer it.
    if (row.requesterMemberId === access.memberId) throw selfApproval(row.kind)
    throw approvalNotFound()
  }
  const status = statusOf(row, now)
  if (status !== 'pending') {
    throw notPending({
      status,
      reason: row.reason,
      requesterName: row.requesterName,
      answeredAt: row.answeredAt,
      expiresAt: row.expiresAt,
      updatedAt: row.updatedAt,
      usedAt: row.usedAt,
      timeZone: row.timeZone,
    })
  }
  if (row.hotelArchivedAt) throw hotelArchived()
}

// Approve from the inbox: the addressed approver, from any session, with their own PIN.
export async function approveRequest(
  db: ServiceDb,
  access: Access,
  input: { id: string; pin: string; comment?: string | undefined },
): Promise<ApprovalView> {
  const now = new Date()
  // A waiver is applied in this transaction (decision 0028), so it locks its reservation first
  // (lock step 2b, looked up without a lock), then the approval, then the PIN, then the penalty:
  // the same order as a cancel or a waiver from the Penalty card, so they can't deadlock.
  const peek = await loadRow(db, access, input.id)
  requireFeature(access, featureOf(peek.kind))
  const outcome = await db.transaction(async (tx): Promise<{ ok: true } | Failure> => {
    // A journal posts on this yes: the journal first (the order Submit takes), then the approval.
    if (peek.kind === 'manual_journal') await lockJournalRow(tx, peek.actionKey)
    const noteHotel = peek.kind === 'credit_note' ? await holdCreditNote(tx, access, peek) : null
    // A bill posts on this yes: its hotel FOR SHARE (lock step 2), then the bill, then the approval.
    if (peek.kind === 'bill') {
      await holdBookingHotel(tx, access, peek.propertyId)
      await lockBillForAnswer(tx, access.organizationId, peek.actionKey)
    }
    // A count posts on this yes: its hotel FOR SHARE, its store, then the count, then the approval.
    if (peek.kind === 'stock_count') await lockCountForAnswer(tx, access, peek.actionKey)
    // An order is approved on this yes: its hotel FOR SHARE, then the order, then the approval.
    if (peek.kind === 'purchase_order') {
      await lockOrderForAnswer(tx, access.organizationId, peek.actionKey)
    }
    // A run is approved, posted and its remittances written on this yes: the run, then the approval.
    if (peek.kind === 'payroll_run') await lockRunForAnswer(tx, access, peek.actionKey)
    // The hotel FOR SHARE first (lock step 2: the business date can't roll and the hotel can't be
    // archived while the waiver is stamped), then the reservation (2b): the order cancel takes, and
    // night audit (hotel FOR UPDATE, then reservations) can't cross it.
    let waiverHotel: BookingHotel | null = null
    if (peek.kind === PENALTY_WAIVER.kind) {
      waiverHotel = await holdBookingHotel(tx, access, peek.propertyId)
      await lockReservationRow(tx, (peek.subject as WaiverSubject).reservationId)
    }
    // A transfer confirmation is applied at once too: the hotel (2) and the reservation (2b) first.
    let transferStay: Awaited<ReturnType<typeof holdStay>> | null = null
    if (peek.kind === 'transfer_confirmation') {
      const found = await findTransfer(tx, access, peek.actionKey)
      if (found.payment.byMemberId === access.memberId) throw selfConfirm()
      transferStay = await holdStay(tx, access, found.stayId)
    }
    const row = await lockRow(tx, access, input.id)
    requireAnswerable(row, access, now)
    const where = { organizationId: access.organizationId, propertyId: row.propertyId }
    const hotel = (row.subject as { hotelName: string }).hotelName
    if (!(await stillWorksAt(tx, access.organizationId, row.propertyId, row.requesterMemberId))) {
      throw requesterLeft(row.requesterName, hotel)
    }
    const me = await candidate(tx, where, row.permission as Permission, row.value, access.memberId)
    if (!me) throw approverNotEligible(access.userName, whatOf(row.kind, row.value), hotel)
    const pin = await lockPin(tx, access.organizationId, access.memberId)
    if (!pin) throw needsPin(access.userName)
    const blocked = pinBlocked(pin, now)
    if (blocked) return { error: pinFailure(blocked, access.userName, row.timeZone, true) }
    const checked = await tryPin(tx, pin, input.pin, {
      organizationId: access.organizationId,
      propertyId: row.propertyId,
      deviceId: access.deviceId,
      deviceName: null,
      actorLabel: 'Approvals',
      actor: access,
    })
    if (!('ok' in checked))
      return { error: pinFailure(checked, access.userName, row.timeZone, true) }
    const comment = input.comment?.trim() || null
    await tx
      .update(approvals)
      .set({
        status: 'approved',
        method: 'inbox',
        approverName: access.userName,
        approverLimit: me.limit,
        comment,
        answeredAt: now,
        expiresAt: later(now),
        approverDeviceId: access.deviceId,
        updatedAt: now,
      })
      .where(eq(approvals.id, row.id))
    await recordAudit(tx, access, {
      action: 'approval.granted',
      entityType: 'approval',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: row.businessDate,
      approverMemberId: access.memberId,
      after: {
        approvalId: row.id,
        method: 'inbox',
        value: row.value,
        approverName: access.userName,
        approverLimit: me.limit,
        requesterMemberId: row.requesterMemberId,
        requesterName: row.requesterName,
        comment,
        expiresAt: later(now).toISOString(),
      },
    })
    if (row.kind === PENALTY_WAIVER.kind && waiverHotel) {
      await applyInboxWaiver(tx, access, row, waiverHotel, now)
    }
    if (row.kind === 'transfer_confirmation' && transferStay) {
      await applyInboxConfirmation(tx, access, row, transferStay, now)
    }
    if (row.kind === 'manual_journal') await applyJournalApproval(tx, access, row, now)
    if (row.kind === 'bill') await applyBillApproval(tx, access, row)
    if (row.kind === 'stock_count') await applyCountApproval(tx, access, row)
    if (row.kind === 'purchase_order') await applyOrderApproval(tx, access, row)
    if (row.kind === 'payroll_run') await applyRunApproval(tx, access, row)
    if (row.kind === 'credit_note' && noteHotel) {
      await applyCreditNoteApproval(
        tx,
        access,
        row,
        { ...noteHotel, live: noteHotel.liveSince !== null },
        now,
      )
    }
    return { ok: true }
  })
  if ('error' in outcome) throw outcome.error
  return toView(await loadRow(db, access, input.id), access)
}

// Decision 0028: the penalty a waiver binds to is already recorded and can't change, so the
// approver's yes applies it at once, in their transaction; the requester needn't come back. The
// approver acts; the requester is named on the event (`requestedBy`) and as who waived it.
async function applyInboxWaiver(tx: Tx, access: Access, row: Row, hotel: BookingHotel, now: Date) {
  const subject = row.subject as WaiverSubject
  if (!subject.penaltyId) throw inboxNeedsRecordedPenalty()
  const found = await findPenalty(tx, access, subject.penaltyId)
  const penalty = await lockPenalty(tx, found.id)
  const binding = waiverBinding({
    propertyId: penalty.propertyId,
    reservationId: penalty.reservationId,
    target: 'penalty',
    version: null,
    penaltyKind: penalty.kind,
    amount: penalty.amount,
    changeHash: null,
    penaltyId: penalty.id,
    reason: subject.waiverReason,
  })
  if (binding !== row.bindingHash) throw approvalNotMatching(access.userName)
  const requester = { memberId: row.requesterMemberId, name: row.requesterName }
  await applyWaiver(
    tx,
    access,
    hotel,
    penalty,
    {
      reason: subject.waiverReason,
      approval: {
        id: row.id,
        approverMemberId: access.memberId,
        approverName: access.userName,
        approverLimit: null,
        method: 'inbox',
        deviceName: null,
        value: row.value,
      },
    },
    { idempotencyKey: newId(), requestHash: row.id, requestedBy: requester, by: requester, now },
  )
}

// The approver's yes to a transfer confirmation confirms it in their transaction; the requester is
// named as who asked.
async function applyInboxConfirmation(
  tx: Tx,
  access: Access,
  row: Row,
  money: Awaited<ReturnType<typeof holdStay>>,
  now: Date,
) {
  const found = await findTransfer(tx, access, row.actionKey)
  if (
    transferBinding({ paymentId: found.payment.id, amountNgn: found.payment.amountNgn }) !==
    row.bindingHash
  ) {
    throw approvalNotMatching(access.userName)
  }
  await tx
    .update(approvals)
    .set({
      usedAt: now,
      usedEntityType: 'payment',
      usedEntityId: found.payment.id,
      usedReference: money.loaded.reservation.number,
      updatedAt: now,
    })
    .where(eq(approvals.id, row.id))
  await applyConfirmation(
    tx,
    access,
    {
      payment: found.payment,
      businessDate: money.hotel.businessDate,
      reservationNumber: money.loaded.reservation.number,
      guestName: `${money.loaded.guest.firstName} ${money.loaded.guest.lastName}`,
    },
    'inbox',
    null,
    { memberId: row.requesterMemberId, name: row.requesterName },
  )
}

export async function declineRequest(
  db: Database,
  access: Access,
  input: { id: string; comment: string },
): Promise<ApprovalView> {
  const peek = await loadRow(db, access, input.id)
  requireFeature(access, featureOf(peek.kind))
  const now = new Date()
  await db.transaction(async (tx) => {
    if (peek.kind === 'manual_journal') await lockJournalRow(tx, peek.actionKey)
    if (peek.kind === 'credit_note')
      await lockCreditNoteForAnswer(tx, access.organizationId, peek.actionKey)
    if (peek.kind === 'bill') await lockBillForAnswer(tx, access.organizationId, peek.actionKey)
    if (peek.kind === 'stock_count') await lockCountForAnswer(tx, access, peek.actionKey)
    if (peek.kind === 'purchase_order') {
      await lockOrderForAnswer(tx, access.organizationId, peek.actionKey)
    }
    if (peek.kind === 'payroll_run') await lockRunForAnswer(tx, access, peek.actionKey)
    const row = await lockRow(tx, access, input.id)
    requireAnswerable(row, access, now)
    const comment = input.comment.trim()
    if (!comment) throw commentRequired(row.requesterName)
    await tx
      .update(approvals)
      .set({
        status: 'declined',
        method: 'inbox',
        comment,
        draft: null,
        answeredAt: now,
        approverDeviceId: access.deviceId,
        updatedAt: now,
      })
      .where(eq(approvals.id, row.id))
    await recordAudit(tx, access, {
      action: 'approval.declined',
      entityType: 'approval',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: row.businessDate,
      reason: comment,
      approverMemberId: access.memberId,
      after: {
        approvalId: row.id,
        value: row.value,
        approverName: access.userName,
        requesterMemberId: row.requesterMemberId,
        requesterName: row.requesterName,
      },
    })
    // A declined journal goes back to its drafter with the approver's words.
    if (row.kind === 'manual_journal') await backToDraft(tx, access, row.actionKey, { comment })
    // A declined credit note is rejected, with the approver's words.
    if (row.kind === 'credit_note') {
      await closeCreditNote(tx, access, row.actionKey, { status: 'rejected', reason: comment }, now)
    }
    // A declined bill goes back to its enterer as a draft, with the approver's words.
    if (row.kind === 'bill') await billBackToDraft(tx, access, row.actionKey, { comment })
    // A declined count is cancelled with the approver's words: nothing moved.
    if (row.kind === 'stock_count') await countAnswered(tx, access, row.actionKey, comment)
    // A declined order goes back to its raiser as a draft, with the approver's words.
    if (row.kind === 'purchase_order') {
      await orderBackToDraft(tx, access, row.actionKey, { comment })
    }
    // Send back: the run is a draft again, with the approver's words.
    if (row.kind === 'payroll_run') await runBackToDraft(tx, access, row.actionKey, { comment })
  })
  return toView(await loadRow(db, access, input.id), access)
}

// The requester withdraws a pending request. An approval already given isn't withdrawn: the first
// answer wins, and one that no longer matches the booking simply expires unused.
export async function cancelRequest(
  db: Database,
  access: Access,
  input: { id: string; reason: CancelReason },
): Promise<ApprovalView> {
  const now = new Date()
  const peek = await loadRow(db, access, input.id)
  // A counter who could withdraw would count again until it matched: the approver answers it.
  if (peek.kind === 'stock_count') throw countNoWithdraw()
  await db.transaction(async (tx) => {
    if (peek.kind === 'manual_journal') await lockJournalRow(tx, peek.actionKey)
    if (peek.kind === 'credit_note')
      await lockCreditNoteForAnswer(tx, access.organizationId, peek.actionKey)
    if (peek.kind === 'bill') await lockBillForAnswer(tx, access.organizationId, peek.actionKey)
    if (peek.kind === 'purchase_order') {
      await lockOrderForAnswer(tx, access.organizationId, peek.actionKey)
    }
    if (peek.kind === 'payroll_run') await lockRunForAnswer(tx, access, peek.actionKey)
    const row = await lockRow(tx, access, input.id)
    if (row.requesterMemberId !== access.memberId) throw approvalNotFound()
    const status = statusOf(row, now)
    if (status !== 'pending') throw cantCancel(status)
    const reason = CANCEL_REASON_LABELS[input.reason]
    await tx
      .update(approvals)
      .set({ status: 'cancelled', draft: null, reason, updatedAt: now })
      .where(eq(approvals.id, row.id))
    const event: AuditEvent = {
      action: 'approval.cancelled',
      entityType: 'approval',
      entityId: row.id,
      propertyId: row.propertyId,
      businessDate: row.businessDate,
      reason,
      before: { status: row.status },
      after: { status: 'cancelled', approverName: row.approverName },
    }
    await recordAudit(tx, access, event)
    if (row.kind === 'manual_journal') await backToDraft(tx, access, row.actionKey, null)
    if (row.kind === 'credit_note') {
      await closeCreditNote(tx, access, row.actionKey, { status: 'withdrawn', reason }, now)
    }
    if (row.kind === 'bill') await billBackToDraft(tx, access, row.actionKey, null)
    if (row.kind === 'purchase_order') await orderBackToDraft(tx, access, row.actionKey, null)
    if (row.kind === 'payroll_run') await runBackToDraft(tx, access, row.actionKey, null)
  })
  return toView(await loadRow(db, access, input.id), access)
}
