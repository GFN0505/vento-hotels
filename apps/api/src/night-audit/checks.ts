// The checks before posting (spec: "Checks"), computed on every read for the hotel and its business
// date D; nothing is stored until Run. Blocking: departures not checked out (owner decision 2),
// cashier shifts not closed except the runner's own, taxes (none set up; on the first audit, a rate
// To verify), and in step 2 arrivals not checked in. Notes: approvals that will expire, Paystack
// payments waiting. Done: the runner's own shift, the taxes in force.
import {
  type AuditArrival,
  type AuditCheck,
  dec,
  formatRateDate,
  NAME_TO_COME,
  openDiscrepanciesWords,
  toAmount,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm'
import { approvals } from '../db/schema/approvals.ts'
import { cashDrawers, cashierShifts } from '../db/schema/cash.ts'
import { folioPostings, folios } from '../db/schema/folios.ts'
import { paymentRequests } from '../db/schema/paystack.ts'
import { posCheckLines, posChecks, posOutlets, posTables } from '../db/schema/pos.ts'
import { guests, reservations, stayNights, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { rulesInForceFor, taxSetupFor } from '../finance/taxes.ts'
import { arrivalToComeWhere } from '../front-desk/arrivals.ts'
import { endPenalties } from '../reservations/change/end.ts'
import { type Loaded, versionOf } from '../reservations/change/load.ts'
import type { BookingHotel } from '../reservations/context.ts'
import { openAt, wordsOf } from '../room-checks/discrepancies.ts'
import type { Access } from '../tenancy/access.ts'
import type { Reader } from './context.ts'
import { naira, shortDate } from './errors.ts'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const stayBalance = sql<string>`coalesce((select sum(${folioPostings.gross}) from ${folioPostings}
  join ${folios} f on f.id = ${folioPostings.folioId} where f.stay_id = ${stays.id}), 0)::numeric(14,2)::text`

export async function departuresDue(db: Reader, access: Access, hotel: BookingHotel) {
  return db
    .select({
      stayId: stays.id,
      reservationId: stays.reservationId,
      reservationNumber: reservations.number,
      roomNumber: rooms.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      departure: stays.departure,
      balance: stayBalance,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, hotel.id),
        eq(stays.status, 'checked_in'),
        lte(stays.departure, hotel.businessDate),
      ),
    )
    .orderBy(asc(stays.departure), asc(rooms.number))
}

// Finish details later: stays at the hotel whose registration is still to finish (in house or
// gone). Listed, never a block: the guest is in, and the paper card is at the desk.
export async function unfinishedRegistrations(db: Reader, access: Access, hotel: BookingHotel) {
  return db
    .select({
      roomNumber: rooms.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      reservationNumber: reservations.number,
      since: stays.registrationUnfinishedAt,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, hotel.id),
        // In house: a guest gone unfinished stays on the reservation (Finish registration) and
        // the owner's report, not on every night's audit.
        eq(stays.status, 'checked_in'),
        sql`${stays.registrationUnfinishedAt} is not null`,
      ),
    )
    .orderBy(asc(stays.registrationUnfinishedAt))
}

export async function shiftsOpen(db: Reader, access: Access, hotel: BookingHotel) {
  return db
    .select({
      shiftId: cashierShifts.id,
      number: cashierShifts.number,
      drawerName: cashDrawers.name,
      memberId: cashierShifts.memberId,
      memberName: cashierShifts.memberName,
      openedAt: cashierShifts.openedAt,
      status: cashierShifts.status,
      version: cashierShifts.version,
    })
    .from(cashierShifts)
    .innerJoin(cashDrawers, eq(cashDrawers.id, cashierShifts.drawerId))
    .where(
      and(
        eq(cashierShifts.organizationId, access.organizationId),
        eq(cashierShifts.propertyId, hotel.id),
        inArray(cashierShifts.status, ['open', 'counted']),
      ),
    )
    .orderBy(asc(cashierShifts.openedAt))
}

