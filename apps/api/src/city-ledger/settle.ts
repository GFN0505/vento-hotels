// Settle a company folio to the city ledger (spec: "Settle to city ledger"): inside check-out's
// transaction after the room nights are posted, or from the folio of a cancelled or no-show stay.
// The whole remaining balance goes to the account: a `city_ledger` payment (no shift, reference =
// the invoice number) with its payment posting, and the invoice, numbered and frozen. Locks, after
// the hotel (2), the reservation (2b) and the folios (2d): the account row FOR UPDATE (2e: every
// settlement and receipt of an account queue here, so the credit check is serialized per account),
// then the company's invoice counter FOR UPDATE (2f), then any approval (5). Exposure is read again
// under the account lock; the server's check is the one that counts.
import {
  type CreditCheck,
  dec,
  folioLabel,
  formatAccountNumber,
  type IssuedInvoice,
  newId,
  roomNightsLetter,
  type SettleFolioInput,
  type SettleOption,
  settleFolioSchema,
  toAmount,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import {
  lockApprovals,
  markApprovalUsed,
  type UsedApproval,
  useApproval,
} from '../approvals/use.ts'
import { recordAuditMany } from '../audit/record.ts'
import { creditCheck as checkOf, exposureOf } from '../corporate/exposure.ts'
import { approvals } from '../db/schema/approvals.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { folios, payments } from '../db/schema/folios.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import {
  balanceOf,
  type FolioRow,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  lockFolios,
  type MoneyDb,
  type MoneyStay,
  type Reader,
  requireMoney,
  type Tx,
} from '../folios/context.ts'
import { folioNotFound, stayNotOpen } from '../folios/errors.ts'
import { liveOf, requireOpenFolio } from '../folios/post.ts'
import { writePaymentPosting } from '../folios/write.ts'
import { findFolio } from '../payments/refund.ts'
import type { BookingHotel } from '../reservations/context.ts'
import { masterSettleBlocked } from '../reservations/group/read.ts'
import { type Access, can } from '../tenancy/access.ts'
import { creditLimitBinding } from './bindings.ts'
import { afterIssue } from './einvoice.ts'
import {
  accountArchived,
  accountNotFound,
  balanceChangedSinceApproval,
  cityLedgerOff,
  creditLimitExceeded,
  creditReasonRequired,
  noCredit,
  notACompanyFolio,
  nothingToSettle,
  SETTLE_ONLY,
} from './errors.ts'
import {
  type AccountRow,
  buildInvoiceData,
  type CounterRow,
  issueInvoice,
  lockCounter,
  takeNumber,
} from './invoices.ts'

export type SettleChoice = {
  // The folio the settler named: the company folio, or the stay's id while that folio is still to be
  // made at check-out (prepare names it so). Approvals are bound to it.
  folioId: string
  lpoNumber?: string | undefined
  reason?: string | undefined
  approvalId?: string | undefined
}

export type HeldSettlement = { account: AccountRow; counter: CounterRow }

// --- Reading an account ------------------------------------------------------------------------------

export async function accountFor(
  db: Reader,
  organizationId: string,
  accountId: string,
): Promise<AccountRow> {
  const [row] = await db
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, accountId),
        eq(corporateAccounts.organizationId, organizationId),
      ),
    )
  if (!row) throw accountNotFound()
  return row
}

// Why a company folio can't be settled to the city ledger, in the spec's words; null when it can.
async function blockedWhy(
  db: Reader,
  access: Access,
  account: AccountRow,
  hotel: Pick<BookingHotel, 'id' | 'name'>,
): Promise<string | null> {
  if (account.archivedAt) return `${account.name} was archived.`
  if (dec(account.creditLimit).lessThanOrEqualTo(0))
    return `${account.name} has no credit. Take payment.`
  const settings = await methodSettings(db, hotel.id)
  if (!settings.city_ledger.enabled) return `City ledger is off at ${hotel.name}.`
  if (!can(access, 'city_ledger.settle')) return SETTLE_ONLY
  return null
}

