// Posting to a folio (spec: "Post charge", "Void and correction", "Move postings"): a desk charge
// with its stored tax lines, Undo for 8 seconds, a void (same business date) or correction (earlier)
// as a linked reversal, a payment voided while its shift is open, and moves between a stay's folios.
// Lock order (reservations/locks.ts): the hotel (2), the reservation (2b), a voided payment's shift
// FOR SHARE (2c), the stay's folios (2d), then any approval row (5).

import { ORPCError } from '@orpc/server'
import {
  CHARGE_UNDO_SECONDS,
  type ChargeInput,
  chargeInputSchema,
  DESK_CHARGES,
  dec,
  type FolioLetter,
  formatAccountNumber,
  type MoveInput,
  moveInputSchema,
  newId,
  type PostingView,
  quoteChargeSchema,
  type Routing,
  type TaxBreakdown,
  taxLines,
  toAmount,
  UNDO_GRACE_SECONDS,
  type VoidInput,
  voidInputSchema,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import {
  lockApprovals,
  markApprovalUsed,
  type UsedApproval,
  useApproval,
} from '../approvals/use.ts'
import { type AuditEvent, recordAuditMany } from '../audit/record.ts'
import { cantVoidCityLedger } from '../city-ledger/errors.ts'
import { companyPayerName, shareActiveAccount } from '../corporate/account-row.ts'
import { cashierShifts } from '../db/schema/cash.ts'
import {
  folioPostings,
  folios,
  paymentReferences,
  payments,
  roomNightCharges,
} from '../db/schema/folios.ts'
import { stays } from '../db/schema/reservations.ts'
import { loadHotel } from '../finance/context.ts'
import { rulesInForceFor } from '../finance/taxes.ts'
import { belowLateCheckOutRule } from '../front-desk/late-check-out.ts'
import { paymentMatched } from '../matching/errors.ts'
import { isMatched } from '../matching/state.ts'
import { noVoid } from '../paystack/errors.ts'
import { masterMoveRefused, noMasterFolio } from '../reservations/group/errors.ts'
import { type Access, can, scopeToProperties } from '../tenancy/access.ts'
import { voidBinding } from './bindings.ts'
import {
  ensureFolio,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  type MoneyStay,
  ownFolios,
  type Reader,
  requireMoney,
  type Tx,
} from './context.ts'
import {
  alreadyReversed,
  cantVoidRoomNight,
  descriptionRequired,
  folioLimit,
  folioNotFound,
  folioSettled,
  lateCheckOutBelowRule,
  moveOtherStay,
  naira,
  noFolioB,
  notYourPosting,
  POST_ONLY,
  postingNotFound,
  roomChargesReasonRequired,
  routingReasonRequired,
  shiftCountedRefund,
  stayNotOpen,
  undoExpired,
  voidNeedsApproval,
} from './errors.ts'
import { getPostingView } from './one.ts'
import { type PostingRow, writeCharge, writeMovedCopy, writeReversal } from './write.ts'

export const liveOf = (money: Pick<MoneyStay, 'hotel'>) => money.hotel.liveSince !== null

export function requireOpenStay(money: MoneyStay, letter?: FolioLetter) {
  const { stay } = money
  // A group's master folio stays open after its first room's guest has gone (decision 0038): only
  // its own status counts (requireOpenFolio).
  if (letter === 'M') return
  if (stay.status === 'checked_in' || stay.status === 'confirmed') return
  const guest = guestNameOf(money.loaded)
  throw stayNotOpen(
    stay.status === 'checked_out'
      ? `${guest} has checked out. The folio is settled.`
      : 'This booking has ended. Refund or forfeit its credit from Deposits held.',
  )
}

export function requireOpenFolio(folio: typeof folios.$inferSelect, timeZone: string) {
  if (folio.status !== 'open') throw folioSettled(folio.letter, folio.settledAt, timeZone)
}

// The folio a charge or payment names: A is made on first use; B must have been added.
export async function folioFor(tx: Tx, access: Access, money: MoneyStay, letter: FolioLetter) {
  const locked = await lockFolios(tx, money.stay.id)
  const found = locked.find((row) => row.letter === letter)
  if (found) return found
  if (letter === 'M') throw noMasterFolio()
  if (letter === 'B') throw noFolioB()
  return ensureFolio(tx, access, { stay: money.stay, number: money.loaded.reservation.number }, 'A')
}

const at = (folioId: string, money: MoneyStay) => ({
  entityType: 'folio',
  entityId: folioId,
  propertyId: money.hotel.id,
  businessDate: money.hotel.businessDate,
})

export async function quoteCharge(
  db: Reader,
  access: Access,
  raw: z.input<typeof quoteChargeSchema>,
) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const input = quoteChargeSchema.parse(raw)
  const hotel = await loadHotel(db, access, input.propertyId)
  return chargeBreakdown(db, access, hotel, input)
}

