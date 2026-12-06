// Check-out (spec: "Check-out"): room nights not yet posted are posted (until night audit, brick 13),
// every folio settles to ₦0.00, no transfer is waiting for a manager's confirmation (owner's answer to
// question 1), then the stay is checked out, its folios settled and its room set dirty through the
// room status service. Leaving early shortens the stay to the business date through brick 6's change
// service first (inventory released under its locks, a late-change penalty from the terms posted).
// A company folio (brick 12) is settled to the city ledger inside the same transaction when the
// settler chooses it: a `city_ledger` payment and a numbered, frozen invoice (city-ledger/settle.ts).
// Lock order: the rates lock (1, early only), the hotel (2), the reservation (2b), the folios (2d),
// the corporate account (2e) and its company's invoice counter (2f) when settling, the room (3),
// inventory (4, early only), approvals (5). A failure anywhere saves nothing (no number is used). A
// GM reverses it the same business date.
import {
  addDays,
  type CheckedOut,
  type CheckOutInput,
  type CheckOutPrep,
  checkOutInputSchema,
  dec,
  folioBalance,
  folioLabel,
  formatRateDate,
  type IssuedInvoice,
  newId,
  nightsOf,
  reservationStatusFrom,
  roomNightsLetter,
  toAmount,
} from '@vento/shared'
import { and, eq, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAuditMany } from '../../audit/record.ts'
import { afterIssue } from '../../city-ledger/einvoice.ts'
import { notACompanyFolio, SETTLE_ONLY } from '../../city-ledger/errors.ts'
import {
  accountFor,
  ensureCompanyFolio,
  type HeldSettlement,
  holdSettlement,
  settleInTx,
  settleOption,
} from '../../city-ledger/settle.ts'
import { folios } from '../../db/schema/folios.ts'
import { reservationChanges, reservations, stays } from '../../db/schema/reservations.ts'
import { rooms } from '../../db/schema/rooms.ts'
import { shortStayFacts } from '../../exceptions/quick-turn.ts'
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
} from '../../folios/context.ts'
import {
  balanceNotZero,
  CHECK_OUT_ONLY,
  naira,
  stayNotOpen,
  transferNotConfirmed,
} from '../../folios/errors.ts'
import { hotelView, stayView } from '../../folios/read.ts'
import { postRoomNight, priceNights, totalOf, unpostedNights } from '../../folios/room-nights.ts'
import { roomNightsFolio } from '../../folios/routed.ts'
import { folioSummaries } from '../../folios/views.ts'
import { requireNotClosing } from '../../night-audit/guard.ts'
import { stillWaiting } from '../../paystack/errors.ts'
import { waitingOnStay } from '../../paystack/request-views.ts'
import { lockHotelRatesShared } from '../../rates/context.ts'
import { setStatusInTx } from '../../rooms/status/set-status.ts'
import type { Access } from '../../tenancy/access.ts'
import { stayHotel } from '../assign/assign.ts'
import { requireVersion } from '../change/load.ts'
import { modifyInTx } from '../change/modify.ts'
import { priceChange } from '../change/price-change.ts'
import { requestHashOf } from '../change/transaction.ts'
import { readBookingHotel } from '../context.ts'

// The last night charged: the business date's eve at an early check-out, at least one night (a
// guest leaving on the arrival day pays one; day use isn't in Stage 1), the booked departure else.
export function departureFor(stay: { arrival: string; departure: string }, businessDate: string) {
  if (stay.departure <= businessDate) return stay.departure
  return businessDate > stay.arrival ? businessDate : addDays(stay.arrival, 1)
}

type ChangeFields = Parameters<typeof priceChange>[4]

function earlyChange(money: MoneyStay, departure: string): ChangeFields {
  const { stay, loaded } = money
  return {
    reservationId: loaded.reservation.id,
    stayId: stay.id,
    version: stay.version,
    arrival: stay.arrival,
    departure,
    roomTypeId: stay.roomTypeId,
    adults: stay.adults,
    children: stay.children,
    discount: { mode: 'keep' },
    roomId: stay.roomId,
  } as ChangeFields
}

