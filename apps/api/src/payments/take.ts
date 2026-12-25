// payments.take (spec: "Take payment"): up to three lines in one transaction, on the taker's own
// open shift at the hotel: cash in naira or foreign notes (the server's FX rate, rounded once, change
// in naira), a bank transfer with its session reference (Not confirmed until a manager confirms it),
// a POS terminal with the slip's RRN. References are unique per method across the group. Lock order:
// the hotel (2), the reservation (2b), the shift FOR SHARE (2c: a count can't start mid-payment, and
// a payment can't land on a shift being counted), the folios (2d). Works from an offline outbox: the
// key and the payment ids are the device's, and the server re-checks everything.
import {
  Decimal,
  dec,
  type FolioLetter,
  FX_CURRENCIES,
  type FxCurrency,
  foreignCash,
  maskReference,
  type PaymentLineInput,
  type paymentLineSchema,
  routedLetter,
  rrnSchema,
  type Taken,
  type TakePaymentInput,
  takePaymentSchema,
  tenderAmount,
  terminalLabel,
  toAmount,
  transferReferenceSchema,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { type AuditEvent, recordAuditMany } from '../audit/record.ts'
import { cashierShifts } from '../db/schema/cash.ts'
import { bankAccounts, posTerminals } from '../db/schema/finance.ts'
import { folioPostings, folios, paymentReferences, payments } from '../db/schema/folios.ts'
import { reservations } from '../db/schema/reservations.ts'
import { properties } from '../db/schema/tenancy.ts'
import { lockKey } from '../finance/context.ts'
import { fxRateFor, marketRateFor } from '../finance/fx-rates.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import {
  balanceOf,
  type FolioRow,
  guestNameOf,
  hashOf,
  holdStay,
  inMoneyTransaction,
  type MoneyDb,
  type MoneyStay,
  type Reader,
  requireMoney,
  type Tx,
} from '../folios/context.ts'
import {
  fxRateMissing,
  marketReasonRequired,
  methodOff,
  noOpenShift,
  nothingLeftToPay,
  pickTerminal,
  referenceInvalid,
  referenceUsed,
  shiftElsewhere,
  shiftNotOpen,
  TAKE_ONLY,
  tenderedBelow,
  terminalArchived,
} from '../folios/errors.ts'
import { folioFor, liveOf, requireOpenFolio, requireOpenStay } from '../folios/post.ts'
import { unpostedFor } from '../folios/read.ts'
import { paymentViews } from '../folios/views.ts'
import { writePaymentPosting } from '../folios/write.ts'
import { matchAfterPayments } from '../matching/run.ts'
import type { StoredTerms } from '../reservations/change/load.ts'
import type { Access } from '../tenancy/access.ts'

type Line = z.output<typeof paymentLineSchema>
export type ShiftRow = typeof cashierShifts.$inferSelect

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'

// The person's shift that isn't closed, anywhere in the group.
export async function myOpenShift(db: Reader, access: Access) {
  const [row] = await db
    .select({ shift: cashierShifts, hotelName: properties.name })
    .from(cashierShifts)
    .innerJoin(properties, eq(properties.id, cashierShifts.propertyId))
    .where(
      and(
        eq(cashierShifts.organizationId, access.organizationId),
        eq(cashierShifts.memberId, access.memberId),
        ne(cashierShifts.status, 'closed'),
      ),
    )
  return row
}

// Step 2c: the taker's own open shift at this hotel, FOR SHARE.
export async function holdMyShift(tx: Tx, access: Access, hotel: { id: string; timeZone: string }) {
  const found = await myOpenShift(tx, access)
  if (!found) throw noOpenShift()
  if (found.shift.propertyId !== hotel.id) throw shiftElsewhere(found.shift.number, found.hotelName)
  const [shift] = await tx
    .select()
    .from(cashierShifts)
    .where(eq(cashierShifts.id, found.shift.id))
    .for('share')
  if (shift?.status !== 'open') {
    throw shiftNotOpen(found.shift.number, shift?.countedAt ?? null, hotel.timeZone)
  }
  return shift
}

const isForeign = (currency: string): currency is FxCurrency =>
  (FX_CURRENCIES as readonly string[]).includes(currency)