async function chargeBreakdown(
  db: Reader,
  access: Access,
  hotel: Parameters<typeof rulesInForceFor>[2],
  input: { chargeCode: keyof typeof DESK_CHARGES; qty: number; unitGross: string },
): Promise<TaxBreakdown> {
  const rules = await rulesInForceFor(db, access, hotel, hotel.businessDate)
  return taxLines({
    amount: toAmount(dec(input.unitGross).times(input.qty)),
    currency: 'NGN',
    pricing: 'inclusive',
    category: DESK_CHARGES[input.chargeCode].category,
    rules,
  })
}

export async function postCharge(
  db: MoneyDb,
  access: Access,
  raw: ChargeInput,
): Promise<PostingView> {
  requireMoney(access, 'folio.post', POST_ONLY)
  const input = chargeInputSchema.parse(raw)
  if (input.chargeCode === 'other' && !input.description) throw descriptionRequired()
  await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'charge', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, input.stayId)
      requireOpenStay(money, input.letter)
      const folio = await folioFor(tx, access, money, input.letter)
      requireOpenFolio(folio, money.hotel.timeZone)
      const breakdown = await chargeBreakdown(tx, access, money.hotel, input)
      const below =
        input.chargeCode === 'late_check_out'
          ? await belowLateCheckOutRule(tx, access, input.stayId, breakdown.gross)
          : null
      if (below && !input.reason) throw lateCheckOutBelowRule(breakdown.gross, below.rulePrice)
      const posting = await writeCharge(
        tx,
        access,
        { propertyId: money.hotel.id, businessDate: money.hotel.businessDate },
        {
          id: input.id,
          folioId: folio.id,
          code: input.chargeCode,
          breakdown,
          qty: input.qty,
          unitGross: input.unitGross,
          description: input.description || null,
          reference: input.reference || null,
          source: 'desk',
        },
      )
      await recordAuditMany(tx, access, [
        {
          action: 'posting.charged',
          ...at(folio.id, money),
          after: {
            postingId: posting.id,
            folio: folio.letter,
            reservationNumber: money.loaded.reservation.number,
            guestName: guestNameOf(money.loaded),
            chargeCode: input.chargeCode,
            qty: input.qty,
            unitGross: input.unitGross,
            gross: breakdown.gross,
            net: breakdown.net,
            rounding: breakdown.rounding,
            taxLines: breakdown.lines.map((line) => ({
              name: line.name,
              ratePercent: line.ratePercent,
              amount: line.amount,
            })),
            reference: input.reference ?? null,
            source: 'desk',
            // Below the hotel's late check-out rule: a discount on the owner's report.
            ...(below
              ? {
                  exception: 'discount',
                  percent: below.percentOff,
                  planName: `the late check-out price, ${naira(below.rulePrice)}`,
                  rulePrice: below.rulePrice,
                  liveProperty: liveOf(money),
                }
              : {}),
          },
          ...(below ? { reason: input.reason ?? null } : {}),
        },
      ])
      return { propertyId: money.hotel.id, result: { postingId: posting.id } }
    },
  )
  return getPostingView(db, access, input.id)
}

