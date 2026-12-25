// The booking service: every way a reservation is made (the desk now; walk-in, groups, import, the
// booking engine and OTAs later) goes through bookInTx, in one transaction, in the lock order of
// locks.ts. Nothing is visible until it commits.

import { createHash } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  addDays,
  breaksFor,
  type CancellationPolicy,
  CONTACT_MESSAGE,
  type CreateReservationInput,
  cancellationTerms,
  createReservationSchema,
  DISCOUNT_REASON_LABELS,
  dec,
  formatAccountNumber,
  newId,
  nightsBetween,
  periodOf,
  rangesOverlap,
  reservationNumber,
  routingFor,
  toAmount,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { approvalOnOneStay } from '../approvals/errors.ts'
import {
  lockApprovals,
  markApprovalUsed,
  noteApprovalsUsedFor,
  type UsedApproval,
} from '../approvals/use.ts'
import { type AuditEvent, recordAuditMany } from '../audit/record.ts'
import {
  type BookingCorporate,
  isBillable,
  linkedPlanIds,
  requireBookablePlan,
  shareActiveAccount,
} from '../corporate/account-row.ts'
import { accountArchivedForBooking } from '../corporate/errors.ts'
import type { Database } from '../db/client.ts'
import { isExclusionViolation, isUniqueViolation, violatedConstraint } from '../db/errors.ts'
import { folios } from '../db/schema/folios.ts'
import { reservationCounters, reservations, stayNights, stays } from '../db/schema/reservations.ts'
import { rooms, roomTypes } from '../db/schema/rooms.ts'
import { rulesByNight } from '../finance/taxes.ts'
import { queueMessages } from '../guest-messages/queue.ts'
import { blacklistReasonOf, requireNotBlocked } from '../guests/profiles/blacklist.ts'
import { chatGuestPhone, linkBookingToChat } from '../inbox/link.ts'
import { requireNotClosing } from '../night-audit/guard.ts'
import { notifyInEvent } from '../notifications/notify.ts'
import { lockHotelRatesShared } from '../rates/context.ts'
import { quoteStay, requireStayDates } from '../rates/quote.ts'
import { type Access, personOf, scopeToProperties } from '../tenancy/access.ts'
import {
  type AgentRow,
  agentPlanIds,
  requireReferenceFree,
  shareActiveAgent,
} from '../travel-agents/booking.ts'
import { agentAndAccount } from '../travel-agents/errors.ts'
import { cellRoomTaken, roomWrongType } from './assign/errors.ts'
import { conflictError, lockRoomsForStay, requireFits, roomConflict } from './assign/room-check.ts'
import { atChannelPrices } from './channel-prices.ts'
import {
  type BookingHotel,
  holdBookingHotel,
  type Reader,
  requireReservationManage,
  type Tx,
} from './context.ts'
import {
  type Alternative,
  idempotencyConflict,
  keyUsedElsewhere,
  priceChanged,
  restrictionReasonRequired,
  roomTypeRemoved,
  soldOut,
} from './errors.ts'
import { type GuestChoice, resolveGuest } from './guests.ts'
import {
  addBooked,
  bookedFor,
  capacityOf,
  keyOf,
  leftOn,
  lockInventory,
  type NightKey,
  type Scope,
} from './locks.ts'
import { type OverNight, overbookedEvent } from './overbooked.ts'
import { payAtBooking } from './pay-at-booking.ts'
import {
  type PricedStay,
  priceChangedMessage,
  priceStay,
  requireDiscountAllowed,
} from './pricing.ts'

// A walk-in (brick 8) books through here with source walk_in, and a data import (brick 17) with
// source imported; the desk's own form sends neither.
export type CreateInput = Omit<z.output<typeof createReservationSchema>, 'source' | 'guest'> & {
  // Server callers (the booking site, an OTA) may add a guest whose nationality isn't given yet.
  guest: z.output<typeof createReservationSchema>['guest'] | GuestChoice
  source:
    | z.output<typeof createReservationSchema>['source']
    | 'walk_in'
    | 'imported'
    | 'booking_engine'
    | 'ota'
}