type Prepared = {
  line: Line
  currency: 'NGN' | FxCurrency
  fx: { rate: string; source: 'cbn' | 'market'; date: string; cbnRate: string | null } | null
  amountNgn: string
  changeNgn: string
  reference: string | null
  posTerminalId: string | null
  bankAccountId: string | null
  description: string
  terminal: string | null
}

async function cbnRate(db: Reader, access: Access, currency: FxCurrency, businessDate: string) {
  const rate = await fxRateFor(db, access.organizationId, currency, businessDate)
  if (!rate) throw fxRateMissing(currency)
  return rate
}

// Round 2 N1: what a foreign cash line puts on the folio, and the change in naira. Credit only when
// the person chose Keep as credit, or when nothing was due before this payment (a deposit or an
// advance, as before). Otherwise what the desk says it covers, never more than is still due on this
// server's figures, so a forged cover, a stale replay or a second line over the same amount due
// gives the extra back as change rather than making credit. A line queued before coverNgn existed
// pays against the balance, as it always did.
export function foreignCashOnFolio(
  line: Pick<Line, 'amount' | 'coverNgn' | 'keepAsCredit'>,
  rate: string,
  context: { owed: string; due: string; dueBefore: string },
): { appliedNgn: string; changeNgn: string } {
  if (line.coverNgn === undefined && !line.keepAsCredit) {
    const legacy = foreignCash({ amount: line.amount, rate, owed: context.owed })
    return { appliedNgn: legacy.appliedNgn, changeNgn: legacy.changeNgn }
  }
  const worth = dec(toAmount(dec(line.amount).times(rate)))
  if (line.keepAsCredit || !dec(context.dueBefore).greaterThan(0)) {
    return { appliedNgn: toAmount(worth), changeNgn: '0.00' }
  }
  const cap = Decimal.min(dec(line.coverNgn ?? context.owed), dec(context.due), worth)
  if (!cap.greaterThan(0)) throw nothingLeftToPay()
  return { appliedNgn: toAmount(cap), changeNgn: toAmount(worth.minus(cap)) }
}

// Bug report P3-10: naira cash's change from what the guest handed over, kept on the payment so the
// posting shows tendered (amount + change) and change. The drawer counts `amountNgn` for naira cash
// (cash/shifts/expected.ts), so this changes no shift figure. None typed: no change recorded.
export function nairaChange(line: Pick<Line, 'amount' | 'tenderedNgn'>): string {
  if (line.tenderedNgn === undefined) return '0.00'
  if (dec(line.tenderedNgn).lessThan(line.amount)) throw tenderedBelow(line.amount)
  return toAmount(dec(line.tenderedNgn).minus(line.amount))
}