const dayList = (dates: readonly string[]) => {
  const days = dates.map((d) => formatRateDate(d, false).replace(/ \w+$/, ''))
  const month = formatRateDate(dates[dates.length - 1] ?? '', false).replace(/^\d+ /, '')
  return days.length <= 1
    ? `${days[0] ?? ''} ${month}`
    : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]} ${month}`
}

// What Folio B pays and the account the stay is billed to (brick 12).
async function billingOf(db: Reader, stayId: string) {
  const [row] = await db
    .select({
      routing: stays.routing,
      billTo: stays.billToAccountId,
      masterFolio: reservations.masterFolio,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .where(eq(stays.id, stayId))
  return {
    routing: row?.routing ?? 'none',
    billTo: row?.billTo ?? null,
    // A group room's routed nights go to the group's master folio (brick 14).
    toMaster: Boolean(row?.masterFolio) && row?.routing !== 'none',
  }
}

export async function prepareCheckOut(
  db: Reader,
  access: Access,
  input: { stayId: string },
): Promise<CheckOutPrep> {
  requireMoney(access, 'stay.check_out', CHECK_OUT_ONLY)
  const where = await stayHotel(db, access, input.stayId)
  const hotel = await readBookingHotel(db, access, where.propertyId)
  const stay = await stayView(db, input.stayId)
  if (stay.status !== 'checked_in') throw stayNotOpen(`${stay.guestName} isn't in house.`)
  const until = departureFor(stay, hotel.businessDate)
  const priced = await priceNights(
    db,
    access,
    hotel,
    stay.terms,
    await unpostedNights(db, stay.id, until),
  )
  const rows = ownFolios(await db.select().from(folios).where(eq(folios.stayId, stay.id)))
  const summaries = await folioSummaries(db, rows)
  const nightsTotal = totalOf(priced)
  const billing = await billingOf(db, stay.id)
  const hasB = rows.some((r) => r.letter === 'B')
  // A stay billed to an account gets its company Folio B at check-out when nights go to it.
  const companyToBe =
    !billing.toMaster &&
    !hasB &&
    billing.billTo !== null &&
    roomNightsLetter(billing.routing) === 'B'
  const nightsTo = billing.toMaster
    ? 'M'
    : hasB || companyToBe
      ? roomNightsLetter(billing.routing)
      : 'A'
  const released = until < stay.departure ? nightsOf(until, stay.departure) : []
  let penalty: { amount: string; label: string } | null = null
  if (released.length) {
    const { loadForChange } = await import('../change/load.ts')
    const loaded = await loadForChange(db, access, stay.reservationId)
    const money = { hotel, loaded, stay: loaded.stays.find((s) => s.id === stay.id) } as MoneyStay
    const change = await priceChange(
      db,
      access,
      hotel,
      loaded,
      earlyChange(money, until),
      new Date(),
    )
    if (change.latePenalty)
      penalty = { amount: change.latePenalty.amount, label: 'Late change penalty' }
  }
  const showB = hasB || (companyToBe && priced.length > 0)
  const letters = ['A', ...(showB ? ['B'] : [])] as ('A' | 'B')[]
  // Penalties of a stay billed to an account follow it to Folio B (spec: routing).
  const penaltyTo = billing.toMaster ? 'M' : billing.billTo && showB ? 'B' : 'A'
  const account = billing.billTo
    ? await accountFor(db, access.organizationId, billing.billTo)
    : null
  const folioRows = []
  for (const letter of letters) {
    const row = rows.find((r) => r.letter === letter)
    const summary = row ? summaries.get(row.id) : undefined
    let balance = dec(summary?.balance ?? '0')
    if (letter === nightsTo) balance = balance.plus(nightsTotal)
    if (letter === penaltyTo && penalty) balance = balance.plus(penalty.amount)
    // Folio B still to be made: named by the stay's id, which check-out accepts for it.
    const id = row?.id ?? (letter === 'B' ? stay.id : null)
    const accountId = row ? row.corporateAccountId : letter === 'B' ? billing.billTo : null
    const cityLedger =
      letter === 'B' && accountId
        ? await settleOption(db, access, {
            hotel,
            accountId,
            stayId: stay.id,
            folioId: row?.id ?? null,
            bill: toAmount(balance),
          })
        : null
    folioRows.push({
      letter,
      label:
        summary?.label ??
        (letter === 'B' && account ? folioLabel('B', account.name) : `Folio ${letter} · Guest`),
      id,
      balance: toAmount(balance),
      unconfirmed: summary?.unconfirmed ?? [],
      cityLedger,
    })
  }
  const unconfirmed = folioRows.flatMap((f) => f.unconfirmed)
  const blockers: string[] = []
  for (const f of folioRows) {
    // The company's bill goes to its city ledger: not a blocker while that is offered.
    if (f.cityLedger?.available && dec(f.balance).greaterThan(0)) continue
    if (!dec(f.balance).isZero()) {
      blockers.push(
        dec(f.balance).isNegative()
          ? `Folio ${f.letter} has ${naira(toAmount(dec(f.balance).abs()))} credit. Refund it${f.letter === 'A' && letters.includes('B') ? ' or move it to Folio B' : ''}.`
          : `Folio ${f.letter} still has ${naira(f.balance)} to pay.`,
      )
    }
  }
  const waiting = await waitingOnStay(db, stay.id)
  if (waiting) {
    blockers.push(
      `A ${naira(waiting.gross)} Paystack ${waiting.kind === 'card' ? 'card payment' : 'transfer'} is still waiting. Wait for it or stop waiting.`,
    )
  }
  for (const u of unconfirmed) {
    blockers.push(
      `${naira(u.amount)} transfer isn't confirmed in the bank yet. Ask a manager to confirm it, or take another payment.`,
    )
  }
  const {
    terms: _t,
    propertyId: _p,
    guestId: _g,
    roomId: _r,
    source: _s,
    payLaterReason: _l,
    ...stayOut
  } = stay
  return {
    stay: stayOut,
    hotel: hotelView(hotel),
    nights: priced.map((p) => ({ date: p.night.date, gross: p.taxes.gross })),
    nightsTotal,
    folios: folioRows,
    early: released.length ? { released, penalty } : null,
    blockers,
    unconfirmed,
  }
}