// The posting and its stay, in the member's organization and hotels, without a lock.
export async function findPosting(db: Reader, access: Access, postingId: string) {
  const [row] = await db
    .select({ posting: folioPostings, stayId: folios.stayId, letter: folios.letter })
    .from(folioPostings)
    .innerJoin(folios, eq(folios.id, folioPostings.folioId))
    .where(
      and(
        eq(folioPostings.id, postingId),
        eq(folioPostings.organizationId, access.organizationId),
        scopeToProperties(access, folioPostings.propertyId),
      ),
    )
  if (!row) throw postingNotFound()
  return row
}

async function reversalOf(db: Reader, postingId: string) {
  const [row] = await db
    .select({ byName: folioPostings.byName, at: folioPostings.createdAt })
    .from(folioPostings)
    .where(eq(folioPostings.reversesId, postingId))
  return row
}

// Voids a payment: the reversal row on the same (open) shift, so the drawer's expected falls back,
// and the reference freed for a corrected payment.
async function reversePayment(tx: Tx, access: Access, money: MoneyStay, paymentId: string) {
  const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId))
  if (!payment) throw postingNotFound()
  const id = newId()
  await tx.insert(payments).values({
    ...payment,
    id,
    direction: payment.direction === 'in' ? 'out' : 'in',
    reversesId: payment.id,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: money.hotel.businessDate,
    occurredAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await tx.delete(paymentReferences).where(eq(paymentReferences.paymentId, payment.id))
  return { id, payment }
}

type VoidOptions = { kind: 'void' | 'undo'; reason: string; approvalId?: string | undefined }

async function voidInTx(tx: Tx, access: Access, postingId: string, options: VoidOptions) {
  const found = await findPosting(tx, access, postingId)
  const money = await holdStay(tx, access, found.stayId)
  const original = found.posting
  const isPayment = original.kind === 'payment' && original.paymentId
  // Step 2c: the payment's shift FOR SHARE, so its count can't start mid-void.
  let shift:
    | { id: string; status: string; number: number; countedAt: Date | null; memberId: string }
    | undefined
  if (isPayment) {
    const [payment] = await tx
      .select({
        shiftId: payments.shiftId,
        byMemberId: payments.byMemberId,
        method: payments.method,
        invoiceId: payments.invoiceId,
      })
      .from(payments)
      .where(eq(payments.id, original.paymentId as string))
    // A settlement to the city ledger comes off only with a same-day reverse check-out (brick 12).
    if (payment?.method === 'city_ledger') throw await cityLedgerRefusal(tx, payment.invoiceId)
    // Paystack verified it (brick 11b): never voided, refunded instead.
    if (payment?.method === 'paystack') throw noVoid()
    // Brick 17: received on the old system, so no drawer to take it back from: undo the import or refund.
    if (payment?.method === 'brought_forward') {
      throw new ORPCError('CONFLICT', {
        message: "A deposit brought forward can't be voided. Refund the guest, or undo its import.",
        data: { code: 'BROUGHT_FORWARD_NO_VOID' },
      })
    }
    if (payment?.shiftId) {
      ;[shift] = await tx
        .select({
          id: cashierShifts.id,
          status: cashierShifts.status,
          number: cashierShifts.number,
          countedAt: cashierShifts.countedAt,
          memberId: cashierShifts.memberId,
        })
        .from(cashierShifts)
        .where(eq(cashierShifts.id, payment.shiftId))
        .for('share')
    }
  }
  const locked = await lockFolios(tx, money.stay.id)
  const folio = locked.find((row) => row.id === original.folioId)
  if (!folio) throw folioNotFound()
  requireOpenFolio(folio, money.hotel.timeZone)
  const done = await reversalOf(tx, original.id)
  if (done)
    throw alreadyReversed(
      isPayment ? 'payment' : 'charge',
      done.byName,
      done.at,
      money.hotel.timeZone,
    )
  if (original.kind !== 'charge' && !isPayment) throw postingNotFound()
  if (original.source === 'penalty' || original.source === 'forfeit') throw cantVoidRoomNight()
  // A matched payment stays until finance or a GM unmatches it (brick 11); the match holds the
  // same reservation lock, so the two never cross.
  if (isPayment && (await isMatched(tx, original.paymentId as string))) throw paymentMatched()
  const now = new Date()
  const sameDay = original.businessDate === money.hotel.businessDate
  const roomNight = original.source === 'room_night'
  let kind: 'undo' | 'void' | 'correction' = options.kind
  let approval: UsedApproval | null = null
  if (options.kind === 'undo') {
    if (original.byMemberId !== access.memberId || original.kind !== 'charge')
      throw notYourPosting()
    const age = (now.getTime() - original.createdAt.getTime()) / 1000
    if (age > CHARGE_UNDO_SECONDS + UNDO_GRACE_SECONDS || roomNight) throw undoExpired()
  } else {
    if (shift && shift.status !== 'open')
      throw shiftCountedRefund(shift.number, shift.countedAt, money.hotel.timeZone)
    kind = sameDay && !roomNight ? 'void' : 'correction'
    const permission = kind === 'void' ? 'folio.void_same_day' : 'folio.correct_after_audit'
    const own = original.byMemberId === access.memberId
    const allowed =
      kind === 'correction'
        ? can(access, 'folio.correct_after_audit')
        : can(access, 'folio.void_same_day') ||
          (own && (isPayment || can(access, 'folio.void_own_same_day')))
    if (!allowed) {
      if (roomNight && kind === 'correction' && !options.approvalId) throw cantVoidRoomNight()
      if (!options.approvalId) throw voidNeedsApproval(kind === 'correction')
      await lockApprovals(tx, access, [options.approvalId])
      approval = await useApproval(tx, access, {
        approvalId: options.approvalId,
        kind: 'posting_void',
        permission,
        propertyId: money.hotel.id,
        bindingHash: voidBinding({
          postingId: original.id,
          gross: original.gross,
          reason: options.reason,
        }),
        businessDate: money.hotel.businessDate,
        timeZone: money.hotel.timeZone,
        now,
      })
    }
  }
  const where = { propertyId: money.hotel.id, businessDate: money.hotel.businessDate }
  const reversedPayment = isPayment
    ? await reversePayment(tx, access, money, original.paymentId as string)
    : null
  const reversal = await writeReversal(tx, access, where, original, {
    kind,
    reason: options.reason,
    approvalId: approval?.id ?? null,
    paymentId: reversedPayment?.id ?? null,
  })
  if (roomNight && original.stayNightId) {
    await tx
      .update(roomNightCharges)
      .set({ reversalPostingId: reversal.id, updatedAt: now })
      .where(
        and(
          eq(roomNightCharges.postingId, original.id),
          sql`${roomNightCharges.reversalPostingId} is null`,
        ),
      )
  }
  if (approval) {
    await markApprovalUsed(tx, approval.id, {
      entity: { type: 'reservation_change', id: reversal.id },
      reference: money.loaded.reservation.number,
      at: now,
    })
  }
  const live = liveOf(money)
  const events: AuditEvent[] = [
    {
      action: reversedPayment ? 'payment.voided' : 'posting.reversed',
      ...at(folio.id, money),
      reason: options.reason,
      approverMemberId: approval?.approverMemberId ?? null,
      before: {
        postingId: original.id,
        gross: original.gross,
        businessDate: original.businessDate,
      },
      after: {
        postingId: original.id,
        reversalId: reversal.id,
        kind,
        folio: folio.letter,
        reservationNumber: money.loaded.reservation.number,
        guestName: guestNameOf(money.loaded),
        roomNumber: money.stay.roomId ? await roomNumberOf(tx, money.stay.roomId) : null,
        chargeCode: original.chargeCode,
        description: original.description,
        gross: original.gross,
        postedBy: original.byName,
        postedOn: original.businessDate,
        ...(reversedPayment
          ? {
              paymentId: reversedPayment.payment.id,
              method: reversedPayment.payment.method,
              shiftId: reversedPayment.payment.shiftId,
            }
          : {}),
        ...(approval
          ? {
              approvalId: approval.id,
              approverName: approval.approverName,
              approvalMethod: approval.method,
            }
          : {}),
        ...(kind === 'void'
          ? { exception: 'void' }
          : kind === 'correction'
            ? { exception: 'correction' }
            : {}),
        liveProperty: live,
      },
    },
  ]
  await recordAuditMany(tx, access, events)
  return { propertyId: money.hotel.id, result: { postingId: reversal.id, originalId: original.id } }
}

async function cityLedgerRefusal(db: Reader, invoiceId: string | null) {
  const [row] = await db
    .execute<{ name: string }>(
      sql`select a.name from city_ledger_invoices i join corporate_accounts a on a.id = i.account_id where i.id = ${invoiceId}::uuid`,
    )
    .then((r) => r.rows)
  return cantVoidCityLedger(row?.name ?? 'the company')
}

async function roomNumberOf(db: Reader, roomId: string) {
  const [row] = await db
    .execute<{ number: string }>(sql`select number from rooms where id = ${roomId}::uuid`)
    .then((r) => r.rows)
  return row?.number ?? null
}

export async function voidPosting(
  db: MoneyDb,
  access: Access,
  raw: VoidInput,
): Promise<PostingView> {
  requireMoney(access, 'folio.post', POST_ONLY)
  const input = voidInputSchema.parse(raw)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'void', hash: hashOf(input) },
    (tx) =>
      voidInTx(tx, access, input.postingId, {
        kind: 'void',
        reason: input.reason,
        approvalId: input.approvalId,
      }),
  )
  return getPostingView(db, access, result.originalId)
}

