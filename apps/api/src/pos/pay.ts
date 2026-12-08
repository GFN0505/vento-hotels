// Take payment on a check (spec: docs/specs/stage-3-bills-and-payments.md): cash, a POS terminal
// (with the slip's RRN) or a bank transfer (with its session reference) in naira, on the taker's own
// open shift at the hotel, as the desk does (payments.take) but against the billed check. A transfer
// is Not confirmed until the matching queue or a manager confirms it, and works offline. The payment
// id is the tablet's, so a resend finds it done. Paystack stays off at the outlet.
import {
  dec,
  maskReference,
  type PayInput,
  type PosCheck,
  payInputSchema,
  rrnSchema,
  terminalLabel,
  toAmount,
  totalWords,
  transferReferenceSchema,
} from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAuditMany } from '../audit/record.ts'
import { posTerminals } from '../db/schema/finance.ts'
import { paymentReferences, payments } from '../db/schema/folios.ts'
import { posChecks } from '../db/schema/pos.ts'
import { lockKey } from '../finance/context.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import type { MoneyDb } from '../folios/context.ts'
import {
  methodOff,
  pickTerminal,
  referenceInvalid,
  referenceUsed,
  terminalArchived,
} from '../folios/errors.ts'
import { matchAfterPayments } from '../matching/run.ts'
import { holdMyShift } from '../payments/take.ts'
import type { Access } from '../tenancy/access.ts'
import { happenedAt, holdCheck } from './checks.ts'
import { checkClosed, idReused, notBilled, overpaid, requirePay } from './context.ts'
import { checkView } from './floor.ts'
import { noteIfPastClosing } from './past-closing.ts'

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

export async function pay(db: MoneyDb, access: Access, input: PayInput): Promise<PosCheck> {
  requirePay(access)
  const ask = payInputSchema.parse(input)
  const paymentIds = ask.lines.map((line) => line.id)
  const view = await db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    const seen = await tx
      .select({ id: payments.id, posCheckId: payments.posCheckId })
      .from(payments)
      .where(
        and(inArray(payments.id, paymentIds), eq(payments.organizationId, access.organizationId)),
      )
    if (seen.length > 0) {
      // A resend of what was saved returns the check; an id used for anything else is a bug.
      if (seen.length === paymentIds.length && seen.every((row) => row.posCheckId === check.id)) {
        return checkView(tx, scope, check.id)
      }
      throw idReused()
    }
    if (check.status === 'paid' || check.status === 'merged' || check.status === 'posted_to_room')
      throw checkClosed()
    if (check.status !== 'billed') throw notBilled()
    const shift = await holdMyShift(tx, access, hotel)
    const settings = await methodSettings(tx, hotel.id)
    const current = await checkView(tx, scope, check.id)
    let owed = dec(current.total).minus(
      current.payments.reduce((sum, payment) => sum.plus(payment.amount), dec('0')),
    )
    const at = happenedAt(ask.occurredAt)
    const events = []
    for (const line of ask.lines) {
      const setting = settings[line.method]
      if (!setting.enabled) {
        throw methodOff(
          line.method === 'cash'
            ? 'Cash'
            : line.method === 'pos_terminal'
              ? 'POS terminal'
              : 'Bank transfer',
        )
      }
      if (dec(line.amount).lessThanOrEqualTo(0)) throw referenceInvalid('Enter an amount.')
      if (dec(line.amount).greaterThan(owed)) throw overpaid(totalWords(toAmount(owed)))
      let reference: string | null = null
      let posTerminalId: string | null = null
      let bankAccountId: string | null = null
      let terminal: string | null = null
      if (line.method === 'pos_terminal') {
        if (!line.posTerminalId) throw pickTerminal()
        const [found] = await tx
          .select()
          .from(posTerminals)
          .where(
            and(
              eq(posTerminals.id, line.posTerminalId),
              eq(posTerminals.organizationId, access.organizationId),
              eq(posTerminals.propertyId, hotel.id),
            ),
          )
        if (!found) throw pickTerminal()
        terminal = terminalLabel(found)
        if (found.archivedAt) throw terminalArchived(terminal)
        const rrn = rrnSchema.safeParse(line.reference ?? '')
        if (!rrn.success) throw referenceInvalid('Enter the 12-digit RRN from the slip.')
        reference = rrn.data
        posTerminalId = found.id
        bankAccountId = found.bankAccountId
      } else if (line.method === 'bank_transfer') {
        const parsed = transferReferenceSchema.safeParse(line.reference ?? '')
        if (!parsed.success) throw referenceInvalid("Enter the transfer's session reference.")
        reference = parsed.data
        bankAccountId = setting.guestTransferAccountId
      }
      if (reference) {
        // Free in the group: serialised on its own key, as the desk does.
        const terminalKey = posTerminalId ?? ZERO_UUID
        await lockKey(tx, `ref:${access.organizationId}:${line.method}:${terminalKey}:${reference}`)
        const [used] = await tx
          .select({ id: paymentReferences.id })
          .from(paymentReferences)
          .where(
            and(
              eq(paymentReferences.organizationId, access.organizationId),
              eq(paymentReferences.method, line.method),
              eq(paymentReferences.terminalKey, terminalKey),
              eq(paymentReferences.reference, reference),
            ),
          )
        if (used) throw referenceUsed(maskReference(reference), null)
        await tx.insert(paymentReferences).values({
          organizationId: access.organizationId,
          method: line.method,
          terminalKey,
          reference,
          paymentId: line.id,
        })
      }
      await tx.insert(payments).values({
        id: line.id,
        organizationId: access.organizationId,
        propertyId: hotel.id,
        folioId: null,
        posCheckId: check.id,
        shiftId: shift.id,
        direction: 'in',
        method: line.method,
        currency: 'NGN',
        amount: line.amount,
        amountNgn: line.amount,
        changeNgn: '0.00',
        posTerminalId,
        bankAccountId,
        reference,
        senderName: line.senderName?.trim() || null,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
        businessDate: hotel.businessDate,
        occurredAt: at,
      })
      owed = owed.minus(line.amount)
      events.push({
        action: 'pos_check.payment_taken',
        entityType: 'pos_check',
        entityId: check.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          paymentId: line.id,
          number: check.number,
          method: line.method,
          amount: line.amount,
          terminal,
          reference: reference ? maskReference(reference) : null,
          shiftNumber: shift.number,
          left: toAmount(owed),
          occurredAt: at.toISOString(),
        },
      })
    }
    if (owed.isZero()) {
      await tx
        .update(posChecks)
        .set({ status: 'paid', paidAt: at })
        .where(eq(posChecks.id, check.id))
      await noteIfPastClosing(tx, access, hotel, check, at, 'paid')
    }
    await recordAuditMany(tx, access, events)
    return checkView(tx, scope, check.id)
  })
  // After commit: a transfer or card payment whose bank line is already imported is matched.
  await matchAfterPayments(db, access, paymentIds)
  return view
}