// "3 nights to post: 22, 23, 24 Nov" (for the toast and the audit event).
export const nightsWords = (dates: readonly string[]) => (dates.length ? dayList(dates) : '')

async function checkOutInTx(
  tx: Tx,
  access: Access,
  input: z.output<typeof checkOutInputSchema>,
  early: boolean,
  // The seed's check-outs on earlier days; the clock otherwise.
  at?: Date,
) {
  const now = at ?? new Date()
  let money = await holdStay(tx, access, input.stayId)
  const { hotel } = money
  await requireNotClosing(tx, hotel)
  if (money.stay.status !== 'checked_in')
    throw stayNotOpen(`${guestNameOf(money.loaded)} isn't in house.`)
  await requireVersion(tx, money.loaded, input.version, money.stay.version, hotel.timeZone)
  const until = departureFor(money.stay, hotel.businessDate)
  // Step 2d: the folios, Folio A made if the stay never had a posting, and a stay billed to an
  // account gets its company Folio B now if its room nights go there.
  const first = await lockFolios(tx, money.stay.id)
  const number = money.loaded.reservation.number
  await ensureFolio(tx, access, { stay: money.stay, number }, 'A')
  const choice = input.cityLedger
  const nightsLetter = roomNightsLetter(money.stay.routing)
  let companyB = first.find((f) => f.letter === 'B') ?? null
  if (!companyB && nightsLetter === 'B') {
    const pending = await unpostedNights(tx, money.stay.id, until)
    if (pending.length || choice) companyB = await ensureCompanyFolio(tx, access, money)
  }
  // Steps 2e and 2f: the account and its company's invoice counter, before the room.
  let held: HeldSettlement | null = null
  if (choice) {
    const named = choice.folioId === companyB?.id || choice.folioId === money.stay.id
    if (!companyB || !named) throw notACompanyFolio()
    held = await holdSettlement(tx, access, companyB, hotel)
  }
  // Step 3: the room row (again below, already held), before any inventory an early change locks.
  if (money.stay.roomId) {
    await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.id, money.stay.roomId))
      .for('update')
  }
  const leavingEarly = until < money.stay.departure
  if (leavingEarly) {
    if (!early) throw stayNotOpen('Leaving early: check the nights released, then check out again.')
    const change = earlyChange(money, until)
    const priced = await priceChange(tx, access, hotel, money.loaded, change, now)
    const modify = {
      ...change,
      idempotencyKey: newId(),
      changeHash: priced.hash,
      source: 'dialog' as const,
    }
    await modifyInTx(
      tx,
      access,
      hotel,
      modify as Parameters<typeof modifyInTx>[3],
      requestHashOf(modify),
    )
    money = await holdStay(tx, access, input.stayId)
  }
  // The stay's own folios: a group's master folio on its first stay isn't settled by its check-out.
  const locked = ownFolios(await lockFolios(tx, money.stay.id))
  const target = await roomNightsFolio(tx, access, money, locked)
  const nights = await unpostedNights(tx, money.stay.id, until)
  const priced = await priceNights(
    tx,
    access,
    hotel,
    money.stay.terms as Parameters<typeof priceNights>[3],
    nights,
  )
  for (const night of priced) {
    await postRoomNight(
      tx,
      access,
      {
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        folioId: target.id,
        stayId: money.stay.id,
      },
      night,
    )
  }
  // Brick 11b: a Paystack payment still waiting holds the check-out (the request is bound to the
  // folio; the reservation lock keeps a new one from starting meanwhile).
  const waiting = await waitingOnStay(tx, money.stay.id)
  if (waiting) throw stillWaiting(waiting.gross, waiting.kind)
  // The company folio's whole balance to the city ledger, under locks 2e, 2f and (approval) 5.
  let invoice: IssuedInvoice | null = null
  if (choice && held && companyB) {
    const companyId = companyB.id
    const folio = locked.find((f) => f.id === companyId)
    if (!folio) throw notACompanyFolio()
    const settled = await settleInTx(tx, access, money, folio, choice, {
      checkOut: true,
      held,
      now,
    })
    invoice = settled.invoice
  }
  const summaries = await folioSummaries(tx, locked)
  for (const folio of locked) {
    const summary = summaries.get(folio.id)
    if (!summary) continue
    if (!dec(summary.balance).isZero()) throw balanceNotZero(folio.letter, summary.balance)
    if (summary.unconfirmed.length) {
      const first = summary.unconfirmed[0] as { amount: string }
      throw transferNotConfirmed(
        first.amount,
        null,
        summary.unconfirmed.map((u) => u.paymentId),
      )
    }
  }
  // Step 3: the room row, then dirty through the room status service.
  const roomId = money.stay.roomId as string
  const [room] = await tx
    .select({ id: rooms.id, number: rooms.number })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .for('update')
  const version = money.stay.version + 1
  await tx
    .update(stays)
    .set({
      status: 'checked_out',
      checkedOutAt: now,
      checkedOutByMemberId: access.memberId,
      checkedOutByName: access.userName,
      checkedOutDeviceId: access.deviceId,
      checkedOutBusinessDate: hotel.businessDate,
      version,
      updatedAt: now,
    })
    .where(eq(stays.id, money.stay.id))
  // The reservation follows its rooms (a group's others may still be booked or in house).
  await tx
    .update(reservations)
    .set({
      status: reservationStatusFrom(
        money.loaded.stays.map((s) => (s.id === money.stay.id ? 'checked_out' : s.status)),
      ),
      updatedAt: now,
    })
    .where(eq(reservations.id, money.loaded.reservation.id))
  await tx
    .update(folios)
    .set({
      status: 'settled',
      settledAt: now,
      settledBusinessDate: hotel.businessDate,
      updatedAt: now,
    })
    .where(and(eq(folios.stayId, money.stay.id), eq(folios.status, 'open'), ne(folios.letter, 'M')))
  const guestName = guestNameOf(money.loaded)
  const causedBy = { stayId: money.stay.id, reservationNumber: number, guestName }
  await setStatusInTx(tx, access, {
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    roomId,
    status: 'dirty',
    source: 'check_out',
    causedBy,
  })
  await tx.insert(reservationChanges).values({
    organizationId: access.organizationId,
    propertyId: hotel.id,
    reservationId: money.loaded.reservation.id,
    stayId: money.stay.id,
    kind: 'check_out',
    idempotencyKey: input.idempotencyKey,
    requestHash: hashOf(input),
    before: { status: 'checked_in', version: money.stay.version },
    after: {
      status: 'checked_out',
      version,
      nightsPosted: priced.length,
      early: leavingEarly,
      invoice: invoice ? { id: invoice.id, number: invoice.number } : null,
    },
    businessDate: hotel.businessDate,
    byMemberId: access.memberId,
    byName: access.userName,
    deviceId: access.deviceId,
  })
  // Stage 2 brick 9: a stay out within the group's quick-turn hours carries the facts.
  const quickTurn = await shortStayFacts(
    tx,
    access.organizationId,
    {
      id: money.stay.id,
      checkedInAt: money.stay.checkedInAt,
      checkedInByName: money.stay.checkedInByName,
      roomNumber: room?.number ?? '',
      live: hotel.liveSince !== null,
    },
    now,
  )
  await recordAuditMany(tx, access, [
    {
      action: 'stay.checked_out',
      entityType: 'reservation',
      entityId: money.loaded.reservation.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      before: { status: 'checked_in' },
      after: {
        ...causedBy,
        room: { id: roomId, number: room?.number ?? '' },
        nightsPosted: priced.map((p) => p.night.date),
        nightsTotal: totalOf(priced),
        folios: locked.map((f) => ({
          letter: f.letter,
          charges: summaries.get(f.id)?.charges ?? '0.00',
        })),
        early: leavingEarly,
        invoice: invoice
          ? { id: invoice.id, number: invoice.number, accountName: invoice.accountName }
          : null,
        durationSeconds: input.durationSeconds ?? null,
        liveProperty: hotel.liveSince !== null,
        ...quickTurn,
      },
    },
  ])
  return {
    propertyId: hotel.id,
    result: {
      stayId: money.stay.id,
      guestName,
      roomNumber: room?.number ?? '',
      nightsPosted: priced.length,
      early: leavingEarly,
      invoice,
    } satisfies CheckedOut,
  }
}