export async function undoPosting(
  db: MoneyDb,
  access: Access,
  input: { idempotencyKey: string; postingId: string },
): Promise<PostingView> {
  requireMoney(access, 'folio.post', POST_ONLY)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'undo', hash: hashOf(input) },
    (tx) => voidInTx(tx, access, input.postingId, { kind: 'undo', reason: 'Undone' }),
  )
  return getPostingView(db, access, result.originalId)
}

// payments.void: the payment's posting, voided as above.
export async function voidPayment(
  db: MoneyDb,
  access: Access,
  input: {
    idempotencyKey: string
    paymentId: string
    reason: string
    approvalId?: string | undefined
  },
): Promise<PostingView> {
  requireMoney(access, 'payment.take', POST_ONLY)
  const [row] = await db
    .select({ id: folioPostings.id })
    .from(folioPostings)
    .where(
      and(
        eq(folioPostings.paymentId, input.paymentId),
        eq(folioPostings.kind, 'payment'),
        // The live one: after a move, the copy on the other folio, not the reversed original.
        sql`not exists (select 1 from folio_postings r where r.reverses_id = ${folioPostings.id})`,
        eq(folioPostings.organizationId, access.organizationId),
      ),
    )
  if (!row) throw postingNotFound()
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'void', hash: hashOf(input) },
    (tx) =>
      voidInTx(tx, access, row.id, {
        kind: 'void',
        reason: input.reason,
        approvalId: input.approvalId,
      }),
  )
  return getPostingView(db, access, result.originalId)
}