// Works out one line against what is still owed, on the server's rates and settings.
async function prepare(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  context: {
    shift: ShiftRow
    owed: string
    // What is due on this folio at check-out (its balance plus the room nights still to post when
    // they post here), less the lines before this one.
    due: string
    // What was due before the first line: nothing (a deposit or an advance) keeps it all as credit.
    dueBefore: string
    settings: Awaited<ReturnType<typeof methodSettings>>
    // Decision 0055: a booking's transfer goes to the account the guest was told, not today's.
    transferAccountId?: string | undefined
  },
  line: Line,
): Promise<Prepared> {
  const { hotel } = money
  const setting = context.settings[line.method]
  if (!setting.enabled) {
    throw methodOff(
      line.method === 'cash'
        ? 'Cash'
        : line.method === 'pos_terminal'
          ? 'POS terminal'
          : 'Bank transfer',
    )
  }
  const base = { line, posTerminalId: null, bankAccountId: null, terminal: null }
  if (line.method === 'cash') {
    if (line.currency === 'NGN') {
      return {
        ...base,
        currency: 'NGN',
        fx: null,
        amountNgn: line.amount,
        changeNgn: nairaChange(line),
        reference: null,
        description: 'Payment · Cash',
      }
    }
    const currency = line.currency as FxCurrency
    if (!setting.foreignCurrencies.includes(currency)) throw methodOff(`Cash in ${currency}`)
    const cbn = await cbnRate(tx, access, currency, hotel.businessDate)
    let fx = {
      rate: cbn.rate,
      source: 'cbn' as 'cbn' | 'market',
      date: cbn.date,
      cbnRate: null as string | null,
    }
    if (line.fxSource === 'market') {
      const market = await marketRateFor(tx, access.organizationId, currency, hotel.businessDate)
      if (!market) throw fxRateMissing(currency)
      if (!line.marketReason?.trim()) throw marketReasonRequired()
      fx = { rate: market.rate, source: 'market', date: market.date, cbnRate: cbn.rate }
    }
    const worked = foreignCashOnFolio(line, fx.rate, context)
    return {
      ...base,
      currency,
      fx,
      amountNgn: worked.appliedNgn,
      changeNgn: worked.changeNgn,
      reference: null,
      description: `Payment · Cash ${currency === 'USD' ? 'US$' : currency === 'GBP' ? '£' : '€'}`,
    }
  }
  if (line.method === 'pos_terminal') {
    if (line.currency !== 'NGN') throw referenceInvalid('POS payments are in naira.')
    if (!line.posTerminalId) throw pickTerminal()
    const [terminal] = await tx
      .select()
      .from(posTerminals)
      .where(
        and(
          eq(posTerminals.id, line.posTerminalId),
          eq(posTerminals.organizationId, access.organizationId),
          eq(posTerminals.propertyId, hotel.id),
        ),
      )
    if (!terminal) throw pickTerminal()
    const label = terminalLabel(terminal)
    if (terminal.archivedAt) throw terminalArchived(label)
    const rrn = rrnSchema.safeParse(line.reference ?? '')
    if (!rrn.success) throw referenceInvalid('Enter the 12-digit RRN from the slip.')
    return {
      ...base,
      currency: 'NGN',
      fx: null,
      amountNgn: line.amount,
      changeNgn: '0.00',
      reference: rrn.data,
      posTerminalId: terminal.id,
      bankAccountId: terminal.bankAccountId,
      terminal: label,
      description: `Payment · POS terminal · ${label} · RRN ${rrn.data}`,
    }
  }
  const reference = transferReferenceSchema.safeParse(line.reference ?? '')
  if (!reference.success) throw referenceInvalid("Enter the transfer's session reference.")
  const currency = line.currency
  let bankAccountId: string | null = context.transferAccountId ?? setting.guestTransferAccountId
  let fx: Prepared['fx'] = null
  let amountNgn = line.amount
  if (isForeign(currency)) {
    const [account] = await tx
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, hotel.entityId),
          eq(bankAccounts.currency, currency),
          isNull(bankAccounts.archivedAt),
        ),
      )
      .limit(1)
    if (!account) throw methodOff(`A transfer in ${currency}`)
    bankAccountId = account.id
    const cbn = await cbnRate(tx, access, currency, hotel.businessDate)
    fx = { rate: cbn.rate, source: 'cbn', date: cbn.date, cbnRate: null }
    amountNgn = toAmount(dec(line.amount).times(cbn.rate))
  }
  return {
    ...base,
    currency,
    fx,
    amountNgn,
    changeNgn: '0.00',
    reference: reference.data,
    bankAccountId,
    description: `Payment · Transfer · Ref ${maskReference(reference.data)}`,
  }
}

// The reference is free in the group: serialised on its own key, so two folios racing with one
// transfer alert can't both take it.
async function claimReference(tx: Tx, access: Access, prepared: Prepared, paymentId: string) {
  if (!prepared.reference) return
  const terminalKey = prepared.posTerminalId ?? ZERO_UUID
  const method = prepared.line.method
  await lockKey(tx, `ref:${access.organizationId}:${method}:${terminalKey}:${prepared.reference}`)
  const [used] = await tx
    .select({
      number: sql<string>`coalesce(${reservations.number}, 'a restaurant check')`,
      amount: payments.amountNgn,
      businessDate: payments.businessDate,
      propertyId: payments.propertyId,
    })
    .from(paymentReferences)
    .innerJoin(payments, eq(payments.id, paymentReferences.paymentId))
    .leftJoin(folios, eq(folios.id, payments.folioId))
    .leftJoin(reservations, eq(reservations.id, folios.reservationId))
    .where(
      and(
        eq(paymentReferences.organizationId, access.organizationId),
        eq(paymentReferences.method, method),
        eq(paymentReferences.terminalKey, terminalKey),
        eq(paymentReferences.reference, prepared.reference),
      ),
    )
  if (used) throw referenceUsed(maskReference(prepared.reference), visibleUse(access, used))
  await tx.insert(paymentReferences).values({
    organizationId: access.organizationId,
    method,
    terminalKey,
    reference: prepared.reference,
    paymentId,
  })
}

