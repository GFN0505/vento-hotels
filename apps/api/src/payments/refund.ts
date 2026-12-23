// payments.refund (spec: "Refund"): paying back a folio's credit, up to the credit, in cash from the
// refunder's own open shift (the drawer pays it, so the shift's expected cash falls) or by bank
// transfer to the guest (no shift: the hotel's bank pays it). Limits per role on `refund` (front desk
// and cashiers ₦20,000, GM ₦100,000, finance and the owner any); above it, an approval of kind
// `refund` bound to exactly this refund. Every refund is an exception at a live hotel.
import {
  dec,
  maskReference,
  type PaymentView,
  type RefundInput,
  refundInputSchema,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import {
  lockApprovals,
  markApprovalUsed,
  type UsedApproval,
  useApproval,
} from '../approvals/use.ts'
import { recordAudit } from '../audit/record.ts'
import { cantVoidCityLedger } from '../city-ledger/errors.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { lockKey } from '../finance/context.ts'
import { refundBinding } from '../folios/bindings.ts'
import {
  balanceOf,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  type Reader,
  requireMoney,
} from '../folios/context.ts'
import {
  folioNotFound,
  paymentNotFound,
  REFUND_ONLY,
  referenceInvalid,
  refundOverCredit,
  refundOverLimit,
  refundOverPayment,
} from '../folios/errors.ts'
import { liveOf, requireOpenFolio } from '../folios/post.ts'
import { paymentViews } from '../folios/views.ts'
import { writePaymentPosting } from '../folios/write.ts'
import { type Access, scopeToProperties } from '../tenancy/access.ts'
import { holdMyShift } from './take.ts'

// The person's refund limit in naira: null = any; '0.00' without the permission.
export function refundLimit(access: Access): string | null {
  const rule = access.rules.refund
  if (!rule.allowed) return '0.00'
  return rule.limit === null ? null : toAmount(rule.limit)
}

export const refundNeedsApproval = (access: Access, amount: string) => {
  const limit = refundLimit(access)
  return limit !== null && dec(amount).greaterThan(limit)
}

// The limit is per business date, not per refund: what this member refunded at this hotel today
// plus this one, so splitting a refund into small ones can't get round it (review, 28 Nov 2026).
export async function refundedToday(
  db: Reader,
  access: Pick<Access, 'organizationId' | 'memberId'>,
  hotel: { id: string; businessDate: string },
) {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${payments.amountNgn}), 0)::numeric(14,2)::text` })
    .from(payments)
    .where(
      and(
        eq(payments.organizationId, access.organizationId),
        eq(payments.propertyId, hotel.id),
        eq(payments.byMemberId, access.memberId),
        eq(payments.businessDate, hotel.businessDate),
        eq(payments.direction, 'out'),
        sql`${payments.reversesId} is null`,
      ),
    )
  return toAmount(row?.total ?? '0')
}

async function cityLedgerRefusal(db: Reader, invoiceId: string | null) {
  const [row] = await db
    .execute<{ name: string }>(
      sql`select a.name from city_ledger_invoices i join corporate_accounts a on a.id = i.account_id where i.id = ${invoiceId}::uuid`,
    )
    .then((r) => r.rows)
  return cantVoidCityLedger(row?.name ?? 'the company')
}

export async function findFolio(db: Reader, access: Access, folioId: string) {
  const [row] = await db
    .select()
    .from(folios)
    .where(
      and(
        eq(folios.id, folioId),
        eq(folios.organizationId, access.organizationId),
        scopeToProperties(access, folios.propertyId),
      ),
    )
  if (!row) throw folioNotFound()
  return row
}

export async function refund(db: MoneyDb, access: Access, raw: RefundInput): Promise<PaymentView> {
  requireMoney(access, 'payment.take', REFUND_ONLY)
  const input = refundInputSchema.parse(raw)
  if (
    input.method === 'bank_transfer' &&
    (!input.guestAccountLast4 || !input.guestAccountName?.trim())
  ) {
    throw referenceInvalid("Enter the guest's account: the last 4 digits and the account name.")
  }
  const found = await findFolio(db, access, input.folioId)
  // A settlement to the city ledger is never refunded on the folio (brick 12).
  if (input.originalPaymentId) {
    const [original] = await db
      .select({ method: payments.method, invoiceId: payments.invoiceId })
      .from(payments)
      .where(
        and(
          eq(payments.id, input.originalPaymentId),
          eq(payments.organizationId, access.organizationId),
        ),
      )
    if (original?.method === 'city_ledger') throw await cityLedgerRefusal(db, original.invoiceId)
  }
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'refund', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      const { hotel } = money
      // Step 2c for cash: the refunder's own open shift, FOR SHARE.
      const shift = input.method === 'cash' ? await holdMyShift(tx, access, hotel) : null
      const locked = await lockFolios(tx, money.stay.id)
      const folio = locked.find((row) => row.id === found.id)
      if (!folio) throw folioNotFound()
      // A checked-out stay's credit (a Paystack payment recorded after check-out, brick 11b) is
      // refunded from Deposits held although its folio is settled.
      // A group's master folio is open or settled on its own, whatever its first room did (brick 14).
      if (folio.letter === 'M' || money.stay.status !== 'checked_out') {
        requireOpenFolio(folio, hotel.timeZone)
      }
      const balance = await balanceOf(tx, folio.id)
      const credit = dec(balance).negated()
      if (credit.lessThanOrEqualTo(0) || dec(input.amount).greaterThan(credit)) {
        throw refundOverCredit(toAmount(credit.greaterThan(0) ? credit : dec('0')))
      }
      if (input.originalPaymentId) {
        const [original] = await tx
          .select({ id: payments.id, amountNgn: payments.amountNgn })
          .from(payments)
          .where(
            and(
              eq(payments.id, input.originalPaymentId),
              inArray(
                payments.folioId,
                locked.map((row) => row.id),
              ),
              eq(payments.direction, 'in'),
              sql`${payments.reversesId} is null`,
              // A voided payment brought nothing in to give back.
              sql`not exists (select 1 from payments v where v.reverses_id = ${payments.id})`,
            ),
          )
        if (!original) throw paymentNotFound()
        // Never more back than that payment brought in, with what was refunded on it before. Runs
        // under lockFolios' FOR UPDATE on the stay's folios (and holdStay's reservation lock), so two
        // refunds at once can't both pass. Refunds themselves are never voided (a refund posting has
        // no Void, and voidInTx refuses anything but a charge or a payment), so every refund row
        // here counts; the reversesId filter only leaves out a voided payment's reversal row.
        const [before] = await tx
          .select({
            total: sql<string>`coalesce(sum(${payments.amountNgn}), 0)::numeric(14,2)::text`,
          })
          .from(payments)
          .where(
            and(
              eq(payments.originalPaymentId, original.id),
              eq(payments.direction, 'out'),
              sql`${payments.reversesId} is null`,
            ),
          )
        const left = dec(original.amountNgn).minus(before?.total ?? '0')
        if (dec(input.amount).greaterThan(left)) {
          throw refundOverPayment(
            toAmount(original.amountNgn),
            toAmount(left.greaterThan(0) ? left : dec('0')),
          )
        }
      }
      const now = new Date()
      let approval: UsedApproval | null = null
      // Two refunds by one person at once can't both slip under the limit.
      await lockKey(tx, `refunds:${access.organizationId}:${access.memberId}:${hotel.id}`)
      const today = await refundedToday(tx, access, hotel)
      const total = toAmount(dec(today).plus(input.amount))
      if (refundNeedsApproval(access, total)) {
        if (!input.approvalId) {
          throw refundOverLimit(input.amount, refundLimit(access), true, today)
        }
        await lockApprovals(tx, access, [input.approvalId])
        approval = await useApproval(tx, access, {
          approvalId: input.approvalId,
          kind: 'refund',
          permission: 'refund',
          propertyId: hotel.id,
          bindingHash: refundBinding({
            folioId: folio.id,
            originalPaymentId: input.originalPaymentId,
            amount: input.amount,
            method: input.method,
            reason: input.reason,
            today,
          }),
          businessDate: hotel.businessDate,
          timeZone: hotel.timeZone,
          now,
        })
      }
      const reference = input.reference?.replace(/\s/g, '').toUpperCase() || null
      await tx.insert(payments).values({
        id: input.id,
        organizationId: access.organizationId,
        propertyId: hotel.id,
        folioId: folio.id,
        shiftId: shift?.id ?? null,
        direction: 'out',
        method: input.method,
        currency: 'NGN',
        amount: input.amount,
        amountNgn: input.amount,
        reference,
        guestBank: input.guestBank?.trim() || null,
        guestAccountLast4: input.guestAccountLast4 ?? null,
        guestAccountName: input.guestAccountName?.trim() || null,
        originalPaymentId: input.originalPaymentId,
        byMemberId: access.memberId,
        byName: access.userName,
        deviceId: access.deviceId,
        businessDate: hotel.businessDate,
        occurredAt: now,
      })
      await writePaymentPosting(
        tx,
        access,
        { propertyId: hotel.id, businessDate: hotel.businessDate },
        {
          folioId: folio.id,
          paymentId: input.id,
          kind: 'refund',
          gross: input.amount,
          description:
            input.method === 'cash'
              ? 'Refund · Cash from the drawer'
              : 'Refund · Bank transfer to guest',
          reference,
          reason: input.reason,
          approvalId: approval?.id ?? null,
        },
      )
      if (approval) {
        await markApprovalUsed(tx, approval.id, {
          entity: { type: 'reservation_change', id: input.id },
          reference: money.loaded.reservation.number,
          at: now,
        })
      }
      await recordAudit(tx, access, {
        action: 'payment.refunded',
        entityType: 'folio',
        entityId: folio.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        reason: input.reason,
        approverMemberId: approval?.approverMemberId ?? null,
        after: {
          paymentId: input.id,
          folio: folio.letter,
          reservationNumber: money.loaded.reservation.number,
          guestName: guestNameOf(money.loaded),
          originalPaymentId: input.originalPaymentId,
          amount: input.amount,
          method: input.method,
          account: input.guestAccountLast4
            ? `${input.guestBank ?? ''} ••••${input.guestAccountLast4}`.trim()
            : null,
          reference: reference ? maskReference(reference) : null,
          shiftId: shift?.id ?? null,
          earlyCheckOut: input.reason === 'Early check-out',
          ...(approval
            ? {
                approvalId: approval.id,
                approverName: approval.approverName,
                approvalMethod: approval.method,
              }
            : {}),
          exception: 'refund',
          liveProperty: liveOf(money),
        },
      })
      return { propertyId: hotel.id, result: { paymentId: input.id } }
    },
  )
  const views = await paymentViews(db, [input.id])
  const view = views.get(input.id)
  if (!view) throw paymentNotFound()
  return view
}