export async function movePostings(db: MoneyDb, access: Access, raw: MoveInput) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const input = moveInputSchema.parse(raw)
  return inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'move', hash: hashOf(input) },
    async (tx) => {
      const first = await findPosting(tx, access, input.postingIds[0] as string)
      const money = await holdStay(tx, access, first.stayId)
      // Moves stay within a guest's own folios; the master folio isn't one (decision 0038).
      if (input.toLetter === 'M' || first.letter === 'M') throw masterMoveRefused()
      requireOpenStay(money)
      const locked = ownFolios(await lockFolios(tx, money.stay.id))
      const target = locked.find((row) => row.letter === input.toLetter)
      if (!target) throw noFolioB()
      requireOpenFolio(target, money.hotel.timeZone)
      const rows = await tx
        .select()
        .from(folioPostings)
        .where(
          and(
            inArray(folioPostings.id, input.postingIds),
            eq(folioPostings.organizationId, access.organizationId),
          ),
        )
      const stayFolios = new Map(locked.map((row) => [row.id, row]))
      if (rows.length !== new Set(input.postingIds).size) throw postingNotFound()
      const where = { propertyId: money.hotel.id, businessDate: money.hotel.businessDate }
      const moved: { from: PostingRow; to: PostingRow }[] = []
      for (const row of rows) {
        const source = stayFolios.get(row.folioId)
        if (!source) throw moveOtherStay()
        requireOpenFolio(source, money.hotel.timeZone)
        if (source.id === target.id) continue
        if (row.kind !== 'charge' && row.kind !== 'payment') throw moveOtherStay()
        const done = await reversalOf(tx, row.id)
        if (done) throw alreadyReversed('charge', done.byName, done.at, money.hotel.timeZone)
        await writeReversal(tx, access, where, row, { kind: 'move', reason: input.reason })
        moved.push({
          from: row,
          to: await writeMovedCopy(tx, access, where, row, target.id, input.reason),
        })
      }
      await recordAuditMany(tx, access, [
        {
          action: 'posting.moved',
          ...at(target.id, money),
          reason: input.reason,
          after: {
            toFolio: target.letter,
            reservationNumber: money.loaded.reservation.number,
            postings: moved.map((m) => ({
              from: m.from.id,
              to: m.to.id,
              gross: m.from.gross,
              chargeCode: m.from.chargeCode,
            })),
          },
        },
      ])
      return { propertyId: money.hotel.id, result: { moved: moved.length } }
    },
  )
}