// Internal options (not in the contract): the demo seed books "on earlier dates".
export type BookOptions = {
  bookedAt?: Date
  bookedOnBusinessDate?: string
  // The seed prices from the same quote it books with, so it skips the "still the price?" check.
  trustQuote?: boolean
  // A walk-in checked in with Pay later (brick 10): recorded on reservation.created as the
  // owner's "walk-in not paid" exception.
  payLater?: { reason: string } | null
  // A group booking (brick 14): its name, rooms booked "Name to come", and whether its routed
  // charges go to one master folio (Folio M of its first stay, decision 0038).
  group?: { name: string; masterFolio: boolean } | null
  // The booking site (Stage 4 brick 1): never past rooms left, whatever the overbooking limit.
  noOverbooking?: boolean
  // Booked by a guest on the booking site: reservation.created says so, with their address's hash.
  // Stage 4 brick 2: what the site asks to pay now, from the stay as priced here, held until a time.
  site?: { clientIpHash: string; pay?: SitePayRule | undefined }
  // Stage 4 brick 5: an OTA booking from the channel manager. Taken past rooms left and the
  // overbooking limit (flagged overbooked, never refused), restrictions not applied (the OTA already
  // confirmed it), at the channel's all-in price per night of each stay, no deposit asked.
  channel?: ChannelBooking
}

export type ChannelBooking = {
  name: string
  reference: string
  paidBy: 'ota' | 'hotel' | null
  revisionId: string
  revisionAt: string
  // Per stay (in the order of input.stays): the all-in price per night.
  prices: ReadonlyMap<string, string>[]
}

export type SitePayRule = {
  payNow: (stay: {
    total: string
    firstNight: string
    nonRefundable: boolean
  }) => { kind: 'deposit' | 'full'; amount: string } | null
  holdUntil: Date
  // Decision 0056: the terms the guest chose on the site, instead of the plan's (a non-refundable
  // plan keeps its own).
  policy: (paysNow: boolean) => CancellationPolicy
}

export type Booked = {
  id: string
  number: string
  // The booking site's payment asked now, if any (Stage 4 brick 2).
  sitePay?: { kind: 'deposit' | 'full'; amount: string } | null
  // A channel's booking taken past the limit: the nights it is short (Stage 4 brick 5).
  over?: OverNight[]
  // A picked guest's typed phone or email kept as on file, for lack of guest.edit (privacy gaps).
  contactKept?: ('phone' | 'email')[]
}

function requestHash(input: CreateInput): string {
  const { idempotencyKey: _key, ...rest } = input
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex')
}

async function existingBooking(db: Reader, access: Access, key: string) {
  const [row] = await db
    .select({ id: reservations.id, number: reservations.number, hash: reservations.requestHash })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, access.organizationId),
        eq(reservations.idempotencyKey, key),
        // Only bookings at the member's hotels are replayed: a key never reveals another's.
        scopeToProperties(access, reservations.propertyId),
      ),
    )
  return row
}

function replay(row: { id: string; number: string; hash: string }, hash: string): Booked {
  if (row.hash !== hash) throw idempotencyConflict({ id: row.id, number: row.number })
  return { id: row.id, number: row.number }
}

const nightKeys = (stay: { roomTypeId: string; arrival: string; departure: string }) =>
  Array.from({ length: nightsBetween(stay.arrival, stay.departure) }, (_, i) => ({
    roomTypeId: stay.roomTypeId,
    date: addDays(stay.arrival, i),
  }))

// Other room types free on every night of the stay, best first, for the sold-out message (also
// Modify's, change/modify.ts).
export async function alternatives(
  db: Reader,
  scope: Scope,
  stay: { roomTypeId: string; arrival: string; departure: string },
): Promise<Alternative[]> {
  const types = await capacityOf(db, scope, await activeTypeIds(db, scope))
  const ids = [...types.keys()].filter((id) => id !== stay.roomTypeId)
  const booked = await bookedFor(db, scope, ids, stay.arrival, addDays(stay.departure, -1))
  const result: Alternative[] = []
  for (const id of ids) {
    const capacity = types.get(id)
    const nights = nightKeys({ ...stay, roomTypeId: id })
    const left = Math.min(
      ...nights.map((key) => leftOn(capacity, booked.get(keyOf(key)) ?? 0, key.date).left),
    )
    if (left > 0 && capacity) result.push({ roomTypeId: id, name: capacity.name, left })
  }
  return result.sort((a, b) => b.left - a.left)
}

async function activeTypeIds(db: Reader, scope: Scope): Promise<string[]> {
  const rows = await db
    .select({ id: roomTypes.id })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.organizationId, scope.organizationId),
        eq(roomTypes.propertyId, scope.propertyId),
        isNull(roomTypes.archivedAt),
      ),
    )
  return rows.map((row) => row.id)
}