// What the Settle step shows for a company folio: offered with the credit check, or why not. The
// exposure leaves out this stay (its bill is `bill`).
export async function settleOption(
  db: Reader,
  access: Access,
  args: {
    hotel: Pick<BookingHotel, 'id' | 'name'>
    accountId: string
    stayId: string
    folioId: string | null
    bill: string
  },
): Promise<SettleOption> {
  const account = await accountFor(db, access.organizationId, args.accountId)
  const blocked = await blockedWhy(db, access, account, args.hotel)
  if (blocked) return { available: false, blocked, check: null }
  if (dec(args.bill).lessThanOrEqualTo(0)) return { available: false, blocked: null, check: null }
  const parts = await exposureOf(db, access.organizationId, account.id, {
    stayId: args.stayId,
    ...(args.folioId ? { folioId: args.folioId } : {}),
  })
  return {
    available: true,
    blocked: null,
    check: checkOf(account, parts, args.bill, can(access, 'credit_limit.exceed')),
  }
}

// --- Company Folio B ---------------------------------------------------------------------------------

// The payer name is a snapshot of the account's name (folios keep 60 characters).
const payerOf = (name: string) => (name.length > 60 ? `${name.slice(0, 59)}…` : name)

// Folio B for a stay billed to an account, made on first use (the room nights posted at check-out)
// and linked to the account. `id` is the one prepare named, when the settler chose to settle it.
export async function ensureCompanyFolio(
  tx: Tx,
  access: Pick<Access, 'organizationId'>,
  money: MoneyStay,
  id: string = newId(),
): Promise<FolioRow | null> {
  const { stay } = money
  if (!stay.billToAccountId || roomNightsLetter(stay.routing) !== 'B') return null
  // A group with a master folio bills the account there, not on each room's Folio B (brick 14).
  if (money.loaded.reservation.masterFolio) return null
  const account = await accountFor(tx, access.organizationId, stay.billToAccountId)
  await tx
    .insert(folios)
    .values({
      id,
      organizationId: access.organizationId,
      propertyId: stay.propertyId,
      reservationId: stay.reservationId,
      stayId: stay.id,
      letter: 'B',
      number: `${money.loaded.reservation.number}-B`,
      payerName: payerOf(account.name),
      corporateAccountId: account.id,
    })
    .onConflictDoNothing({ target: [folios.stayId, folios.letter] })
  const [row] = await tx
    .select()
    .from(folios)
    .where(and(eq(folios.stayId, stay.id), eq(folios.letter, 'B')))
    .for('update')
  return row ?? null
}

// --- The settlement ----------------------------------------------------------------------------------

// Locks 2e and 2f. Check-out takes them right after the folios (before the room and any inventory),
// so its lock order holds; settleInTx takes them again (already held) when called alone.
export async function holdSettlement(
  tx: Tx,
  access: Access,
  folio: FolioRow,
  hotel: Pick<BookingHotel, 'entityId'>,
): Promise<HeldSettlement> {
  // B, or a group's master folio linked to the account (brick 14, decision 0038).
  if (folio.letter === 'A' || !folio.corporateAccountId) throw notACompanyFolio()
  const [account] = await tx
    .select()
    .from(corporateAccounts)
    .where(
      and(
        eq(corporateAccounts.id, folio.corporateAccountId),
        eq(corporateAccounts.organizationId, access.organizationId),
      ),
    )
    // NO KEY UPDATE: settlements of the account queue here, while the foreign-key checks of rows
    // pointing at it (a company folio, an invoice) don't wait on it, and so can't deadlock with it.
    .for('no key update')
  if (!account) throw accountNotFound()
  const counter = await lockCounter(tx, access.organizationId, hotel.entityId)
  return { account, counter }
}

const payerWords = (name: string) => (name.length > 35 ? `${name.slice(0, 34)}…` : name)

export type Settled = {
  invoice: IssuedInvoice
  paymentId: string
  check: CreditCheck
}

type How = 'within' | 'own' | 'pin_here' | 'inbox'

async function approvalFor(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  ask: { approvalId: string; bindingHash: string; accountName: string; now: Date },
): Promise<UsedApproval> {
  await lockApprovals(tx, access, [ask.approvalId])
  const [named] = await tx
    .select({ approverName: approvals.approverName })
    .from(approvals)
    .where(
      and(eq(approvals.id, ask.approvalId), eq(approvals.organizationId, access.organizationId)),
    )
  try {
    return await useApproval(tx, access, {
      approvalId: ask.approvalId,
      kind: 'credit_limit',
      permission: 'credit_limit.exceed',
      propertyId: money.hotel.id,
      bindingHash: ask.bindingHash,
      businessDate: money.hotel.businessDate,
      timeZone: money.hotel.timeZone,
      now: ask.now,
    })
  } catch (error) {
    const code = (error as { data?: { code?: string } }).data?.code
    if (code === 'APPROVAL_NOT_MATCHING') {
      throw balanceChangedSinceApproval(ask.accountName, named?.approverName ?? 'the approver')
    }
    throw error
  }
}

