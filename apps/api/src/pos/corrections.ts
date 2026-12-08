// Voids after send and comps (Stage 3 brick 4, spec: docs/specs/stage-3-voids-and-comps.md, plan
// ⚑ 6). Both need pos.void_after_send: the F&B manager or GM acts on their own permission; anyone
// else brings one of them to the tablet to enter their PIN. Online the PIN is checked first
// (`approvals.approveHere`, kind pos_void or pos_comp) and the command uses that approval; offline
// the tablet checks it against the verifiers it saved (`pos.approvers`) and the command names the
// approver, whom the server checks again here and records as an approval used at once. A refused
// one stays in the tablet's sync queue under Needs attention. Each command comes from the outbox
// with the tablet's key, under the check's row lock, so a resend changes nothing.
import { ORPCError } from '@orpc/server'
import {
  COMP_LABELS,
  type CompInput,
  compInputSchema,
  newId,
  offlineApprovalBinding,
  type PosApprovers,
  type PosCheck,
  reasonWords,
  VOID_SENT_LABELS,
  type VoidSentInput,
  voidSentInputSchema,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { approversFor, candidate } from '../approvals/eligibility.ts'
import { selfApproval } from '../approvals/errors.ts'
import {
  cantCorrect,
  evaluatePos,
  findPosLine,
  lineValue,
  POS_PERMISSION,
  type PosKind,
  posBinding,
  requireCorrectable,
} from '../approvals/kinds/pos-kinds.ts'
import { markApprovalUsed, type UsedApproval, useApproval } from '../approvals/use.ts'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { approvals } from '../db/schema/approvals.ts'
import { posCheckLines, posCheckSends, posTickets } from '../db/schema/pos.ts'
import { devices, memberPins } from '../db/schema/tenancy.ts'
import { offlineVerifier, proofMatches } from '../devices/offline-key.ts'
import { OFFLINE_REPLAY_MS } from '../reservations/check-in/check-in.ts'
import { type BookingHotel, loadBookingHotel, type Tx } from '../reservations/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { happenedAt, holdEditableCheck, takeNumber } from './checks.ts'
import { idReused, notThisDevice, requireOrder } from './context.ts'
import { checkView } from './floor.ts'

type Db = Pick<Database, 'transaction' | 'select'>
type Approver = { memberId: string; name: string; method: UsedApproval['method'] | null }

const needsManager = () =>
  new ORPCError('FORBIDDEN', {
    message: "Voids after send and comps need an F&B manager's or GM's PIN.",
    data: { code: 'POS_NEEDS_MANAGER' },
  })

const noLongerApproves = (name: string, hotel: string) =>
  new ORPCError('FORBIDDEN', {
    message: `${name} can't approve voids and comps at ${hotel} any more. Ask another manager.`,
    data: { code: 'APPROVER_NOT_ELIGIBLE' },
  })

// A body naming an offline approver that isn't a late replay from a POS tablet: online callers ask
// `approvals.approveHere`, where the server checks the PIN.
const notOffline = () =>
  new ORPCError('FORBIDDEN', {
    message:
      "A manager's PIN checked on the tablet counts only for changes made offline. Ask again.",
    data: { code: 'POS_NOT_OFFLINE' },
  })

const pinNotProven = (name: string) =>
  new ORPCError('FORBIDDEN', {
    message: `${name}'s PIN couldn't be confirmed for this change. Ask a manager to approve it again.`,
    data: { code: 'POS_PIN_NOT_PROVEN' },
  })

// An approver whose PIN the tablet checked offline: only from a PIN session on a registered device,
// never the requester, and still allowed now. Recorded as an approval used at once.
async function offlineApprover(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  ask: {
    kind: PosKind
    memberId: string
    proof: string
    binding: string
    occurredAt: string
    value: string
    bindingHash: string
    subject: unknown
  },
  line: { id: string },
  now: Date,
): Promise<Approver> {
  // Only a genuine outbox replay: a PIN session on a POS tablet of this hotel, sent at least two
  // minutes after it was made (the check-in rule, decision 0037). A body merely naming an approver
  // is refused.
  if (!access.deviceId) throw notOffline()
  const [device] = await tx
    .select({ id: devices.id })
    .from(devices)
    .where(
      and(
        eq(devices.id, access.deviceId),
        eq(devices.organizationId, access.organizationId),
        eq(devices.propertyId, hotel.id),
        eq(devices.kind, 'pos'),
      ),
    )
  const late = now.getTime() - new Date(ask.occurredAt).getTime()
  if (!device || late < OFFLINE_REPLAY_MS) throw notOffline()
  if (ask.memberId === access.memberId) throw selfApproval(ask.kind)
  const where = { organizationId: access.organizationId, propertyId: hotel.id }
  const found = await candidate(tx, where, POS_PERMISSION, ask.value, ask.memberId)
  if (!found?.hasPin || found.pinNeedsReset) {
    throw noLongerApproves(found?.name ?? 'That person', hotel.name)
  }
  // The tablet proves the PIN was typed: HMAC of this exact change with the approver's offline key.
  const [pin] = await tx
    .select({ offlineKey: memberPins.offlineKey })
    .from(memberPins)
    .where(
      and(
        eq(memberPins.memberId, found.memberId),
        eq(memberPins.organizationId, access.organizationId),
      ),
    )
  if (!pin?.offlineKey || !proofMatches(pin.offlineKey, ask.binding, ask.proof)) {
    throw pinNotProven(found.name)
  }
  const id = newId()
  await tx.insert(approvals).values({
    id,
    ...where,
    kind: ask.kind,
    permission: POS_PERMISSION,
    value: ask.value,
    valueKind: 'amount_ngn',
    status: 'approved',
    method: 'pin_offline',
    requesterMemberId: access.memberId,
    requesterName: access.userName,
    approverMemberId: found.memberId,
    approverName: found.name,
    approverLimit: found.limit,
    bindingHash: ask.bindingHash,
    subject: ask.subject,
    actionKey: line.id,
    businessDate: hotel.businessDate,
    requestedAt: now,
    answeredAt: now,
    expiresAt: now,
    usedAt: now,
    usedEntityType: 'pos_check_line',
    usedEntityId: line.id,
    requestDeviceId: access.deviceId,
    approverDeviceId: access.deviceId,
    idempotencyKey: newId(),
  })
  await recordAudit(tx, access, {
    action: 'approval.granted',
    entityType: 'approval',
    entityId: id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    approverMemberId: found.memberId,
    after: {
      approvalId: id,
      kind: ask.kind,
      permission: POS_PERMISSION,
      value: ask.value,
      method: 'pin_offline',
      approverName: found.name,
      subject: ask.subject,
    },
  })
  return { memberId: found.memberId, name: found.name, method: 'pin_offline' }
}

async function correct(
  db: Db,
  access: Access,
  kind: PosKind,
  ask: VoidSentInput | CompInput,
): Promise<PosCheck> {
  requireOrder(access)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdEditableCheck(tx, access, ask.propertyId, ask.checkId)
    const [line] = await tx
      .select()
      .from(posCheckLines)
      .where(and(eq(posCheckLines.id, ask.lineId), eq(posCheckLines.checkId, check.id)))
      .for('update')
    if (!line) throw cantCorrect("We couldn't find that item on this check.")
    // A resend of this very command finds it done; any other change to a voided or comped line is
    // refused (so an online approval is never left unused).
    const done = kind === 'pos_void' ? line.voidKey : line.compKey
    if (done === ask.idempotencyKey) return checkView(tx, scope, check.id)
    requireCorrectable(kind, line)
    const now = new Date()
    const value = lineValue(line)
    const bindingHash = posBinding(kind, { id: line.id, value }, ask.reason, ask.note)
    const found = await findPosLine(tx, access, ask)
    const label =
      kind === 'pos_void'
        ? VOID_SENT_LABELS[ask.reason as keyof typeof VOID_SENT_LABELS]
        : COMP_LABELS[ask.reason as keyof typeof COMP_LABELS]
    const reason = reasonWords(label, ask.note)
    const own = can(access, POS_PERMISSION)
    let approver: Approver | null = null
    if (own) {
      approver = null
    } else if (ask.approvalId) {
      const used = await useApproval(tx, access, {
        approvalId: ask.approvalId,
        kind,
        permission: POS_PERMISSION,
        propertyId: hotel.id,
        bindingHash,
        businessDate: hotel.businessDate,
        timeZone: hotel.timeZone,
        now,
      })
      await markApprovalUsed(tx, used.id, {
        entity: { type: 'pos_check_line', id: line.id },
        at: now,
      })
      approver = { memberId: used.approverMemberId, name: used.approverName, method: used.method }
    } else if (ask.offlineApproverId && ask.offlinePinProof) {
      const { subject } = await evaluatePos(tx, access, kind, ask, { deviceName: null })
      const binding = offlineApprovalBinding({
        checkId: check.id,
        lineId: line.id,
        kind,
        reason: ask.reason,
        value,
        idempotencyKey: ask.idempotencyKey,
      })
      approver = await offlineApprover(
        tx,
        access,
        hotel,
        {
          kind,
          memberId: ask.offlineApproverId,
          proof: ask.offlinePinProof,
          binding,
          occurredAt: ask.occurredAt,
          value,
          bindingHash,
          subject,
        },
        line,
        now,
      )
    } else {
      throw needsManager()
    }
    const at = happenedAt(ask.occurredAt, now)
    let voidTicket: { id: string; number: number } | null = null
    if (kind === 'pos_void') {
      // The VOID ticket's sendKey is the void's own key; it must not be a Send's of this check
      // (print.ticket finds tickets by it, and the key's unique scope is the check and station).
      const [sendTaken] = await tx
        .select({ id: posTickets.id })
        .from(posTickets)
        .where(and(eq(posTickets.checkId, check.id), eq(posTickets.sendKey, ask.idempotencyKey)))
      const [sendLogged] = await tx
        .select({ key: posCheckSends.sendKey })
        .from(posCheckSends)
        .where(
          and(eq(posCheckSends.checkId, check.id), eq(posCheckSends.sendKey, ask.idempotencyKey)),
        )
      if (sendTaken || sendLogged) throw idReused()
      const number = await takeNumber(tx, scope, 'ticket')
      const [ticket] = await tx
        .insert(posTickets)
        .values({
          ...scope,
          checkId: check.id,
          stationId: line.stationId,
          number,
          kind: 'void',
          sendKey: ask.idempotencyKey,
          sentAt: at,
          sentByMemberId: access.memberId,
          sentByName: access.userName,
          deviceId: access.deviceId,
        })
        .returning({ id: posTickets.id })
      if (!ticket) throw new Error('void ticket not saved')
      voidTicket = { id: ticket.id, number }
      await tx
        .update(posCheckLines)
        .set({
          status: 'voided',
          voidReason: ask.reason,
          voidNote: ask.note ?? null,
          voidedAt: at,
          voidedByMemberId: access.memberId,
          voidApproverMemberId: approver?.memberId ?? null,
          voidTicketId: ticket.id,
          voidKey: ask.idempotencyKey,
        })
        .where(eq(posCheckLines.id, line.id))
    } else {
      await tx
        .update(posCheckLines)
        .set({
          lineTotal: '0.00',
          compValue: value,
          compedAt: at,
          compReason: ask.reason,
          compNote: ask.note ?? null,
          compedByMemberId: access.memberId,
          compedByName: access.userName,
          compApproverMemberId: approver?.memberId ?? null,
          compKey: ask.idempotencyKey,
        })
        .where(eq(posCheckLines.id, line.id))
    }
    await recordAudit(tx, access, {
      action: kind === 'pos_void' ? 'pos_check.line_voided_after_send' : 'pos_check.line_comped',
      entityType: 'pos_check',
      entityId: check.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason,
      approverMemberId: approver?.memberId ?? null,
      before: {
        lineId: line.id,
        status: line.status,
        lineTotal: line.lineTotal,
      },
      after: {
        lineId: line.id,
        number: check.number,
        outlet: found.outlet,
        table: found.table,
        ...(found.room ? { room: found.room } : {}),
        name: line.name,
        quantity: line.quantity,
        amount: value,
        status: kind === 'pos_void' ? 'voided' : line.status,
        lineTotal: kind === 'pos_void' ? line.lineTotal : '0.00',
        rungBy: line.addedByName,
        sentAt: line.sentAt?.toISOString() ?? null,
        ...(voidTicket ? { voidTicketId: voidTicket.id, voidTicketNumber: voidTicket.number } : {}),
        approverName: approver?.name ?? null,
        approvalMethod: approver?.method ?? null,
        // ⚑ 6: on their own permission, with no second person.
        selfApproved: approver === null,
        exception: kind === 'pos_void' ? 'pos_void_after_send' : 'pos_comp',
        liveProperty: hotel.live,
      },
    })
    return checkView(tx, scope, check.id)
  })
}