// Steps 3–4: lock every night the request needs and check each can take the rooms it asks for. A
// channel's booking is never refused here: the nights it is short are returned instead.
async function holdRooms(
  tx: Tx,
  scope: Scope,
  input: CreateInput,
  noOverbooking: boolean,
  channel = false,
): Promise<{ wanted: Map<string, number>; over: OverNight[] }> {
  const wanted = new Map<string, number>()
  const keys: NightKey[] = []
  for (const stay of input.stays) {
    for (const key of nightKeys(stay)) {
      keys.push(key)
      wanted.set(keyOf(key), (wanted.get(keyOf(key)) ?? 0) + 1)
    }
  }
  const booked = await lockInventory(tx, scope, keys)
  const capacity = await capacityOf(tx, scope, [...new Set(keys.map((k) => k.roomTypeId))])
  const ordered = [...wanted.entries()].sort(([a], [b]) => a.localeCompare(b))
  const over: OverNight[] = []
  for (const [key, count] of ordered) {
    const [roomTypeId = '', date = ''] = key.split(':')
    const type = capacity.get(roomTypeId)
    if (!type) throw await roomTypeRemoved(tx, scope, roomTypeId)
    const night = leftOn(type, booked.get(key) ?? 0, date)
    if (channel) {
      if (night.bookable < count) {
        over.push({ roomTypeId, date, roomTypeName: type.name, over: count - night.bookable })
      }
      continue
    }
    if ((noOverbooking ? night.left : night.bookable) < count) {
      const stay = input.stays.find((s) => s.roomTypeId === roomTypeId) ?? input.stays[0]
      const others = stay ? await alternatives(tx, scope, stay) : []
      throw soldOut({ id: roomTypeId, name: type.name }, date, night.left, others)
    }
  }
  return { wanted, over: over.sort((a, b) => a.date.localeCompare(b.date)) }
}

// Step 3 (brick 7): rooms picked on the tape chart, locked in id order, each checked to be of the
// stay's type, big enough, and free every night (no other stay in it, not out of order).
async function holdPickedRooms(tx: Tx, scope: Scope, input: CreateInput) {
  const asked = input.stays.flatMap((stay) => (stay.roomId ? [stay.roomId] : []))
  const locked = await lockRoomsForStay(tx, scope, asked)
  for (const [index, stay] of input.stays.entries()) {
    const room = stay.roomId ? locked.get(stay.roomId) : undefined
    if (!room) continue
    if (room.roomTypeId !== stay.roomTypeId) throw roomWrongType(room.number, room.roomTypeName)
    requireFits(room, stay)
    const conflict = await roomConflict(tx, room.id, stay.arrival, stay.departure)
    const twin = input.stays.find(
      (other, i) =>
        i < index &&
        other.roomId === room.id &&
        rangesOverlap(other.arrival, other.departure, stay.arrival, stay.departure),
    )
    if (conflict?.kind === 'out_of_order') throw conflictError(room, conflict)
    if (conflict || twin) throw cellRoomTaken(room, conflict?.date ?? stay.arrival)
  }
  return locked
}

async function nextNumber(tx: Tx, scope: Scope, hotel: BookingHotel, businessDate: string) {
  const period = periodOf(businessDate)
  const [row] = await tx
    .insert(reservationCounters)
    .values({ ...scope, period, last: 1 })
    .onConflictDoUpdate({
      target: [reservationCounters.propertyId, reservationCounters.period],
      set: { last: sql`${reservationCounters.last} + 1`, updatedAt: new Date() },
    })
    .returning({ last: reservationCounters.last })
  return reservationNumber(hotel.bookingPrefix, period, row?.last ?? 1)
}

// A stay priced at the channel's prices: no discount, no deposit, the plan's cancellation terms.
function withChannelPrices(
  priced: PricedStay,
  prices: ReadonlyMap<string, string> | undefined,
  rules: Parameters<typeof atChannelPrices>[3],
): PricedStay {
  const { nights, taxes, totals } = atChannelPrices(
    priced.nights,
    priced.taxes,
    prices ?? new Map(),
    rules,
    priced.quote.terms.pricesIncludeTaxes,
  )
  return { ...priced, nights, taxes, totals, deposit: null, discount: null }
}