// Folio B, with who pays it: a corporate account (a company folio, payer name = the account's name
// as a snapshot) or another payer by name. At most two folios a stay in Stage 1. A company folio
// also makes the account the stay's bill-to when it has none yet.
export async function addFolioB(
  db: MoneyDb,
  access: Access,
  input: {
    stayId: string
    payerName?: string | undefined
    corporateAccountId?: string | undefined
  },
) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const key = newId()
  await inMoneyTransaction(db, access, { key, kind: 'add_b', hash: key }, async (tx) => {
    const money = await holdStay(tx, access, input.stayId)
    requireOpenStay(money)
    const locked = await lockFolios(tx, money.stay.id)
    if (locked.some((row) => row.letter === 'B')) {
      throw folioLimit()
    }
    const number = money.loaded.reservation.number
    await ensureFolio(tx, access, { stay: money.stay, number }, 'A')
    // The account row FOR SHARE (after the folios, as 2e): archived meanwhile can't be linked.
    const account = input.corporateAccountId
      ? await shareActiveAccount(tx, access, input.corporateAccountId)
      : null
    const b = await ensureFolio(
      tx,
      access,
      { stay: money.stay, number },
      'B',
      account ? companyPayerName(account.name) : (input.payerName ?? '').trim(),
    )
    if (account) {
      await tx.update(folios).set({ corporateAccountId: account.id }).where(eq(folios.id, b.id))
      if (!money.stay.billToAccountId) {
        await tx
          .update(stays)
          .set({ billToAccountId: account.id, updatedAt: new Date() })
          .where(eq(stays.id, money.stay.id))
      }
    }
    await recordAuditMany(tx, access, [
      {
        action: 'folio.created',
        ...at(b.id, money),
        after: {
          stayId: money.stay.id,
          letter: 'B',
          payerName: b.payerName,
          reservationNumber: number,
          ...(account
            ? {
                corporateAccountId: account.id,
                accountNumber: formatAccountNumber(account.number),
                billToSet: !money.stay.billToAccountId,
              }
            : {}),
        },
      },
    ])
    return { propertyId: money.hotel.id, result: { folioId: b.id } }
  })
}

export async function setPayer(
  db: MoneyDb,
  access: Access,
  input: { folioId: string; payerName: string },
) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const key = newId()
  await inMoneyTransaction(db, access, { key, kind: 'set_payer', hash: key }, async (tx) => {
    const [found] = await tx
      .select({ stayId: folios.stayId })
      .from(folios)
      .where(
        and(
          eq(folios.id, input.folioId),
          eq(folios.organizationId, access.organizationId),
          scopeToProperties(access, folios.propertyId),
        ),
      )
    if (!found) throw folioNotFound()
    const money = await holdStay(tx, access, found.stayId)
    const locked = await lockFolios(tx, money.stay.id)
    const folio = locked.find((row) => row.id === input.folioId)
    if (folio?.letter !== 'B') throw folioNotFound()
    requireOpenFolio(folio, money.hotel.timeZone)
    await tx
      .update(folios)
      .set({ payerName: input.payerName.trim(), updatedAt: new Date() })
      .where(eq(folios.id, folio.id))
    await recordAuditMany(tx, access, [
      {
        action: 'folio.payer_changed',
        ...at(folio.id, money),
        before: { payerName: folio.payerName },
        after: { payerName: input.payerName.trim() },
      },
    ])
    return { propertyId: money.hotel.id, result: { folioId: folio.id } }
  })
}