export const voidSent = (db: Db, access: Access, input: VoidSentInput) =>
  correct(db, access, 'pos_void', voidSentInputSchema.parse(input))

export const comp = (db: Db, access: Access, input: CompInput) =>
  correct(db, access, 'pos_comp', compInputSchema.parse(input))

// Who may approve on this tablet, F&B manager first, with their PIN verifiers so the tablet can
// check a PIN offline (offline-sync skill). Only for a PIN session on a POS tablet of the hotel.
export async function posApprovers(
  db: Pick<Database, 'select'>,
  access: Access,
  input: { propertyId: string },
): Promise<PosApprovers> {
  requireOrder(access)
  const hotel = await loadBookingHotel(db, access, input.propertyId)
  if (!access.deviceId) throw notThisDevice()
  const [device] = await db
    .select({ id: devices.id })
    .from(devices)
    .where(
      and(
        eq(devices.id, access.deviceId),
        eq(devices.organizationId, access.organizationId),
        eq(devices.propertyId, hotel.id),
        eq(devices.kind, 'pos'),
      ),
    )
  if (!device) throw notThisDevice()
  const where = { organizationId: access.organizationId, propertyId: hotel.id }
  const found = await approversFor(db, where, POS_PERMISSION, '0', access.memberId, 'pos')
  if (found.approvers.length === 0) return { approvers: [] }
  const pins = await db
    .select({ memberId: memberPins.memberId, offlineKey: memberPins.offlineKey })
    .from(memberPins)
    .where(
      and(
        eq(memberPins.organizationId, access.organizationId),
        inArray(
          memberPins.memberId,
          found.approvers.map((c) => c.memberId),
        ),
      ),
    )
  // Only the salt and a hash of each offline key; a manager without one yet is left out.
  return {
    approvers: found.approvers.flatMap((c) => {
      const stored = pins.find((row) => row.memberId === c.memberId)?.offlineKey
      return stored
        ? [{ memberId: c.memberId, name: c.name, role: c.roleLabel, ...offlineVerifier(stored) }]
        : []
    }),
  }
}