// Another hotel's booking the person can't see is never named: the generic words instead.
export function visibleUse<T extends { propertyId: string }>(
  access: Pick<Access, 'allProperties' | 'propertyIds'>,
  used: T,
): T | null {
  return access.allProperties || access.propertyIds.includes(used.propertyId) ? used : null
}

export type TakeMeta = {
  occurredAt: Date
  deviceBusinessDate: string
  walkIn?: boolean
  // Decision 0055: the account a held booking's guest was told to transfer to.
  transferAccountId?: string
  // Decision 0055: what the audit event says it was ("booking_transfer").
  kind?: 'booking_transfer'
}

const isForeignCash = (line: Line) => line.method === 'cash' && line.currency !== 'NGN'

// The room nights still to post, when they post to this folio (never the group's master folio:
// nothing of it is the guest's to pay), as the folio page's "due at check-out" counts them.
async function nightsDueOn(tx: Tx, access: Access, money: MoneyStay, folio: FolioRow) {
  const letter = routedLetter(money.stay.routing, money.loaded.reservation.masterFolio)
  if (letter === 'M' || letter !== folio.letter) return '0.00'
  const { stay } = money
  const terms = stay.terms as StoredTerms
  return (await unpostedFor(tx, access, money.hotel, { ...stay, terms })).total
}