// What brick 6's penalty needs for many reservations, in three queries (the page polls this).
async function loadForPenalties(
  db: Reader,
  access: Access,
  ids: readonly string[],
): Promise<Map<string, Loaded>> {
  if (!ids.length) return new Map()
  const [resRows, stayRows] = await Promise.all([
    db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.organizationId, access.organizationId),
          inArray(reservations.id, [...ids]),
        ),
      ),
    db
      .select({ stay: stays, roomTypeName: roomTypes.name })
      .from(stays)
      .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
      .where(
        and(
          eq(stays.organizationId, access.organizationId),
          inArray(stays.reservationId, [...ids]),
        ),
      )
      .orderBy(asc(stays.arrival), asc(stays.id)),
  ])
  const nightRows = stayRows.length
    ? await db
        .select()
        .from(stayNights)
        .where(
          inArray(
            stayNights.stayId,
            stayRows.map((r) => r.stay.id),
          ),
        )
    : []
  const out = new Map<string, Loaded>()
  for (const reservation of resRows) {
    const own = stayRows
      .filter((r) => r.stay.reservationId === reservation.id)
      .map((r) => ({ ...r.stay, roomTypeName: r.roomTypeName }))
    const stayIds = new Set(own.map((s) => s.id))
    out.set(reservation.id, {
      reservation,
      stays: own,
      nights: nightRows.filter((n) => stayIds.has(n.stayId)),
      // Not read by the penalty.
      guest: { firstName: '', lastName: '', nationality: '' },
    })
  }
  return out
}

export async function arrivalsDue(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  now = new Date(),
): Promise<AuditArrival[]> {
  const rows = await db
    .select({
      stayId: stays.id,
      reservationId: stays.reservationId,
      reservationNumber: reservations.number,
      firstName: guests.firstName,
      lastName: guests.lastName,
      nameToCome: stays.nameToCome,
      groupName: reservations.groupName,
      stayVersion: stays.version,
      roomTypeName: roomTypes.name,
      roomNumber: rooms.number,
      arrival: stays.arrival,
      source: reservations.source,
      guarantee: reservations.guarantee,
      note: reservations.notes,
      balance: stayBalance,
    })
    .from(stays)
    .innerJoin(reservations, eq(reservations.id, stays.reservationId))
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .innerJoin(roomTypes, eq(roomTypes.id, stays.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(stays.organizationId, access.organizationId),
        eq(stays.propertyId, hotel.id),
        // The front desk's and Home's "to come" (fix brief D6).
        arrivalToComeWhere(hotel.businessDate),
      ),
    )
    .orderBy(asc(stays.arrival), asc(reservations.number))
  const loadedById = await loadForPenalties(db, access, [
    ...new Set(rows.map((row) => row.reservationId)),
  ])
  const out: AuditArrival[] = []
  for (const row of rows) {
    // Brick 6's figure under the stored terms; the whole reservation is what Mark no-show ends.
    const loaded = loadedById.get(row.reservationId)
    if (!loaded) continue
    // A group's room is marked alone (brick 14); a single booking is the whole reservation.
    const { penalties } = endPenalties(
      loaded,
      'no_show',
      now,
      loaded.reservation.groupName ? row.stayId : undefined,
    )
    const own = penalties.filter((p) => p.stayId === row.stayId)
    const amount = toAmount(own.reduce((sum, p) => sum.plus(p.amount), dec('0')))
    const held = dec(row.balance).isNegative() ? toAmount(dec(row.balance).abs()) : '0.00'
    const first = own[0]
    out.push({
      stayId: row.stayId,
      reservationId: row.reservationId,
      reservationNumber: row.reservationNumber,
      guestName: row.nameToCome
        ? `${row.groupName ?? ''} · ${NAME_TO_COME}`
        : `${row.firstName} ${row.lastName}`,
      group: row.groupName,
      roomTypeName: row.roomTypeName,
      roomNumber: row.roomNumber,
      arrival: row.arrival,
      source: row.source,
      guarantee: row.guarantee,
      depositHeld: held,
      penalty: first
        ? {
            amount,
            label: `No-show penalty ${first.basisLabel} · ${naira(amount)}${dec(held).greaterThan(0) ? ` · paid from the ${naira(held)} deposit` : ''}`,
          }
        : null,
      note: row.note,
      // A group's room is marked alone, on its own version (brick 14).
      version: loaded.reservation.groupName ? row.stayVersion : versionOf(loaded),
    })
  }
  return out
}

