// payments.confirmTransfer (spec: "Transfers not confirmed", owner's answer to question 1): a GM,
// finance or the owner checks a desk-recorded transfer reached the account, and says so. Never the
// person who took it. Others ask (kind `transfer_confirmation`): the approver confirms from the inbox
// (applied in their transaction, as decision 0028 does for waivers) or with their PIN at the desk
// (then the desk uses the approval here). Check-out waits for it; check-in doesn't.
import { maskReference, type PaymentView } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import {
  ownerSelfApproves,
  recordSelfApproval,
  selfApprovedMark,
} from '../approvals/owner-self-approval.ts'
import {
  lockApprovals,
  markApprovalUsed,
  type UsedApproval,
  useApproval,
} from '../approvals/use.ts'
import { recordAudit } from '../audit/record.ts'
import { folios, paymentConfirmations, payments } from '../db/schema/folios.ts'
import { properties } from '../db/schema/tenancy.ts'
import { transferBinding } from '../folios/bindings.ts'
import {
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  type MoneyDb,
  type Reader,
  requireMoney,
  type Tx,
} from '../folios/context.ts'
import { CONFIRM_ONLY, notATransfer, paymentNotFound, selfConfirm } from '../folios/errors.ts'
import { paymentViews } from '../folios/views.ts'
import { type Access, can, requireFeature, scopeToProperties } from '../tenancy/access.ts'

export type PaymentRow = typeof payments.$inferSelect

// A desk transfer still waiting for a confirmation, in the member's organization and hotels.
export async function findTransfer(db: Reader, access: Access, paymentId: string) {
  const [row] = await db
    .select({
      payment: payments,
      stayId: folios.stayId,
      folioId: folios.id,
      confirmed: sql<boolean>`exists (select 1 from ${paymentConfirmations} c where c.payment_id = ${payments}.id)`,
      voided: sql<boolean>`exists (select 1 from ${payments} v where v.reverses_id = ${payments}.id)`,
    })
    .from(payments)
    .innerJoin(folios, eq(folios.id, payments.folioId))
    .where(
      and(
        eq(payments.id, paymentId),
        eq(payments.organizationId, access.organizationId),
        scopeToProperties(access, payments.propertyId),
      ),
    )
  if (!row) throw paymentNotFound()
  const p = row.payment
  if (p.method !== 'bank_transfer' || p.direction !== 'in' || p.reversesId || row.voided) {
    throw notATransfer()
  }
  return row
}

