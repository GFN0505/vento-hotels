// reservations.modify: dates, room type, guests and the discount of one stay, in one transaction in
// the lock order of locks.ts (rates → hotel → the reservation row → inventory for the union of old
// and new nights → approval rows → the penalty row). The old nights are released and the new ones
// taken as net counts per row; nothing is visible until it commits. Brick 13b: a change that raises
// an in-house stay's total is then checked for cover (the stay's folios FOR SHARE, the company's
// account FOR UPDATE): not covered needs Pay later, except night audit's Extend 1 night of a
// departure still in the room, which saves and is reported.

import {
  type ChangedReservation,
  DISCOUNT_REASON_LABELS,
  dec,
  formatMoney,
  formatRateDate,
  type ModifyInput,
  modifyInputSchema,
  newId,
  toAmount,
} from '@vento/shared'
import { and, eq, notInArray } from 'drizzle-orm'
import { approvalNotMatching } from '../../approvals/errors.ts'
import {
  MODIFY_DISCOUNT,
  modifyBinding,
  waiverBinding,
} from '../../approvals/kinds/change-rules.ts'
import {
  lockApprovals,
  markApprovalUsed,
  type UsedApproval,
  useApproval,
} from '../../approvals/use.ts'
import { type AuditEvent, recordAuditMany } from '../../audit/record.ts'
import { moveFreeHold } from '../../booking-site/free-hold.ts'
import {
  reservationChanges,
  reservations,
  stayNights,
  stays,
} from '../../db/schema/reservations.ts'
import { devices } from '../../db/schema/tenancy.ts'
import { rulesByNight } from '../../finance/taxes.ts'
import { setStatusInTx } from '../../rooms/status/set-status.ts'
import {
  type Access,
  ApprovalRequiredError,
  can,
  personOf,
  requireWithinLimit,
} from '../../tenancy/access.ts'
import { agentOnBooking } from '../../travel-agents/booking.ts'
import { alternatives } from '../book.ts'
import { atChannelPrices } from '../channel-prices.ts'
import type { BookingHotel, Tx } from '../context.ts'
import { changeRaisesInHouse, coverSnapshot, stayCover } from '../cover/cover.ts'
import {
  type GivenPayLater,
  markPayLaterUsed,
  notCoveredEvent,
  payLaterEvent,
  requireCoverOrPayLater,
  snapshotPayLater,
} from '../cover/pay-later.ts'
import { noPermission, restrictionReasonRequired, roomTypeRemoved, soldOut } from '../errors.ts'
import { keepEarlierNights } from '../in-house.ts'
import { addBooked, capacityOf, leftOn, lockInventory, type Scope } from '../locks.ts'
import { settleOverbooked } from '../overbooked.ts'
import { discountLimitOf } from '../pricing.ts'
import { changePriceChanged, modifyDiscountOverLimit, nothingChanged } from './errors.ts'
import { incomingMovedEvent } from './incoming.ts'
import { loadForChange, requireVersion, termsOf } from './load.ts'
import { recordPenalty, resolveWaiver } from './penalty.ts'
import { givenPercent, type PricedChange, priceChange } from './price-change.ts'
import { roomChanges, roomEvent, settleRoom } from './room-write.ts'
import { groupRoom, netCounts, nightKeysOf, requireAllowed, requireChange } from './rules.ts'
import { type ChangeDb, changedView, inChangeTransaction, requestHashOf } from './transaction.ts'

type Input = ReturnType<typeof modifyInputSchema.parse>

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "The price changed since you opened this: Bed & breakfast is now ₦175,000.00 a night for 12 Dec.
// Check the new total with the guest and save again."
function priceChangedMessage(priced: PricedChange) {
  const plan = (priced.stay.terms as { planName: string }).planName
  const fresh = priced.nights.find((night) => !night.kept)
  if (!fresh) {
    return `The price changed since you opened this: the stay is now ${naira(priced.totals.total)}. Check the new total with the guest and save again.`
  }
  return `The price changed since you opened this: ${plan} is now ${naira(fresh.soldPrice)} a night for ${formatRateDate(fresh.date, false)}. Check the new total with the guest and save again.`
}

// A channel's change (Stage 4 brick 5): its all-in prices per night, taken past the limit (the
// reservation is then flagged overbooked), restrictions and late-change penalties not applied.
export type ChannelChange = {
  name: string
  reference: string
  revisionId: string
  prices: ReadonlyMap<string, string>
}