// Stage 3 brick 8: bills still open or billed at the hotel (paid, merged and posted to room are
// closed). A check with nothing on it is not a bill: it has nothing to pay or post.
export async function billsOpen(db: Reader, access: Access, hotel: BookingHotel) {
  // Lines at ₦0.00 (comped) owe nothing and can't be paid or posted, so a check of only those isn't a bill.
  const live = and(
    eq(posCheckLines.checkId, posChecks.id),
    ne(posCheckLines.status, 'voided'),
    sql`${posCheckLines.lineTotal} > 0`,
  )
  return db
    .select({
      checkId: posChecks.id,
      number: posChecks.number,
      outletName: posOutlets.name,
      // The table's name ("2"), or "Room 502" for a room-service order (brick 6b).
      place: sql<string>`coalesce(${posTables.name}, 'Room ' || ${posChecks.roomNumber}, '')`,
      serverName: posChecks.serverName,
      openedAt: posChecks.openedAt,
      total: sql<string>`coalesce((select sum(${posCheckLines.lineTotal}) from ${posCheckLines}
        where ${live}), 0)::numeric(14,2)::text`,
    })
    .from(posChecks)
    .innerJoin(posOutlets, eq(posOutlets.id, posChecks.outletId))
    .leftJoin(posTables, eq(posTables.id, posChecks.tableId))
    .where(
      and(
        eq(posChecks.organizationId, access.organizationId),
        eq(posChecks.propertyId, hotel.id),
        inArray(posChecks.status, ['open', 'billed']),
        sql`exists (select 1 from ${posCheckLines} where ${live})`,
      ),
    )
    .orderBy(asc(posChecks.openedAt))
}

async function approvalsWaiting(db: Reader, access: Access, hotel: BookingHotel) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      and(
        eq(approvals.organizationId, access.organizationId),
        eq(approvals.propertyId, hotel.id),
        lte(approvals.businessDate, hotel.businessDate),
        or(
          eq(approvals.status, 'pending'),
          and(eq(approvals.status, 'approved'), isNull(approvals.usedAt)),
        ),
      ),
    )
  return row?.n ?? 0
}

async function paystackWaiting(db: Reader, access: Access, hotel: BookingHotel) {
  return db
    .select({ gross: paymentRequests.gross, roomNumber: rooms.number })
    .from(paymentRequests)
    .leftJoin(stays, eq(stays.id, paymentRequests.stayId))
    .leftJoin(rooms, eq(rooms.id, stays.roomId))
    .where(
      and(
        eq(paymentRequests.organizationId, access.organizationId),
        eq(paymentRequests.propertyId, hotel.id),
        eq(paymentRequests.status, 'waiting'),
        // The booking site's checkouts hold no guest at the desk (Stage 4 brick 2).
        sql`${paymentRequests.kind}::text <> 'checkout'`,
      ),
    )
}

// "service charge 10%, VAT 7.5%, Lagos consumption tax 5%", or the reason the taxes block.
async function taxCheck(db: Reader, access: Access, hotel: BookingHotel, first: boolean) {
  const setup = await taxSetupFor(db, access, hotel)
  if (!setup.setUp) {
    return {
      blocks: `No taxes are set up for ${hotel.name}. Ask finance to set them up.`,
      inForce: null,
    }
  }
  if (first) {
    const toVerify = setup.taxes.flatMap((t) => t.rates).filter((r) => r.toVerify).length
    if (toVerify > 0) {
      return {
        blocks: `This is the first night audit, and ${plural(toVerify, 'rate')} ${toVerify === 1 ? 'is' : 'are'} still To verify. Ask finance to verify them.`,
        inForce: null,
      }
    }
  }
  const rules = await rulesInForceFor(db, access, hotel, hotel.businessDate)
  // Only the generic "service charge" goes lower case mid-sentence: VAT and a state's tax keep
  // their capitals ("Lagos consumption tax", D32).
  const words = rules.map(
    (r) =>
      `${r.kind === 'service_charge' ? r.name.charAt(0).toLowerCase() + r.name.slice(1) : r.name} ${r.ratePercent}%`,
  )
  return { blocks: null, inForce: words.length ? words.join(', ') : 'none' }
}

export type CheckData = Awaited<ReturnType<typeof gatherChecks>>