// Writes the confirmation (unique per payment: a second answers with the first).
export async function applyConfirmation(
  tx: Tx,
  actor: Access,
  context: {
    payment: PaymentRow
    businessDate: string
    reservationNumber: string
    guestName: string
  },
  how: 'direct' | 'here' | 'inbox',
  approval: UsedApproval | null,
  requestedBy: { memberId: string; name: string } | null = null,
) {
  // Who confirms: the actor, or the approver who typed their PIN at the desk.
  const confirmer = approval
    ? { memberId: approval.approverMemberId, name: approval.approverName }
    : { memberId: actor.memberId, name: actor.userName }
  const own = context.payment.byMemberId === confirmer.memberId
  // Decision 0041: the owner confirms a transfer they took themselves, self-approved.
  const selfApproved = own && approval === null && ownerSelfApproves(actor)
  if (own && !selfApproved) throw selfConfirm()
  const inserted = await tx
    .insert(paymentConfirmations)
    .values({
      organizationId: actor.organizationId,
      propertyId: context.payment.propertyId,
      paymentId: context.payment.id,
      confirmedByMemberId: confirmer.memberId,
      confirmedByName: confirmer.name,
      approvalId: approval?.id ?? null,
      how,
      businessDate: context.businessDate,
    })
    .onConflictDoNothing({ target: paymentConfirmations.paymentId })
    .returning({ id: paymentConfirmations.id })
  if (inserted.length === 0) return
  await recordAudit(tx, actor, {
    action: 'payment.transfer_confirmed',
    entityType: 'folio',
    entityId: context.payment.folioId,
    propertyId: context.payment.propertyId,
    businessDate: context.businessDate,
    approverMemberId: approval?.approverMemberId ?? null,
    after: {
      paymentId: context.payment.id,
      reservationNumber: context.reservationNumber,
      guestName: context.guestName,
      amount: context.payment.amountNgn,
      reference: context.payment.reference ? maskReference(context.payment.reference) : null,
      takenBy: context.payment.byName,
      confirmedBy: confirmer.name,
      how,
      requestedBy,
      ...(approval ? { approvalId: approval.id, approverName: approval.approverName } : {}),
      ...(selfApproved ? selfApprovedMark : {}),
    },
  })
  if (!selfApproved) return
  const [hotel] = await tx
    .select({ name: properties.name, liveSince: properties.liveSince })
    .from(properties)
    .where(
      and(
        eq(properties.id, context.payment.propertyId),
        eq(properties.organizationId, actor.organizationId),
      ),
    )
  // The payment was found in this organization under the stay lock, so its hotel is too.
  if (!hotel) throw paymentNotFound()
  await recordSelfApproval(tx, actor, {
    kind: 'transfer_confirmation',
    kindLabel: 'Transfer confirmed',
    entityType: 'payment',
    entityId: context.payment.id,
    reference: context.reservationNumber,
    amount: context.payment.amountNgn,
    hotel: {
      id: context.payment.propertyId,
      name: hotel.name,
      businessDate: context.businessDate,
      live: hotel.liveSince !== null,
    },
  })
}

export async function confirmTransfer(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; paymentId: string; approvalId?: string | undefined },
): Promise<PaymentView> {
  requireFeature(access, 'front_desk')
  if (!input.approvalId) requireMoney(access, 'payment.confirm_transfer', CONFIRM_ONLY)
  const found = await findTransfer(db, access, input.paymentId)
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'confirm', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      // Again under the reservation lock: a void (which holds it too) may have just landed.
      const fresh = await findTransfer(tx, access, found.payment.id)
      if (fresh.confirmed)
        return { propertyId: money.hotel.id, result: { paymentId: found.payment.id } }
      const now = new Date()
      let approval: UsedApproval | null = null
      if (input.approvalId) {
        await lockApprovals(tx, access, [input.approvalId])
        approval = await useApproval(tx, access, {
          approvalId: input.approvalId,
          kind: 'transfer_confirmation',
          permission: 'payment.confirm_transfer',
          propertyId: money.hotel.id,
          bindingHash: transferBinding({
            paymentId: found.payment.id,
            amountNgn: found.payment.amountNgn,
          }),
          businessDate: money.hotel.businessDate,
          timeZone: money.hotel.timeZone,
          now,
        })
        await markApprovalUsed(tx, approval.id, {
          entity: { type: 'reservation_change', id: found.payment.id },
          reference: money.loaded.reservation.number,
          at: now,
        })
        // The approver confirms; the desk that asked is named.
        await applyConfirmation(
          tx,
          access,
          {
            payment: found.payment,
            businessDate: money.hotel.businessDate,
            reservationNumber: money.loaded.reservation.number,
            guestName: guestNameOf(money.loaded),
          },
          'here',
          approval,
          { memberId: access.memberId, name: access.userName },
        )
      } else {
        if (!can(access, 'payment.confirm_transfer')) throw paymentNotFound()
        await applyConfirmation(
          tx,
          access,
          {
            payment: found.payment,
            businessDate: money.hotel.businessDate,
            reservationNumber: money.loaded.reservation.number,
            guestName: guestNameOf(money.loaded),
          },
          'direct',
          null,
        )
      }
      return { propertyId: money.hotel.id, result: { paymentId: found.payment.id } }
    },
  )
  const view = (await paymentViews(db, [input.paymentId])).get(input.paymentId)
  if (!view) throw paymentNotFound()
  return view
}