export async function bookInTx(
  tx: Tx,
  access: Access,
  input: CreateInput,
  options: BookOptions = {},
): Promise<Booked> {
  const hash = requestHash(input)
  // Step 0: twins of one request (a double press, a retry) queue here, so the second finds the
  // first's booking instead of racing it for the last room.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`booking:${access.organizationId}:${input.idempotencyKey}`}, 0))`,
  )

  // Steps 1–2: the rates lock (shared), then the hotel, in the member's scope.
  await lockHotelRatesShared(tx, input.propertyId)
  const hotel = await holdBookingHotel(tx, access, input.propertyId)
  // A replay is answered only after the hotel check, and only for the member's hotels.
  const existing = await existingBooking(tx, access, input.idempotencyKey)
  if (existing) return replay(existing, hash)
  // Brick 13: no new arrival on the business date while night audit closes it.
  await requireNotClosing(
    tx,
    hotel,
    input.stays.some((s) => s.arrival <= hotel.businessDate),
  )
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  for (const stay of input.stays) requireStayDates(stay, hotel)
  const bookedAt = options.bookedAt ?? new Date()
  const businessDate = options.bookedOnBusinessDate ?? hotel.businessDate

  // Step 2e (brick 12): the corporate account FOR SHARE, before any inventory lock (as check-out's
  // 2e comes before 4): archived meanwhile is refused, and its negotiated plans here are read.
  const corporate: BookingCorporate = input.corporateAccountId
    ? await (async () => {
        const account = await shareActiveAccount(
          tx,
          access,
          input.corporateAccountId as string,
          accountArchivedForBooking,
        )
        return {
          account,
          planIds: await linkedPlanIds(tx, access.organizationId, account.id, hotel.id),
        }
      })()
    : null
  // Stage 4 brick 10: the travel agent FOR SHARE at the same step (never with an account): archived
  // meanwhile is refused, its linked plans here are read, and its reference must be free here.
  if (input.travelAgentId && input.corporateAccountId) throw agentAndAccount()
  const agent: { agent: AgentRow; planIds: ReadonlySet<string> } | null = input.travelAgentId
    ? await (async () => {
        const row = await shareActiveAgent(tx, access, input.travelAgentId as string)
        return {
          agent: row,
          planIds: await agentPlanIds(tx, access.organizationId, row.id, hotel.id),
        }
      })()
    : null
  const agentReference = (agent && input.agentReference) || null
  if (agent && agentReference) {
    await requireReferenceFree(tx, scope, agent.agent.id, agentReference)
  }
  // Picking an agent makes a desk booking's source Travel agent; a walk-in or an import keeps its own.
  const source =
    agent && input.source !== 'walk_in' && input.source !== 'imported'
      ? 'travel_agent'
      : input.source
  // Stage 5 brick 3 (plan ⚑ 7): an agent that pays through a corporate account bills its bookings
  // there (FOR SHARE, as a picked account): the stay's bill-to and guarantee follow that account,
  // while the booking stays the agent's (no corporate account on the reservation). The contract
  // refuses an account and an agent together (oneHolder), so there is no picked account here.
  const agentAccount = agent?.agent.billsToAccountId
    ? await shareActiveAccount(tx, access, agent.agent.billsToAccountId, accountArchivedForBooking)
    : null
  const billing = corporate?.account ?? agentAccount
  // Guaranteed by the company: credit, and it pays for something. No deposit is asked then.
  const byCompany = billing !== null && isBillable(billing)
  const accountRouting = billing ? routingFor(billing.paysFor) : 'none'
  const billToAccountId = billing && accountRouting !== 'none' ? billing.id : null
  const group = options.group ?? null
  // A group's master folio pays room nights at least; a corporate account may make it everything.
  const routing = group?.masterFolio && accountRouting === 'none' ? 'room_nights' : accountRouting

  // Step 3: rooms picked on the tape chart, locked and checked free (brick 7); step 4: inventory.
  const picked = await holdPickedRooms(tx, scope, input)
  const channel = options.channel ?? null
  const { wanted, over } = await holdRooms(
    tx,
    scope,
    input,
    options.noOverbooking ?? false,
    channel !== null,
  )

  // Step 5: price each stay as quoted, inside the locks.
  const allDates = input.stays.flatMap((stay) => nightKeys(stay).map((key) => key.date))
  const rules = await rulesByNight(tx, access, hotel, allDates)
  const priced: PricedStay[] = []
  const approved: (UsedApproval | null)[] = []
  // Stay ids are made now, so an approval is marked used the moment it is checked: a second stay
  // carrying the same approval then finds it used (APPROVAL_USED).
  const stayIds = input.stays.map(() => newId())
  // Step 5a: every approval of the request, locked in id order (deadlock safety, locks.ts).
  const approvalIds = input.stays.flatMap((stay) => (stay.approvalId ? [stay.approvalId] : []))
  if (new Set(approvalIds).size !== approvalIds.length) throw approvalOnOneStay()
  await lockApprovals(tx, access, approvalIds)
  for (const [index, stay] of input.stays.entries()) {
    const quote = await quoteStay(tx, access, { propertyId: hotel.id, ...stay })
    requireBookablePlan(quote, corporate, agent)
    const broken = breaksFor(quote.breaks, input.source)[0]
    if (broken && !stay.restrictionReason && !channel) {
      throw restrictionReasonRequired(broken.kind, broken.date)
    }
    const listed = priceStay(quote, stay.discount, rules, hotel, bookedAt)
    const result = channel ? withChannelPrices(listed, channel.prices[index], rules) : listed
    // Step 5b: an approval for a discount over the limit is locked and checked here.
    const used = await requireDiscountAllowed(tx, access, result, stay, {
      propertyId: hotel.id,
      businessDate,
      timeZone: hotel.timeZone,
      now: bookedAt,
    })
    if (used) {
      await markApprovalUsed(tx, used.id, { stayId: stayIds[index] ?? '', at: bookedAt })
    }
    approved.push(used)
    if (!options.trustQuote && !channel && result.hash !== stay.quoteHash) {
      throw priceChanged(index, priceChangedMessage(result))
    }
    priced.push(result)
  }

  // Step 6: the guest; step 7: the number.
  const reservationId = newId()
  const guest = await resolveGuest(tx, access, await chatGuestOf(tx, access, input, hotel.id), {
    reservationId,
    propertyId: hotel.id,
    businessDate,
  })
  // Step 6b (Stage 4 brick 9): a blacklisted guest. The desk is refused where the hotel blocks
  // them; a site or channel booking is taken (the guest was already told yes) and flagged for
  // Needs attention. An import carries bookings the old system already confirmed.
  const incoming = Boolean(options.site || channel)
  if (!incoming && input.source !== 'imported') {
    await requireNotBlocked(tx, hotel, access.organizationId, guest.id)
  }
  const blacklistReason = incoming
    ? await blacklistReasonOf(tx, access.organizationId, guest.id)
    : null
  const number = await nextNumber(tx, scope, hotel, businessDate)
  await noteApprovalsUsedFor(tx, approvalIds, number)

  // Step 8: the reservation, its stays and nights; the rooms booked.
  // The booking site asks its own deposit, not the plan's (Stage 4 brick 2): what the hotel's site
  // setting says, from the stay as priced here, due when the unpaid hold ends; or nothing.
  const sitePay = options.site?.pay
    ? options.site.pay.payNow({
        total: toAmount(priced.reduce((sum, stay) => sum.plus(stay.totals.total), dec('0'))),
        firstNight: toAmount(
          priced.reduce((sum, stay) => sum.plus(stay.taxes[0]?.gross ?? '0'), dec('0')),
        ),
        nonRefundable: priced.some((stay) => stay.cancellation.kind === 'non_refundable'),
      })
    : null
  const deposits =
    byCompany || options.site || channel
      ? sitePay && options.site?.pay
        ? [{ amount: sitePay.amount, dueAt: options.site.pay.holdUntil }]
        : []
      : priced.flatMap((stay) => (stay.deposit ? [stay.deposit] : []))
  const sitePolicy = options.site?.pay?.policy(sitePay !== null) ?? null
  const termsFor = (stay: CreateInput['stays'][number], result: PricedStay) => {
    if (!sitePolicy || result.terms.cancellation.kind === 'non_refundable') {
      return { terms: result.terms, cancellation: result.cancellation }
    }
    const amounts = {
      arrival: stay.arrival,
      firstNightGross: result.taxes[0]?.gross ?? '0',
      total: result.totals.total,
    }
    return {
      terms: { ...result.terms, cancellation: sitePolicy },
      cancellation: cancellationTerms(sitePolicy, amounts, hotel),
    }
  }
  const stayTerms = input.stays.map((stay, index) => termsFor(stay, priced[index] as PricedStay))
  // A percentage is rounded once on the whole booking for the deposit but per room for the charge:
  // the last room takes the difference, so the two always match (decision 0056).
  const last = stayTerms.at(-1)
  if (
    sitePay &&
    sitePolicy?.kind === 'free_until' &&
    sitePolicy.penalty.kind === 'percent_of_stay' &&
    last
  ) {
    const rest = stayTerms
      .slice(0, -1)
      .reduce((s, t) => s.minus(t.cancellation.penalty), dec(sitePay.amount))
    last.cancellation = { ...last.cancellation, penalty: toAmount(rest) }
  }
  const guarantee = byCompany ? 'company' : deposits.length ? 'deposit' : 'none'
  const depositDue = deposits.length
    ? toAmount(deposits.reduce((sum, d) => sum.plus(d.amount), dec('0')))
    : null
  const depositDueAt = deposits.length
    ? new Date(Math.min(...deposits.map((d) => d.dueAt.getTime())))
    : null
  const quotedTotal = toAmount(priced.reduce((sum, stay) => sum.plus(stay.totals.total), dec('0')))
  const arrival = input.stays.map((stay) => stay.arrival).sort()[0] ?? ''
  const departure =
    input.stays
      .map((stay) => stay.departure)
      .sort()
      .at(-1) ?? ''
  await tx.insert(reservations).values({
    id: reservationId,
    ...scope,
    number,
    status: 'confirmed',
    source,
    guestId: guest.id,
    guarantee,
    corporateAccountId: corporate?.account.id ?? null,
    travelAgentId: agent?.agent.id ?? null,
    agentReference,
    // A snapshot: a later change to the agent doesn't rewrite this booking.
    agentCommissionPercent: agent?.agent.commissionPercent ?? null,
    depositDue,
    depositDueAt,
    quotedTotal,
    notes: input.notes || null,
    bookedByMemberId: personOf(access),
    bookedByName: access.userName,
    deviceId: access.deviceId,
    bookedAt,
    bookedOnBusinessDate: businessDate,
    arrival,
    departure,
    idempotencyKey: input.idempotencyKey,
    requestHash: hash,
    groupName: group?.name ?? null,
    masterFolio: group?.masterFolio ?? false,
    ...(channel
      ? {
          channelName: channel.name,
          channelReference: channel.reference,
          channelPaidBy: channel.paidBy,
          channelRevisionAt: channel.revisionAt,
          overbooked: over.length > 0,
        }
      : {}),
    blacklistedGuestBooked: blacklistReason !== null,
  })
  const events: AuditEvent[] = [...guest.events]
  const stayEvents: AuditEvent[] = []
  const storedStays = []
  for (const [index, stay] of input.stays.entries()) {
    const result = priced[index] as PricedStay
    const approval = approved[index] ?? null
    const stayId = stayIds[index] ?? newId()
    const discount = result.discount
    const { terms, cancellation } = stayTerms[index] ?? termsFor(stay, result)
    const broken = breaksFor(result.quote.breaks, input.source)[0]
    await tx.insert(stays).values({
      id: stayId,
      ...scope,
      reservationId,
      guestId: guest.id,
      // A group's rooms wait for their names; the contact stands in, never shown as the guest.
      nameToCome: group !== null,
      roomTypeId: stay.roomTypeId,
      ratePlanId: stay.ratePlanId,
      ratePlanVersion: result.quote.ratePlanVersion,
      arrival: stay.arrival,
      departure: stay.departure,
      adults: stay.adults,
      children: stay.children,
      status: 'confirmed',
      quoteHash: result.hash,
      terms: { ...terms, penaltyAmount: cancellation.penalty },
      cancellationDeadline: cancellation.kind === 'free_until' ? cancellation.deadline : null,
      quotedTotal: result.totals.total,
      // Stored half-up to 4 places as the record of the discount; limit checks and approvals round
      // the unrounded % up instead (percentOf, givenPercent), so a stored value never decides them.
      discountPercent: discount ? discount.percent.toDecimalPlaces(4).toString() : null,
      discountRate: discount?.input.kind === 'rate' ? discount.input.value : null,
      discountAmount: discount?.input.kind === 'amount' ? discount.input.value : null,
      discountReason: discount?.input.reason ?? null,
      discountReasonText: discount?.input.reasonText ?? null,
      discountNote: discount?.input.note ?? null,
      discountByMemberId: discount ? access.memberId : null,
      discountByName: discount ? access.userName : null,
      restrictionOverride:
        broken && stay.restrictionReason && !channel
          ? { kind: broken.kind, date: broken.date, reason: stay.restrictionReason }
          : null,
      roomId: stay.roomId ?? null,
      routing,
      billToAccountId,
    })
    await tx.insert(stayNights).values(
      result.nights.map((night) => ({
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
    const nights = result.nights.map((n) => ({
      date: n.date,
      planPrice: n.planPrice,
      soldPrice: n.soldPrice,
    }))
    storedStays.push({
      stayId,
      roomTypeId: stay.roomTypeId,
      roomTypeName: result.quote.roomTypeName,
      ratePlanId: stay.ratePlanId,
      planName: result.quote.planName,
      ratePlanVersion: result.quote.ratePlanVersion,
      arrival: stay.arrival,
      departure: stay.departure,
      adults: stay.adults,
      children: stay.children,
      nights,
      quoteHash: result.hash,
    })
    const at = {
      entityType: 'reservation',
      entityId: reservationId,
      propertyId: hotel.id,
      businessDate,
    }
    if (discount) {
      stayEvents.push({
        action: 'stay.discount_applied',
        ...at,
        approverMemberId: approval?.approverMemberId ?? null,
        reason: discount.input.reasonText || DISCOUNT_REASON_LABELS[discount.input.reason],
        after: {
          stayId,
          reservationNumber: number,
          guestName: guest.name,
          roomTypeName: result.quote.roomTypeName,
          planName: result.quote.planName,
          nights,
          percent: discount.percent.toDecimalPlaces(4).toString(),
          kind: discount.input.kind,
          amountOff: discount.input.kind === 'amount' ? discount.input.value : null,
          // Brick 15: the room price under the plan's on the nights as booked, so the Discounts
          // report reads it as it was, whatever later changes do to the stay.
          belowPlan: toAmount(
            result.nights.reduce(
              (sum, n) => sum.plus(dec(n.planPrice).minus(n.soldPrice).clampedTo(0, Infinity)),
              dec('0'),
            ),
          ),
          limit: access.rules['stay.rate_override'].limit,
          discountReason: discount.input.reason,
          note: discount.input.note ?? null,
          approverMemberId: approval?.approverMemberId ?? null,
          ...(approval
            ? {
                approvalId: approval.id,
                approverName: approval.approverName,
                approverLimit: approval.approverLimit,
                approvalMethod: approval.method,
                approvalDevice: approval.deviceName,
              }
            : {}),
          exception: 'discount',
          liveProperty: hotel.liveSince !== null,
        },
      })
    }
    const room = stay.roomId ? picked.get(stay.roomId) : undefined
    if (room) {
      stayEvents.push({
        action: 'stay.room_assigned',
        ...at,
        before: { room: null },
        after: {
          stayId,
          reservationNumber: number,
          guestName: guest.name,
          arrival: stay.arrival,
          departure: stay.departure,
          room: { id: room.id, number: room.number, roomTypeName: room.roomTypeName },
          source: 'booking',
        },
      })
    }
    if (broken && stay.restrictionReason && !channel) {
      stayEvents.push({
        action: 'stay.restriction_overridden',
        ...at,
        reason: stay.restrictionReason,
        after: {
          stayId,
          reservationNumber: number,
          kind: broken.kind,
          date: broken.date,
          planName: result.quote.planName,
          message: broken.message,
        },
      })
    }
  }
  await addBooked(tx, scope, wanted)
  // A group's master folio, on its first stay (decision 0038), made now so deposits have a home.
  if (group?.masterFolio) {
    const first = [...stayIds].sort()[0] ?? ''
    await tx.insert(folios).values({
      ...scope,
      reservationId,
      stayId: first,
      letter: 'M',
      number: `${number}-M`,
      payerName: billToAccountId && billing ? billing.name : group.name,
      corporateAccountId: billToAccountId,
    })
  }

  // Step 9: the audit events, in the same transaction.
  events.push({
    action: 'reservation.created',
    entityType: 'reservation',
    entityId: reservationId,
    propertyId: hotel.id,
    businessDate,
    after: {
      number,
      status: 'confirmed',
      source,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      guarantee,
      corporateAccountId: corporate?.account.id ?? null,
      ...(corporate
        ? {
            corporateAccount: {
              number: formatAccountNumber(corporate.account.number),
              name: corporate.account.name,
            },
            routing,
          }
        : {}),
      ...(agentAccount
        ? {
            billsToAccount: {
              id: agentAccount.id,
              number: formatAccountNumber(agentAccount.number),
              name: agentAccount.name,
            },
            routing,
          }
        : {}),
      ...(agent
        ? {
            travelAgent: {
              id: agent.agent.id,
              name: agent.agent.name,
              reference: agentReference,
              commissionPercent: agent.agent.commissionPercent,
            },
          }
        : {}),
      guestId: guest.id,
      guestName: guest.name,
      ...(group
        ? { group: { name: group.name, rooms: input.stays.length, masterFolio: group.masterFolio } }
        : {}),
      depositDue: depositDue ? { amount: depositDue, dueAt: depositDueAt?.toISOString() } : null,
      quotedTotal,
      idempotencyKey: input.idempotencyKey,
      stays: storedStays,
      liveProperty: hotel.liveSince !== null,
      ...(options.site ? { channel: 'Booking site', clientIpHash: options.site.clientIpHash } : {}),
      ...(channel
        ? {
            channel: channel.name,
            reference: channel.reference,
            revisionId: channel.revisionId,
            paidBy: channel.paidBy,
          }
        : {}),
      ...(options.payLater
        ? { paid: false, payLaterReason: options.payLater.reason, exception: 'walk_in_unpaid' }
        : {}),
      // Never refused (the guest was told yes): the owner's daily report lists it instead.
      ...(blacklistReason !== null
        ? { blacklistedGuest: true, exception: 'blacklisted_guest_booked', blacklistReason }
        : {}),
    },
    ...(options.payLater ? { reason: options.payLater.reason } : {}),
  })
  if (over.length > 0) {
    events.push(
      overbookedEvent(hotel, { id: reservationId, number }, over, {
        channel: channel?.name ?? null,
        reference: channel?.reference ?? null,
        guestName: guest.name,
      }),
    )
  }
  await recordAuditMany(tx, access, [...events, ...stayEvents])
  if (blacklistReason !== null) {
    await notifyInEvent(tx, {
      organizationId: access.organizationId,
      propertyId: hotel.id,
      eventKey: `blacklisted-booked:${reservationId}`,
      subject: {
        kind: 'blacklisted_guest_booked',
        reservationId,
        number,
        guestName: guest.name,
        arrival,
        departure,
        reason: blacklistReason,
      },
    })
  }
  if (input.conversationId) {
    await linkBookingToChat(tx, access, {
      conversationId: input.conversationId,
      propertyId: hotel.id,
      source,
      reservationId,
      number,
      guestId: guest.id,
    })
  }
  // Stage 4 brick 3: the guest's confirmation, queued with the booking when the hotel has it on. An
  // import's and a walk-in's (already at the desk) aren't sent; a site booking awaiting payment
  // gets it when the payment lands (booking-site/paid.ts), and any other site booking once its
  // site row (with the booker's own contact) is written (booking-site/confirm.ts).
  // An OTA's guest hears from the OTA (messages to them are out of brick 5).
  if (input.source !== 'imported' && input.source !== 'walk_in' && !options.site && !channel) {
    await queueMessages(tx, { reservationId, kind: 'confirmation' })
  }
  return {
    id: reservationId,
    number,
    sitePay,
    over,
    ...(guest.kept?.length ? { contactKept: guest.kept } : {}),
  }
}

// A guest booked from a chat (kind 'chat') gets the conversation's number, which the device
// never has in full (fix brief D45); a number typed in the sheet is sent as a new guest instead.
async function chatGuestOf(
  tx: Tx,
  access: Access,
  input: {
    guest: CreateInput['guest']
    conversationId?: string | undefined
  },
  propertyId: string,
): Promise<GuestChoice> {
  if (input.guest.kind !== 'chat') return input.guest as GuestChoice
  const phone = input.conversationId
    ? await chatGuestPhone(tx, access, { conversationId: input.conversationId, propertyId })
    : null
  const fields = { ...input.guest.fields, ...(phone ? { phone } : {}) }
  if (!fields.phone && !fields.email) {
    throw new ORPCError('BAD_REQUEST', { message: CONTACT_MESSAGE, data: { field: 'phone' } })
  }
  return { kind: 'new', fields }
}

export async function createReservation(
  db: Database,
  access: Access,
  input: CreateReservationInput | CreateInput,
  options: BookOptions = {},
): Promise<Booked> {
  requireReservationManage(access)
  const parsed = createReservationSchema.parse(input)
  // Decision 0053: a deposit due at booking is taken with the booking, or nothing is booked.
  return bookWith(db, access, parsed, options, (tx, booked) =>
    payAtBooking(tx, access, booked.id, parsed.payment),
  )
}

// One booking in its own transaction, with a twin's or a room clash's error answered as the
// booking sheet expects. Groups (brick 14) come through here too, past the 10-stay form limit.
export async function bookWith(
  db: Database,
  access: Access,
  parsed: CreateInput,
  options: BookOptions = {},
  then?: (tx: Tx, booked: Booked) => Promise<void>,
): Promise<Booked> {
  try {
    return await db.transaction(async (tx) => {
      const booked = await bookInTx(tx, access, parsed, options)
      if (then) await then(tx, booked)
      return booked
    })
  } catch (error) {
    // A twin that slipped past the key lock (another API process): return what the first made.
    if (
      isUniqueViolation(error) &&
      violatedConstraint(error) === 'reservations_organization_id_idempotency_key_unique'
    ) {
      const existing = await existingBooking(db, access, parsed.idempotencyKey)
      if (existing) return replay(existing, requestHash(parsed))
      throw keyUsedElsewhere()
    }
    // Two bookings with one agent's reference raced past the check: name the one that won.
    if (
      isUniqueViolation(error) &&
      violatedConstraint(error) === 'reservations_agent_reference_unique' &&
      parsed.travelAgentId &&
      parsed.agentReference
    ) {
      // The same lookup as before booking, which skips cancelled and no-show bookings as the
      // index does; it throws naming the booking that won.
      await requireReferenceFree(
        db,
        { organizationId: access.organizationId, propertyId: parsed.propertyId },
        parsed.travelAgentId,
        parsed.agentReference,
      )
    }
    // The room's exclusion constraint caught what its lock should have.
    const picked = parsed.stays.find((stay) => stay.roomId)
    if (isExclusionViolation(error) && picked?.roomId) {
      const [room] = await db
        .select({ id: rooms.id, number: rooms.number })
        .from(rooms)
        .where(eq(rooms.id, picked.roomId))
      if (room) throw cellRoomTaken(room, picked.arrival)
    }
    throw error
  }
}