// Locks the old and new nights in one statement and checks each new night can take its room. An
// in-house stay's nights before the business date are left alone (decision 0030). A channel's
// change is never refused for rooms.
async function moveRooms(tx: Tx, scope: Scope, priced: PricedChange, channel = false) {
  const before = nightKeysOf(
    priced.inHouse ? { ...priced.stay, arrival: priced.from } : priced.stay,
  )
  const after = nightKeysOf({ ...priced.input, arrival: priced.from })
  const net = netCounts(before, after)
  const booked = await lockInventory(tx, scope, [...before, ...after])
  const wanted = [...net.entries()].filter(([, n]) => n > 0)
  const capacity = await capacityOf(tx, scope, [...new Set(after.map((key) => key.roomTypeId))])
  for (const [key, count] of wanted.sort(([a], [b]) => a.localeCompare(b))) {
    const [roomTypeId = '', date = ''] = key.split(':')
    const type = capacity.get(roomTypeId)
    if (!type) throw await roomTypeRemoved(tx, scope, roomTypeId)
    const night = leftOn(type, booked.get(key) ?? 0, date)
    if (night.bookable < count && !channel) {
      const stay = { roomTypeId, arrival: priced.from, departure: priced.input.departure }
      const others = await alternatives(tx, scope, stay)
      throw soldOut({ id: roomTypeId, name: type.name }, date, night.left, others)
    }
  }
  return net
}

// A discount carried onto new nights or set on every night counts as given by the saver: within
// their stay.rate_override limit, or with an approval (kind modify_discount) bound to this change.
async function requireChangeDiscount(
  tx: Tx,
  access: Access,
  priced: PricedChange,
  input: Input,
  at: { hotel: BookingHotel; now: Date },
): Promise<UsedApproval | null> {
  if (!priced.given) {
    if (input.approvalId) throw approvalNotMatching('the manager')
    return null
  }
  if (input.approvalId) {
    return useApproval(tx, access, {
      approvalId: input.approvalId,
      kind: MODIFY_DISCOUNT.kind,
      permission: MODIFY_DISCOUNT.permission,
      propertyId: at.hotel.id,
      bindingHash: modifyBinding({
        propertyId: at.hotel.id,
        reservationId: input.reservationId,
        stayId: input.stayId,
        version: input.version,
        changeHash: priced.hash,
      }),
      businessDate: at.hotel.businessDate,
      timeZone: at.hotel.timeZone,
      now: at.now,
    })
  }
  const percent = givenPercent(priced)
  if (!can(access, 'stay.rate_override')) {
    if (priced.given.scope === 'all_nights') {
      throw noPermission("You can't give discounts. Ask a manager to change this booking.")
    }
    throw modifyDiscountOverLimit(dec(percent).toDecimalPlaces(2).toString(), '0')
  }
  try {
    requireWithinLimit(access, 'stay.rate_override', priced.given.percent.toString())
  } catch (error) {
    if (error instanceof ApprovalRequiredError) {
      throw modifyDiscountOverLimit(
        dec(percent).toDecimalPlaces(2).toString(),
        dec(discountLimitOf(access) ?? '0').toString(),
      )
    }
    throw error
  }
  return null
}

const nightsOf = (rows: { date: string; planPrice: string; soldPrice: string }[]) =>
  rows.map((n) => ({ date: n.date, planPrice: n.planPrice, soldPrice: n.soldPrice }))

async function writeNights(tx: Tx, scope: Scope, priced: PricedChange) {
  const stayId = priced.stay.id
  const kept = priced.nights.filter((night) => night.kept)
  await tx.delete(stayNights).where(
    and(
      eq(stayNights.stayId, stayId),
      kept.length
        ? notInArray(
            stayNights.date,
            kept.map((night) => night.date),
          )
        : undefined,
    ),
  )
  const fresh = priced.nights.filter((night) => !night.kept)
  if (fresh.length) {
    await tx.insert(stayNights).values(
      fresh.map((night) => ({
        ...scope,
        stayId,
        date: night.date,
        planPrice: night.planPrice,
        soldPrice: night.soldPrice,
        extraAdult: night.extraAdult,
        mealAllocation: night.mealAllocation,
        priceFrom: night.from === 'date' ? ('date_price' as const) : ('standard_price' as const),
      })),
    )
  }
  // Kept nights change only when the party or the discount does: update just the ones that differ.
  const stored = kept.length
    ? await tx
        .select({
          date: stayNights.date,
          soldPrice: stayNights.soldPrice,
          extraAdult: stayNights.extraAdult,
        })
        .from(stayNights)
        .where(
          and(eq(stayNights.organizationId, scope.organizationId), eq(stayNights.stayId, stayId)),
        )
    : []
  const before = new Map(stored.map((row) => [row.date, row]))
  const same = (a: string, b: string | undefined) => b !== undefined && dec(a).equals(b)
  for (const night of kept) {
    const old = before.get(night.date)
    if (same(night.soldPrice, old?.soldPrice) && same(night.extraAdult, old?.extraAdult)) continue
    await tx
      .update(stayNights)
      .set({ soldPrice: night.soldPrice, extraAdult: night.extraAdult, updatedAt: new Date() })
      .where(and(eq(stayNights.stayId, stayId), eq(stayNights.date, night.date)))
  }
}