// The lines on a folio the caller has held (2, 2b): takes the shift (2c), then the folio (2d).
export async function takeInTx(
  tx: Tx,
  access: Access,
  money: MoneyStay,
  letter: FolioLetter,
  lines: readonly Line[],
  meta: TakeMeta,
): Promise<{ folio: FolioRow; paymentIds: string[]; notes: string[] }> {
  const { hotel } = money
  const shift = await holdMyShift(tx, access, hotel)
  const folio = await folioFor(tx, access, money, letter)
  requireOpenFolio(folio, hotel.timeZone)
  const settings = await methodSettings(tx, hotel.id)
  let owed = dec(await balanceOf(tx, folio.id))
  let due = lines.some(isForeignCash)
    ? owed.plus(await nightsDueOn(tx, access, money, folio))
    : owed
  const dueBefore = toAmount(due)
  const where = { propertyId: hotel.id, businessDate: hotel.businessDate }
  const events: AuditEvent[] = []
  const ids: string[] = []
  const deposit = money.stay.status === 'confirmed'
  const live = liveOf(money)
  const notes: string[] = []
  const moved = meta.deviceBusinessDate !== hotel.businessDate
  if (moved)
    notes.push(
      `Taken on ${meta.deviceBusinessDate}, posted on the current business date. Flagged for the night auditor.`,
    )
  for (const line of lines) {
    const prepared = await prepare(
      tx,
      access,
      money,
      {
        shift,
        owed: toAmount(owed),
        due: toAmount(due),
        dueBefore,
        settings,
        transferAccountId: meta.transferAccountId,
      },
      line,
    )
    await claimReference(tx, access, prepared, line.id)
    await tx.insert(payments).values({
      id: line.id,
      organizationId: access.organizationId,
      propertyId: hotel.id,
      folioId: folio.id,
      shiftId: shift.id,
      direction: 'in',
      method: line.method,
      currency: prepared.currency,
      amount: line.amount,
      fxRate: prepared.fx ? dec(prepared.fx.rate).toFixed(4) : null,
      fxSource: prepared.fx?.source ?? null,
      fxRateDate: prepared.fx?.date ?? null,
      amountNgn: prepared.amountNgn,
      changeNgn: prepared.changeNgn,
      posTerminalId: prepared.posTerminalId,
      bankAccountId: prepared.bankAccountId,
      reference: prepared.reference,
      senderName: line.senderName?.trim() || null,
      marketReason: prepared.fx?.source === 'market' ? (line.marketReason?.trim() ?? null) : null,
      deposit,
      byMemberId: access.memberId,
      byName: access.userName,
      deviceId: access.deviceId,
      businessDate: hotel.businessDate,
      occurredAt: meta.occurredAt,
    })
    await writePaymentPosting(tx, access, where, {
      folioId: folio.id,
      paymentId: line.id,
      kind: 'payment',
      gross: toAmount(dec(prepared.amountNgn).negated()),
      description: prepared.description,
      reference: prepared.reference,
    })
    owed = owed.minus(prepared.amountNgn)
    due = due.minus(prepared.amountNgn)
    ids.push(line.id)
    const market = prepared.fx?.source === 'market'
    events.push({
      action: 'payment.taken',
      entityType: 'folio',
      entityId: folio.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      reason: market ? (line.marketReason?.trim() ?? null) : null,
      after: {
        paymentId: line.id,
        folio: folio.letter,
        reservationNumber: money.loaded.reservation.number,
        guestName: guestNameOf(money.loaded),
        method: line.method,
        currency: prepared.currency,
        amount: line.amount,
        tender: tenderAmount(line.amount, prepared.currency),
        fxRate: prepared.fx?.rate ?? null,
        fxSource: prepared.fx?.source ?? null,
        fxRateDate: prepared.fx?.date ?? null,
        cbnRate: prepared.fx?.cbnRate ?? null,
        amountNgn: prepared.amountNgn,
        changeNgn: prepared.changeNgn,
        // P3-10: what the guest handed over for naira cash, when the desk typed it.
        ...(line.method === 'cash' && line.currency === 'NGN' && line.tenderedNgn
          ? { tenderedNgn: line.tenderedNgn }
          : {}),
        // Round 2 N1: what the desk said a foreign cash line covers, and whether it chose credit.
        ...(isForeignCash(line)
          ? { coverNgn: line.coverNgn ?? null, keepAsCredit: line.keepAsCredit ?? false }
          : {}),
        terminal: prepared.terminal,
        reference: prepared.reference ? maskReference(prepared.reference) : null,
        shiftId: shift.id,
        shiftNumber: shift.number,
        deposit,
        walkIn: meta.walkIn ?? false,
        ...(meta.kind ? { kind: meta.kind } : {}),
        occurredAt: meta.occurredAt.toISOString(),
        deviceBusinessDate: moved ? meta.deviceBusinessDate : null,
        ...(market ? { exception: 'market_fx_rate', liveProperty: live } : {}),
      },
    })
  }
  await recordAuditMany(tx, access, events)
  return { folio, paymentIds: ids, notes }
}

export async function takePayment(
  db: MoneyDb,
  access: Access,
  raw: TakePaymentInput,
): Promise<Taken> {
  requireMoney(access, 'payment.take', TAKE_ONLY)
  const input = takePaymentSchema.parse(raw)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'take', hash: hashOf(input) },
    async (tx) => {
      const money = await holdStay(tx, access, input.stayId)
      requireOpenStay(money, input.letter)
      const taken = await takeInTx(tx, access, money, input.letter, input.lines, {
        occurredAt: new Date(input.occurredAt),
        deviceBusinessDate: input.businessDate,
      })
      return {
        propertyId: money.hotel.id,
        result: { folioId: taken.folio.id, paymentIds: taken.paymentIds, notes: taken.notes },
      }
    },
  )
  // Brick 11: after commit, a transfer or card payment whose line is already imported is matched
  // (offline syncs too). Never fails the payment.
  await matchAfterPayments(db, access, result.paymentIds)
  const views = await paymentViews(db, result.paymentIds)
  const [balance] = await db
    .select({ balance: sql<string>`coalesce(sum(${folioPostings.gross}), 0)::numeric(14,2)::text` })
    .from(folioPostings)
    .where(eq(folioPostings.folioId, result.folioId))
  return {
    payments: result.paymentIds
      .map((id) => views.get(id))
      .filter((v): v is NonNullable<typeof v> => Boolean(v)),
    folioId: result.folioId,
    balance: toAmount(balance?.balance ?? '0'),
    notes: result.notes,
  }
}

export type { PaymentLineInput }
