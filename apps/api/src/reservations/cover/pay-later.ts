// Pay later (spec "Permissions, limits and approvals", decision 0037): a stay not covered goes ahead
// only with a reason and either the person's own `stay.pay_later` or an approval (kind pay_later)
// from someone who has it. The approval is bound to the action (the stay and its version, or the
// walk-in's booking) and the reason, with the amount not covered when it was asked as a ceiling: a
// part payment since then uses it for less; more than approved asks again. Used once, here, inside
// the check-in, walk-in or change transaction, after the cover was worked out under its locks.
import { createHash } from 'node:crypto'
import { type CoverSnapshot, dec, type PayLaterInput, toAmount } from '@vento/shared'
import { markApprovalUsed, useApproval } from '../../approvals/use.ts'
import type { AuditEvent } from '../../audit/record.ts'
import type { Tx } from '../../folios/context.ts'
import { type Access, can } from '../../tenancy/access.ts'
import { notCovered, payLaterApprovalRequired, payLaterStale } from '../check-in/errors.ts'
import type { StayCover } from './cover.ts'

export const PAY_LATER = { kind: 'pay_later', permission: 'stay.pay_later' } as const

export type PayLaterWhen = 'check_in' | 'walk_in' | 'change'

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

// A check-in or a change: the stay at the version the desk saw. A walk-in: its booking's key and
// the stay as booked (no stay exists until it is saved).
export const payLaterBinding = (input: {
  when: PayLaterWhen
  propertyId: string
  target: string
  version: number | null
  reason: string
}) =>
  hash([
    'pay_later',
    input.when,
    input.propertyId,
    input.target,
    input.version,
    input.reason.trim(),
  ])

// A walk-in has no stay until it is saved: its booking's key and the stay as booked.
export const walkInTarget = (booking: {
  idempotencyKey: string
  stays: readonly {
    roomTypeId: string
    ratePlanId: string
    arrival: string
    departure: string
    roomId?: string | null | undefined
  }[]
}) => {
  const stay = booking.stays[0]
  return [
    booking.idempotencyKey,
    stay?.roomTypeId,
    stay?.ratePlanId,
    stay?.arrival,
    stay?.departure,
    stay?.roomId ?? null,
  ].join(':')
}

export type GivenPayLater = NonNullable<CoverSnapshot['payLater']> & {
  approverMemberId: string | null
}

// Covered: nothing to do (an approval sent along is left unused). Not covered: Pay later, or refused.
export async function requireCoverOrPayLater(
  tx: Tx,
  access: Access,
  cover: StayCover,
  context: {
    when: PayLaterWhen
    hotel: { id: string; businessDate: string; timeZone: string }
    target: string
    version: number | null
    now: Date
  },
  payLater: PayLaterInput | undefined,
): Promise<GivenPayLater | null> {
  const amount = cover.figures.notCovered
  if (cover.figures.covered) return null
  if (!payLater) throw notCovered(amount)
  const reason = payLater.reason.trim()
  if (payLater.approvalId) {
    const used = await useApproval(tx, access, {
      approvalId: payLater.approvalId,
      kind: PAY_LATER.kind,
      permission: PAY_LATER.permission,
      propertyId: context.hotel.id,
      bindingHash: payLaterBinding({
        when: context.when,
        propertyId: context.hotel.id,
        target: context.target,
        version: context.version,
        reason,
      }),
      businessDate: context.hotel.businessDate,
      timeZone: context.hotel.timeZone,
      now: context.now,
    })
    if (dec(amount).greaterThan(used.value)) throw payLaterStale(amount, toAmount(used.value))
    return {
      amount,
      reason,
      approvalId: used.id,
      approverName: used.approverName,
      approverMemberId: used.approverMemberId,
      own: false,
    }
  }
  if (!can(access, PAY_LATER.permission)) throw payLaterApprovalRequired(amount)
  return {
    amount,
    reason,
    approvalId: null,
    approverName: null,
    approverMemberId: null,
    own: true,
  }
}

export async function markPayLaterUsed(
  tx: Tx,
  given: GivenPayLater | null,
  used: { stayId: string; reference: string; at: Date },
) {
  if (!given?.approvalId) return
  await markApprovalUsed(tx, given.approvalId, {
    entity: { type: 'stay', id: used.stayId },
    reference: used.reference,
    at: used.at,
  })
}

export const snapshotPayLater = (given: GivenPayLater | null): CoverSnapshot['payLater'] =>
  given
    ? {
        amount: given.amount,
        reason: given.reason,
        approvalId: given.approvalId,
        approverName: given.approverName,
        own: given.own,
      }
    : null

// The owner's report line: "Pay later · Room 404 · Ngozi Okafor · ₦186,000.00 not covered at
// check-in · Chiamaka Eze · Reason: Pays at check-out · Approved by Tunde Bello".
export function payLaterEvent(
  given: GivenPayLater,
  cover: StayCover,
  at: { entityId: string; propertyId: string; businessDate: string; live: boolean },
  about: {
    when: PayLaterWhen
    stayId: string
    reservationNumber: string
    guestName: string
    room: { id: string; number: string } | null
    deviceName: string | null
  },
  access: Access,
): AuditEvent {
  return {
    action: 'stay.pay_later_used',
    entityType: 'reservation',
    entityId: at.entityId,
    propertyId: at.propertyId,
    businessDate: at.businessDate,
    reason: given.reason,
    approverMemberId: given.approverMemberId,
    after: {
      stayId: about.stayId,
      reservationNumber: about.reservationNumber,
      guestName: about.guestName,
      room: about.room,
      when: about.when,
      amount: given.amount,
      cover: {
        total: cover.figures.total,
        received: cover.figures.received,
        unconfirmedTransfers: cover.unconfirmedTransfers,
        paystackWaiting: cover.figures.paystackWaiting,
        company: cover.company,
        notCovered: cover.figures.notCovered,
      },
      requesterName: access.userName,
      approvalId: given.approvalId,
      approverName: given.approverName,
      own: given.own,
      device: about.deviceName,
      exception: 'pay_later',
      liveProperty: at.live,
    },
  }
}

// The audited fallbacks (spec "stay.not_covered"): the room is already being used.
export function notCoveredEvent(
  cause: 'offline_sync' | 'paystack_lapsed' | 'night_audit_extend',
  amount: string,
  at: { entityId: string; propertyId: string; businessDate: string; live: boolean },
  about: Record<string, unknown>,
): AuditEvent {
  return {
    action: 'stay.not_covered',
    entityType: 'reservation',
    entityId: at.entityId,
    propertyId: at.propertyId,
    businessDate: at.businessDate,
    after: {
      ...about,
      cause,
      amount,
      exception: 'not_covered',
      liveProperty: at.live,
    },
  }
}