export async function checkOut(
  db: MoneyDb,
  access: Access,
  raw: CheckOutInput & { early?: boolean },
  options: { at?: Date } = {},
): Promise<CheckedOut> {
  requireMoney(access, 'stay.check_out', CHECK_OUT_ONLY)
  const input = checkOutInputSchema.parse(raw)
  // Settling the company folio to the city ledger is its own permission (settleInTx checks it too).
  if (input.cityLedger) requireMoney(access, 'city_ledger.settle', SETTLE_ONLY)
  const where = await stayHotel(db, access, input.stayId)
  // Leaving early changes the stay's dates: brick 6's rates lock comes first (step 1).
  const [row] = await db
    .select({
      departure: stays.departure,
      businessDate: sql<string>`(select business_date::text from properties where id = ${where.propertyId}::uuid)`,
    })
    .from(stays)
    .where(eq(stays.id, input.stayId))
  const early = Boolean(row && row.departure > row.businessDate)
  const result = await inMoneyTransaction(
    db,
    access,
    { key: input.idempotencyKey, kind: 'check_out', hash: hashOf(input) },
    async (tx) => {
      if (early) await lockHotelRatesShared(tx, where.propertyId)
      return checkOutInTx(tx, access, input, true, options.at)
    },
  )
  // A check-out saved before brick 12 has no invoice in its stored result.
  const out = { ...result, invoice: result.invoice ?? null }
  if (out.invoice) await afterIssue(db, access.organizationId, [out.invoice.id])
  return out
}

export const folioTotal = (summaries: { balance: string }[]) =>
  folioBalance(summaries.map((s) => ({ gross: s.balance })))