// The desk's one switch per stay (Stage 3 brick 6): "Room charges allowed". Off needs a reason (e.g.
// "Pays cash only") and blocks restaurant and bar bills posted to the room, online and offline; on
// needs none. Recorded with who and why.
export async function setRoomCharges(
  db: MoneyDb,
  access: Access,
  input: { stayId: string; allowed: boolean; reason?: string | undefined },
) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const key = newId()
  await inMoneyTransaction(db, access, { key, kind: 'set_room_charges', hash: key }, async (tx) => {
    const money = await holdStay(tx, access, input.stayId)
    requireOpenStay(money)
    const reason = input.reason?.trim() || null
    if (!input.allowed && !reason) throw roomChargesReasonRequired()
    if (input.allowed === money.stay.roomChargesAllowed) {
      return { propertyId: money.hotel.id, result: { stayId: money.stay.id } }
    }
    await tx
      .update(stays)
      .set({
        roomChargesAllowed: input.allowed,
        roomChargesReason: input.allowed ? null : reason,
        updatedAt: new Date(),
      })
      .where(eq(stays.id, money.stay.id))
    await recordAuditMany(tx, access, [
      {
        action: 'folio.room_charges_set',
        entityType: 'reservation',
        entityId: money.loaded.reservation.id,
        propertyId: money.hotel.id,
        businessDate: money.hotel.businessDate,
        before: { roomChargesAllowed: money.stay.roomChargesAllowed },
        after: { stayId: money.stay.id, roomChargesAllowed: input.allowed },
        reason,
      },
    ])
    return { propertyId: money.hotel.id, result: { stayId: money.stay.id } }
  })
}

// What Folio B pays on a stay (spec: "Routing"). Changing it moves nothing already posted (Move
// does); it decides where the next room nights, meal lines, penalties and (with everything) desk
// charges go. In house it needs a reason. Anything but none needs a company to bill or a Folio B.
export async function setRouting(
  db: MoneyDb,
  access: Access,
  input: { stayId: string; routing: Routing; reason?: string | undefined },
) {
  requireMoney(access, 'folio.post', POST_ONLY)
  const key = newId()
  await inMoneyTransaction(db, access, { key, kind: 'set_routing', hash: key }, async (tx) => {
    const money = await holdStay(tx, access, input.stayId)
    requireOpenStay(money)
    const reason = input.reason?.trim() || null
    if (money.stay.status === 'checked_in' && !reason) throw routingReasonRequired()
    const locked = await lockFolios(tx, money.stay.id)
    const folioB = locked.find((row) => row.letter === 'B')
    if (input.routing !== 'none' && !money.stay.billToAccountId && !folioB) throw noFolioB()
    if (input.routing === money.stay.routing) {
      return { propertyId: money.hotel.id, result: { stayId: money.stay.id } }
    }
    await tx
      .update(stays)
      .set({ routing: input.routing, updatedAt: new Date() })
      .where(eq(stays.id, money.stay.id))
    await recordAuditMany(tx, access, [
      {
        action: 'folio.routing_set',
        entityType: 'reservation',
        entityId: money.loaded.reservation.id,
        propertyId: money.hotel.id,
        businessDate: money.hotel.businessDate,
        before: { routing: money.stay.routing },
        after: {
          stayId: money.stay.id,
          routing: input.routing,
          corporateAccountId: money.stay.billToAccountId ?? folioB?.corporateAccountId ?? null,
        },
        reason,
      },
    ])
    return { propertyId: money.hotel.id, result: { stayId: money.stay.id } }
  })
}