// Settles `folio` (locked, open, a company Folio B) in the caller's transaction. At check-out the
// caller settles the folios and checks the stay out; otherwise the folio is settled here.
export async function settleInTx(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  folio: FolioRow,
  choice: SettleChoice,
  options: { checkOut: boolean; held?: HeldSettlement; now?: Date },
): Promise<Settled> {
  // Every way in (check-out or the folio) needs the permission, checked here so no caller can skip it.
  requireMoney(access, 'city_ledger.settle', SETTLE_ONLY)
  const { hotel } = money
  const now = options.now ?? new Date()
  requireOpenFolio(folio, hotel.timeZone)
  const { account, counter } = options.held ?? (await holdSettlement(tx, access, folio, hotel))
  if (account.archivedAt) throw accountArchived(account.name)
  if (dec(account.creditLimit).lessThanOrEqualTo(0)) throw noCredit(account.name, true)
  const settings = await methodSettings(tx, hotel.id)
  if (!settings.city_ledger.enabled) throw cityLedgerOff(hotel.name)
  const balance = await balanceOf(tx, folio.id)
  if (dec(balance).lessThanOrEqualTo(0)) throw nothingToSettle(folio.letter)
  const parts = await exposureOf(tx, access.organizationId, account.id, {
    stayId: folio.stayId,
    folioId: folio.id,
  })
  const canExceed = can(access, 'credit_limit.exceed')
  const check = checkOf(account, parts, balance, canExceed)
  const reason = choice.reason?.trim() || null
  let how: How = 'within'
  let approval: UsedApproval | null = null
  if (check.overBy) {
    const figures = {
      limit: check.limit,
      exposure: check.exposure,
      overBy: check.overBy,
      canAsk: !canExceed,
    }
    if (!reason) {
      // A settler who can go over gives a reason; anyone else saw it within the limit when the sheet
      // opened (another hotel settled meanwhile): the over-limit block with Ask for approval.
      if (canExceed) throw creditReasonRequired(account.name, check.limit, check.overBy)
      throw creditLimitExceeded(account.name, figures, true)
    }
    if (canExceed) {
      how = 'own'
    } else {
      if (!choice.approvalId) throw creditLimitExceeded(account.name, figures, false)
      approval = await approvalFor(tx, access, money, {
        approvalId: choice.approvalId,
        bindingHash: creditLimitBinding({
          folioId: choice.folioId,
          amount: balance,
          accountId: account.id,
          exposureBefore: toAmount(dec(parts.owes).plus(parts.inHouse)),
          reason,
        }),
        accountName: account.name,
        now,
      })
      // Only a POS tablet approves offline; a settlement never does.
      how = approval.method === 'pin_offline' ? 'pin_here' : approval.method
    }
  }
  const paymentId = newId()
  const invoiceId = newId()
  const taken = await takeNumber(tx, counter, now)
  const lpoNumber = choice.lpoNumber?.trim() || null
  const args = {
    number: taken.text,
    hotel,
    folio,
    account,
    amount: balance,
    lpoNumber,
    now,
  }
  // The snapshot is taken before the settlement's own posting: it lists the payments already made.
  const data = await buildInvoiceData(tx, access, args)
  await tx.insert(payments).values({
    id: paymentId,
    organizationId: access.organizationId,
    propertyId: hotel.id,
    folioId: folio.id,
    shiftId: null,
    direction: 'in',
    method: 'city_ledger',
    currency: 'NGN',
    amount: balance,
    amountNgn: balance,
    reference: taken.text,
    invoiceId,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
    businessDate: hotel.businessDate,
    occurredAt: now,
  })
  const where = { propertyId: hotel.id, businessDate: hotel.businessDate }
  await writePaymentPosting(tx, access, where, {
    folioId: folio.id,
    paymentId,
    kind: 'payment',
    gross: toAmount(dec(balance).negated()),
    description: `Payment · City ledger · ${payerWords(account.name)} · Invoice ${taken.text}`,
    reference: taken.text,
    reason,
    approvalId: approval?.id ?? null,
  })
  const issued = await issueInvoice(
    tx,
    access,
    {
      ...args,
      id: invoiceId,
      numberValue: taken.number,
      paymentId,
      entityId: counter.entityId,
    },
    data,
  )
  if (approval) {
    await markApprovalUsed(tx, approval.id, {
      entity: { type: 'reservation_change', id: paymentId },
      reference: taken.text,
      at: now,
    })
  }
  if (!options.checkOut) {
    await tx
      .update(folios)
      .set({
        status: 'settled',
        settledAt: now,
        settledBusinessDate: hotel.businessDate,
        updatedAt: now,
      })
      .where(eq(folios.id, folio.id))
  }
  const guestName = guestNameOf(money.loaded)
  const live = liveOf(money)
  const exposureBefore = toAmount(dec(parts.owes).plus(parts.inHouse))
  const entityName = data.issuer.entityName
  await recordAuditMany(tx, access, [
    {
      action: 'payment.taken',
      entityType: 'folio',
      entityId: folio.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      after: {
        paymentId,
        folio: folio.letter,
        reservationNumber: money.loaded.reservation.number,
        guestName,
        method: 'city_ledger',
        currency: 'NGN',
        amount: balance,
        amountNgn: balance,
        shiftId: null,
        reference: taken.text,
        invoiceId,
        accountId: account.id,
        accountName: account.name,
      },
    },
    {
      action: 'folio.settled_to_city_ledger',
      entityType: 'folio',
      entityId: folio.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason,
      approverMemberId: approval?.approverMemberId ?? null,
      after: {
        folioId: folio.id,
        folio: folioLabel(folio.letter, account.name),
        stayId: folio.stayId,
        reservationNumber: money.loaded.reservation.number,
        guestName,
        roomNumber: data.stay.roomNumber,
        accountId: account.id,
        accountName: account.name,
        accountNumber: formatAccountNumber(account.number),
        entityId: counter.entityId,
        entityName,
        amount: balance,
        limit: check.limit,
        exposureBefore,
        exposureAfter: check.exposure,
        overBy: check.overBy,
        lpoNumber,
        invoiceId,
        invoiceNumber: taken.text,
        checkOut: options.checkOut,
        how,
        ...(approval
          ? {
              approvalId: approval.id,
              approverName: approval.approverName,
              approvalMethod: approval.method,
              approvalDevice: approval.deviceName,
            }
          : {}),
        ...(check.overBy ? { exception: 'credit_limit_exceeded', liveProperty: live } : {}),
      },
    },
  ])
  return {
    invoice: { id: issued.id, number: issued.number, accountName: account.name, amount: balance },
    paymentId,
    check,
  }
}