// The change at the channel's prices: every night written again (none kept), no discount.
async function withChannelPrices(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  priced: PricedChange,
  channel: ChannelChange,
): Promise<PricedChange> {
  const rules = await rulesByNight(
    tx,
    access,
    hotel,
    priced.nights.map((n) => n.date),
  )
  const { nights, taxes, totals } = atChannelPrices(
    priced.nights,
    priced.taxes,
    channel.prices,
    rules,
    termsOf(priced.stay).pricesIncludeTaxes,
  )
  return {
    ...priced,
    nights: nights.map((n) => ({ ...n, kept: false })),
    taxes,
    totals,
    given: null,
    discountAfter: null,
    deposit: {
      before: priced.deposit.before,
      after: null,
      changed: priced.deposit.before !== null,
    },
    latePenalty: null,
  }
}

// Nights given back by a change (net counts below 0).
const releasedKeys = (net: ReadonlyMap<string, number>) =>
  [...net.entries()]
    .filter(([, n]) => n < 0)
    .map(([key]) => {
      const [roomTypeId = '', date = ''] = key.split(':')
      return { roomTypeId, date }
    })

export async function modifyInTx(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  input: Input,
  hash: string,
  // Night audit's Extend (nightAudit.extend only): saved and reported even when not covered.
  auditExtendCall = false,
  channel: ChannelChange | null = null,
): Promise<ChangedReservation> {
  const now = new Date()
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  // Step 2b: the reservation row.
  const loaded = await loadForChange(tx, access, input.reservationId, true)
  const stay = loaded.stays.find((s) => s.id === input.stayId)
  if (stay) await requireVersion(tx, loaded, input.version, stay.version, hotel.timeZone)
  requireAllowed(loaded, hotel, 'modify', groupRoom(loaded, input.stayId))
  const listed = await priceChange(tx, access, hotel, loaded, input, now)
  const priced = channel ? await withChannelPrices(tx, access, hotel, listed, channel) : listed
  if (!priced.changed && !(stay && roomChanges(stay, input)) && !channel) throw nothingChanged()
  const broken = channel ? undefined : priced.breaks[0]
  if (broken && !priced.breakAlreadyAllowed && !input.restrictionReason) {
    throw restrictionReasonRequired(broken.kind, broken.date)
  }

  // Step 3: the room the stay ends up in (brick 7), checked free under its lock.
  const room = await settleRoom(tx, scope, priced.stay, input, priced.from)

  // Steps 4–5: inventory for the old and new nights, then the approvals in id order.
  const net = await moveRooms(tx, scope, priced, channel !== null)
  await lockApprovals(
    tx,
    access,
    [input.approvalId, input.waive?.approvalId, input.payLater?.approvalId].filter(
      (id): id is string => Boolean(id),
    ),
  )
  const discountApproval = await requireChangeDiscount(tx, access, priced, input, { hotel, now })
  if (!channel && priced.hash !== input.changeHash) {
    throw changePriceChanged(priceChangedMessage(priced))
  }
  const late = channel ? null : priced.latePenalty
  const waiver =
    late && input.waive
      ? await resolveWaiver(tx, access, input.waive, {
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          timeZone: hotel.timeZone,
          now,
          bindingHash: waiverBinding({
            propertyId: hotel.id,
            reservationId: input.reservationId,
            target: 'modify',
            version: input.version,
            penaltyKind: 'late_change',
            amount: late.amount,
            changeHash: priced.hash,
            penaltyId: null,
            reason: input.waive.reason,
          }),
        })
      : null

  // Writes.
  const old = priced.stay
  const terms = termsOf(old)
  const stored = loaded.nights.filter((night) => night.stayId === old.id)
  const after = priced.discountAfter
  const restrictionOverride =
    broken && input.restrictionReason
      ? { kind: broken.kind, date: broken.date, reason: input.restrictionReason }
      : broken && priced.breakAlreadyAllowed
        ? old.restrictionOverride
        : null
  await writeNights(tx, scope, priced)
  // In house and moving rooms: the nights before stay in the old room, which is now dirty.
  const movedInHouse =
    old.status === 'checked_in' && room.before && room.after && room.before.id !== room.after.id
  const kept =
    movedInHouse && room.before && room.after
      ? await keepEarlierNights(tx, scope, old, room.before, room.after, hotel.businessDate)
      : null
  if (movedInHouse && room.before) {
    await setStatusInTx(tx, access, {
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      roomId: room.before.id,
      status: 'dirty',
      source: 'room_move',
      causedBy: { stayId: old.id, reservationNumber: loaded.reservation.number },
    })
  }
  await tx
    .update(stays)
    .set({
      arrival: input.arrival,
      departure: input.departure,
      roomTypeId: input.roomTypeId,
      adults: input.adults,
      children: input.children,
      quoteHash: priced.hash,
      terms: { ...terms, penaltyAmount: priced.penalty.after },
      cancellationDeadline: priced.deadline.after,
      quotedTotal: priced.totals.total,
      discountPercent: after?.percent ?? null,
      discountRate: after?.rate ?? null,
      discountAmount: after?.amount ?? null,
      discountReason: after?.reason ?? null,
      discountReasonText: after?.reasonText ?? null,
      discountNote: after?.note ?? null,
      discountByMemberId: after?.byMemberId ?? null,
      discountByName: after?.byName ?? null,
      restrictionOverride,
      roomId: room.after?.id ?? null,
      ...(kept ? { roomFrom: kept.roomFrom } : {}),
      version: old.version + 1,
      updatedAt: now,
    })
    .where(eq(stays.id, old.id))
  const others = loaded.stays.filter((s) => s.id !== old.id)
  const arrivals = [input.arrival, ...others.map((s) => s.arrival)].sort()
  const departures = [input.departure, ...others.map((s) => s.departure)].sort()
  const reservationTotal = toAmount(
    others.reduce((sum, s) => sum.plus(s.quotedTotal), dec(priced.totals.total)),
  )
  const deposit = priced.deposit.after
  await tx
    .update(reservations)
    .set({
      arrival: arrivals[0] ?? input.arrival,
      departure: departures.at(-1) ?? input.departure,
      quotedTotal: reservationTotal,
      depositDue: deposit?.amount ?? null,
      depositDueAt: deposit?.dueAt ?? null,
      updatedAt: now,
    })
    .where(eq(reservations.id, loaded.reservation.id))
  await moveFreeHold(
    tx,
    access,
    loaded.reservation.id,
    { from: loaded.reservation.arrival, to: arrivals[0] ?? input.arrival },
    hotel.timeZone,
  )
  await addBooked(tx, scope, net)
  // Stage 4 brick 5: an overbooked reservation clears when its nights fit again (or is flagged, for
  // a channel's change past the limit); others waiting on the nights released may now fit.
  await settleOverbooked(tx, access, hotel, {
    own: {
      id: loaded.reservation.id,
      number: loaded.reservation.number,
      overbooked: loaded.reservation.overbooked,
    },
    released: releasedKeys(net),
  })

  // Brick 13b: the stay as saved must be covered, or go ahead on Pay later.
  const live = hotel.liveSince !== null
  const guestName = `${loaded.guest.firstName} ${loaded.guest.lastName}`
  const coverEvents: AuditEvent[] = []
  let givenPayLater: GivenPayLater | null = null
  if (changeRaisesInHouse(priced)) {
    const cover = await stayCover(
      tx,
      access,
      hotel,
      { ...old, departure: input.departure },
      { lock: true, now },
    )
    const at = {
      entityId: loaded.reservation.id,
      propertyId: hotel.id,
      businessDate: hotel.businessDate,
      live,
    }
    const roomRef = room.after ? { id: room.after.id, number: room.after.number } : null
    // The night is already being slept: the audit is never blocked at 02:00.
    const auditExtend = auditExtendCall && old.departure <= hotel.businessDate
    if (auditExtend) {
      if (!cover.figures.covered) {
        coverEvents.push(
          notCoveredEvent('night_audit_extend', cover.figures.notCovered, at, {
            stayId: old.id,
            reservationNumber: loaded.reservation.number,
            guestName,
            room: roomRef,
            byName: access.userName,
            departure: input.departure,
          }),
        )
      }
    } else {
      givenPayLater = await requireCoverOrPayLater(
        tx,
        access,
        cover,
        { when: 'change', hotel, target: old.id, version: input.version, now },
        input.payLater,
      )
      if (givenPayLater) {
        const [device] = access.deviceId
          ? await tx
              .select({ name: devices.name })
              .from(devices)
              .where(eq(devices.id, access.deviceId))
          : []
        coverEvents.push(
          payLaterEvent(
            givenPayLater,
            cover,
            at,
            {
              when: 'change',
              stayId: old.id,
              reservationNumber: loaded.reservation.number,
              guestName,
              room: roomRef,
              deviceName: device?.name ?? null,
            },
            access,
          ),
        )
        await markPayLaterUsed(tx, givenPayLater, {
          stayId: old.id,
          reference: loaded.reservation.number,
          at: now,
        })
      }
    }
    await tx
      .update(stays)
      .set({ cover: coverSnapshot(cover, snapshotPayLater(givenPayLater)) })
      .where(eq(stays.id, old.id))
  }

  const changeId = newId()
  const roomTypeName = priced.roomTypeName
  const before = {
    arrival: old.arrival,
    departure: old.departure,
    roomTypeId: old.roomTypeId,
    roomTypeName: old.roomTypeName,
    adults: old.adults,
    children: old.children,
    nights: nightsOf(stored),
    total: priced.beforeTotal,
    depositDue: priced.deposit.before
      ? { amount: priced.deposit.before.amount, dueAt: priced.deposit.before.dueAt.toISOString() }
      : null,
    cancellationDeadline: priced.deadline.before?.toISOString() ?? null,
    penaltyAmount: priced.penalty.before,
    version: old.version,
    room: room.before ? { id: room.before.id, number: room.before.number } : null,
  }
  const afterView = {
    arrival: input.arrival,
    departure: input.departure,
    roomTypeId: input.roomTypeId,
    roomTypeName,
    adults: input.adults,
    children: input.children,
    nights: priced.nights.map((n) => ({
      date: n.date,
      kept: n.kept,
      planPrice: n.planPrice,
      soldPrice: n.soldPrice,
    })),
    total: priced.totals.total,
    depositDue: deposit ? { amount: deposit.amount, dueAt: deposit.dueAt.toISOString() } : null,
    cancellationDeadline: priced.deadline.after?.toISOString() ?? null,
    penaltyAmount: priced.penalty.after,
    version: old.version + 1,
    roomId: room.after?.id ?? null,
    room: room.after ? { id: room.after.id, number: room.after.number } : null,
    roomUnassigned: room.unassigned,
  }
  await tx.insert(reservationChanges).values({
    id: changeId,
    ...scope,
    reservationId: loaded.reservation.id,
    stayId: old.id,
    kind: 'modify',
    idempotencyKey: input.idempotencyKey,
    requestHash: hash,
    before,
    after: afterView,
    businessDate: hotel.businessDate,
    byMemberId: personOf(access),
    byName: access.userName,
    deviceId: access.deviceId,
  })
  if (discountApproval) {
    await markApprovalUsed(tx, discountApproval.id, {
      entity: { type: 'reservation_change', id: changeId },
      reference: loaded.reservation.number,
      at: now,
    })
  }

  const at = {
    entityType: 'reservation',
    entityId: loaded.reservation.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
  }
  // Stage 4 brick 10: the travel agent and its reference travel with the change (unchanged by it).
  const agent = await agentOnBooking(tx, {
    ...loaded.reservation,
    organizationId: access.organizationId,
  })
  const events: AuditEvent[] = [
    {
      action: 'reservation.modified',
      ...at,
      reason: input.restrictionReason ?? null,
      approverMemberId: discountApproval?.approverMemberId ?? null,
      before,
      after: {
        ...afterView,
        changeId,
        stayId: old.id,
        restrictionReason: input.restrictionReason ?? null,
        source: channel ? 'channel' : input.source === 'tape_chart' ? 'tape_chart' : 'dialog',
        ...(channel
          ? { channel: channel.name, reference: channel.reference, revisionId: channel.revisionId }
          : {}),
        ...(agent ? { travelAgent: agent } : {}),
        liveProperty: live,
      },
    },
  ]
  const moved = roomEvent(room, {
    at,
    changeId,
    stayId: old.id,
    reservationNumber: loaded.reservation.number,
    guestName,
    arrival: input.arrival,
    departure: input.departure,
    keptBookedPrice: Boolean(input.keepBookedPrice && priced.given),
    approverMemberId: discountApproval?.approverMemberId ?? null,
    approverName: discountApproval?.approverName ?? null,
    source: input.source,
  })
  if (moved) events.push(moved)
  // Round 2 N2: the arriving booking moved so the in-house guest keeps their room.
  if (room.incoming) {
    events.push(
      incomingMovedEvent(room.incoming, {
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        changeId,
        forReservationNumber: loaded.reservation.number,
        forGuestName: guestName,
      }),
    )
  }
  if (priced.given) {
    const discounted = priced.nights.filter(
      (n) =>
        dec(n.soldPrice).lessThan(n.planPrice) && (priced.given?.scope === 'all_nights' || !n.kept),
    )
    const given = priced.given.input
    events.push({
      action: 'stay.discount_applied',
      ...at,
      approverMemberId: discountApproval?.approverMemberId ?? null,
      reason: given.reasonText || DISCOUNT_REASON_LABELS[given.reason],
      after: {
        changeId,
        stayId: old.id,
        reservationNumber: loaded.reservation.number,
        guestName,
        roomTypeName,
        planName: terms.planName,
        nights: discounted.map((n) => ({
          date: n.date,
          planPrice: n.planPrice,
          soldPrice: n.soldPrice,
        })),
        percent: priced.given.percent.toDecimalPlaces(4).toString(),
        kind: given.kind,
        amountOff: given.kind === 'amount' ? given.value : null,
        scope: priced.given.scope,
        limit: access.rules['stay.rate_override'].limit,
        discountReason: given.reason,
        note: given.note ?? null,
        approverMemberId: discountApproval?.approverMemberId ?? null,
        ...(discountApproval
          ? {
              approvalId: discountApproval.id,
              approverName: discountApproval.approverName,
              approverLimit: discountApproval.approverLimit,
              approvalMethod: discountApproval.method,
              approvalDevice: discountApproval.deviceName,
            }
          : {}),
        exception: 'discount',
        liveProperty: live,
      },
    })
  }
  if (broken && input.restrictionReason) {
    events.push({
      action: 'stay.restriction_overridden',
      ...at,
      reason: input.restrictionReason,
      after: {
        stayId: old.id,
        changeId,
        reservationNumber: loaded.reservation.number,
        kind: broken.kind,
        date: broken.date,
        planName: terms.planName,
        message: broken.message,
      },
    })
  }
  if (late) {
    const recorded = await recordPenalty(
      tx,
      access,
      {
        propertyId: hotel.id,
        reservationId: loaded.reservation.id,
        reservationNumber: loaded.reservation.number,
        stayId: old.id,
        changeId,
        kind: 'late_change',
        amount: late.amount,
        basis: {
          policy: terms.cancellation,
          drop: late.drop,
          totalBefore: priced.beforeTotal,
          totalAfter: priced.totals.total,
          deadline: priced.deadline.before?.toISOString() ?? null,
        },
        businessDate: hotel.businessDate,
        liveProperty: live,
        roomTypeName,
        guestName,
      },
      waiver,
      now,
      hotel,
    )
    events.push(...recorded.events)
  }
  events.push(...coverEvents)
  await recordAuditMany(tx, access, events)
  return changedView(tx, loaded.reservation.id, changeId)
}

export async function modifyReservation(
  db: ChangeDb,
  access: Access,
  input: ModifyInput,
  options: { auditExtend?: boolean; channel?: ChannelChange } = {},
): Promise<ChangedReservation> {
  const parsed = modifyInputSchema.parse(input)
  requireChange(access, parsed)
  const hash = requestHashOf(parsed)
  return inChangeTransaction(
    db,
    access,
    { idempotencyKey: parsed.idempotencyKey, reservationId: parsed.reservationId, hash },
    (tx, hotel) =>
      modifyInTx(
        tx,
        access,
        hotel,
        parsed,
        hash,
        options.auditExtend ?? false,
        options.channel ?? null,
      ),
  )
}