// Everything the checks step shows, and the rows it lists. The caller's own shift stays open.
export async function gatherChecks(
  db: Reader,
  access: Access,
  hotel: BookingHotel,
  options: { firstAudit: boolean; now?: Date | undefined },
) {
  const [
    departures,
    shifts,
    arrivals,
    approvalCount,
    paystack,
    taxes,
    discrepancies,
    bills,
    unfinished,
  ] = await Promise.all([
    departuresDue(db, access, hotel),
    shiftsOpen(db, access, hotel),
    arrivalsDue(db, access, hotel, options.now),
    approvalsWaiting(db, access, hotel),
    paystackWaiting(db, access, hotel),
    taxCheck(db, access, hotel, options.firstAudit),
    openAt(db, { organizationId: access.organizationId, propertyId: hotel.id }),
    billsOpen(db, access, hotel),
    unfinishedRegistrations(db, access, hotel),
  ])
  const D = shortDate(hotel.businessDate)
  const others = shifts.filter((s) => s.memberId !== access.memberId)
  const own = shifts.find((s) => s.memberId === access.memberId)
  const checks: AuditCheck[] = []
  if (departures.length) {
    checks.push({
      kind: 'departures',
      tone: 'block',
      step: 1,
      title: `${plural(departures.length, 'departure')} not checked out`,
      detail: departures
        .map(
          (d) =>
            `${d.roomNumber ?? 'No room'} · ${d.firstName} ${d.lastName} · due out ${formatRateDate(d.departure, false)} · balance ${naira(d.balance)}`,
        )
        .join('; '),
    })
  }
  if (others.length) {
    checks.push({
      kind: 'shifts',
      tone: 'block',
      step: 1,
      title: `${plural(others.length, 'cashier shift')} not closed`,
      detail: others.map((s) => `${s.drawerName} · ${s.memberName}`).join('; '),
    })
  }
  // Stage 2 brick 8 (⚑ 9): an open room discrepancy holds Run until a GM resolves it on Leakage.
  if (discrepancies.length) {
    checks.push({
      kind: 'room_discrepancies',
      tone: 'block',
      step: 1,
      title: openDiscrepanciesWords(discrepancies.length),
      detail: discrepancies.map((row) => wordsOf(row.d)).join('; '),
    })
  }
  if (bills.length) {
    const clock = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: hotel.timeZone,
    })
    checks.push({
      kind: 'open_bills',
      tone: 'block',
      step: 1,
      title: `${plural(bills.length, 'POS bill')} still open`,
      detail: bills
        .map(
          (b) =>
            `${b.outletName} · ${b.place} · ${naira(b.total)} · open since ${clock.format(b.openedAt)} · ${b.serverName.split(/\s+/)[0]}`,
        )
        .join('; '),
    })
  }
  if (taxes.blocks) {
    checks.push({ kind: 'taxes', tone: 'block', step: 1, title: taxes.blocks, detail: null })
  }
  if (arrivals.length) {
    checks.push({
      kind: 'arrivals',
      tone: 'note',
      step: 2,
      title: `${plural(arrivals.length, 'arrival')} not checked in`,
      detail: 'Decided in step 2',
    })
  }
  if (unfinished.length) {
    checks.push({
      kind: 'unfinished_registrations',
      tone: 'note',
      step: 1,
      title: `${plural(unfinished.length, 'registration')} not finished · the audit goes ahead`,
      detail: unfinished
        .map(
          (u) =>
            `${u.roomNumber ?? 'No room'} · ${u.firstName} ${u.lastName} · ${u.reservationNumber}`,
        )
        .join('; '),
    })
  }
  if (approvalCount) {
    checks.push({
      kind: 'approvals',
      tone: 'note',
      step: 1,
      title: `${plural(approvalCount, 'approval')} waiting will expire when ${D} closes`,
      detail: null,
    })
  }
  if (paystack.length) {
    const first = paystack[0]
    checks.push({
      kind: 'paystack',
      tone: 'note',
      step: 1,
      title: `${plural(paystack.length, 'Paystack payment')} waiting${paystack.length === 1 && first ? ` · ${first.roomNumber ? `Room ${first.roomNumber} · ` : ''}${naira(first.gross)}` : ''}`,
      detail: `If paid after the audit, it lands on ${shortDate(nextDayOf(hotel.businessDate))}.`,
    })
  }
  if (taxes.inForce) {
    checks.push({
      kind: 'taxes_in_force',
      tone: 'done',
      step: 1,
      title: `Taxes in force on ${D}: ${taxes.inForce}`,
      detail: null,
    })
  }
  if (own) {
    checks.push({
      kind: 'own_shift',
      tone: 'done',
      step: 1,
      title: 'Your shift stays open through the audit',
      detail: `${own.drawerName} · shift ${own.number}`,
    })
  }
  return { checks, departures, shifts, arrivals }
}

const nextDayOf = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// The problems that refuse a Run, in words (the server's re-check under the hotel lock).
export function blockingProblems(data: CheckData): string[] {
  const problems: string[] = []
  for (const check of data.checks) {
    if (check.tone === 'block') problems.push(check.title)
  }
  if (data.arrivals.length) {
    problems.push(
      `${plural(data.arrivals.length, 'arrival')} not checked in: ${data.arrivals.map((a) => a.reservationNumber).join(', ')}`,
    )
  }
  return problems
}