// cityLedger.settleFolio: a cancelled or no-show stay's company folio (its penalty), from the folio
// header; or a group's master folio once no room is booked or in house (brick 14). Check-out settles
// inside checkOut.checkOut instead.
export async function settleFolio(
  db: MoneyDb,
  access: Access,
  raw: SettleFolioInput,
): Promise<IssuedInvoice> {
  requireMoney(access, 'city_ledger.settle', SETTLE_ONLY)
  const input = settleFolioSchema.parse(raw)
  const found = await findFolio(db, access, input.folioId)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'city_ledger_settle', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, found.stayId)
      if (found.letter === 'M') {
        const blocked = masterSettleBlocked(money.loaded.stays.map((s) => s.status))
        if (blocked) throw stayNotOpen(blocked)
      } else if (money.stay.status !== 'cancelled' && money.stay.status !== 'no_show') {
        throw stayNotOpen(
          money.stay.status === 'checked_out'
            ? `${guestNameOf(money.loaded)} has checked out. The folio is settled.`
            : 'Settle the company folio at check-out.',
        )
      }
      const locked = await lockFolios(tx, money.stay.id)
      const folio = locked.find((row) => row.id === found.id)
      if (!folio) throw folioNotFound()
      const held = await holdSettlement(tx, access, folio, money.hotel)
      const settled = await settleInTx(
        tx,
        access,
        money,
        folio,
        { ...input, folioId: folio.id },
        { checkOut: false, held },
      )
      return { propertyId: money.hotel.id, result: settled.invoice }
    },
  )
  await afterIssue(db, access.organizationId, [result.id])
  return result
}
