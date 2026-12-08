// The check commands (spec: docs/specs/stage-3-take-orders.md): open a check on a table, add lines,
// change covers, Send, and remove a line not sent yet. Each comes from a tablet's outbox (online
// too) with ids the tablet made, so a resend is applied once: the check's id, each line's id, and
// every Send's key (pos_check_sends). Each runs in one transaction under the hotel's share lock (its
// business date can't roll meanwhile) and the check's row lock, re-checks everything (permission,
// outlet, table, items, options) and prices every line from the menu now with the decimal helpers.
import {
  type AddLinesInput,
  addLinesInputSchema,
  linePrice,
  type OpenCheckInput,
  openCheckInputSchema,
  POS_MAX_LINES,
  POS_MAX_OPEN_CHECKS_PER_TABLE,
  type PosCheck,
  type SendInput,
  type SetCoversInput,
  sendInputSchema,
  setCoversInputSchema,
  VOID_UNSENT_LABELS,
  type VoidUnsentInput,
  voidUnsentInputSchema,
} from '@vento/shared'
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { payments } from '../db/schema/folios.ts'
import {
  posCheckLineModifiers,
  posCheckLines,
  posCheckSends,
  posChecks,
  posCounters,
  posItemPrices,
  posItems,
  posModifierGroups,
  posModifierOptions,
  posOutlets,
  posStations,
  posTables,
  posTickets,
} from '../db/schema/pos.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { rooms } from '../db/schema/rooms.ts'
import { type BookingHotel, holdBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  checkClosed,
  checkFull,
  checkHasPayments,
  checkNotFound,
  choiceProblem,
  idReused,
  lineNotFound,
  lineSent,
  notFound,
  notSoldHere,
  requireOrder,
  requireVoidUnsent,
  roomCheckedOut,
  roomNotInHouse,
  type Scope,
  tableFull,
} from './context.ts'
import { checkView } from './floor.ts'

type Db = Pick<Database, 'transaction'>
type CheckRow = typeof posChecks.$inferSelect

// A tablet clock running ahead can't date an order in the future, nor more than a day back.
const SKEW_MS = 5 * 60 * 1000
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export function happenedAt(sent: string, now = new Date()): Date {
  const at = new Date(sent)
  const off = at.getTime() > now.getTime() + SKEW_MS || at.getTime() < now.getTime() - MAX_AGE_MS
  return off ? now : at
}

const lockOn = (tx: Tx, key: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)

// The hotel's next check or ticket number, under its counter row's lock.
export async function takeNumber(tx: Tx, scope: Scope, which: 'check' | 'ticket'): Promise<number> {
  const column = which === 'check' ? posCounters.nextCheck : posCounters.nextTicket
  const key = which === 'check' ? 'nextCheck' : 'nextTicket'
  const [row] = await tx
    .insert(posCounters)
    .values({ ...scope, [key]: 2 })
    .onConflictDoUpdate({
      target: posCounters.propertyId,
      set: { [key]: sql`${column} + 1`, updatedAt: new Date() },
    })
    .returning({ next: column })
  return (row?.next ?? 2) - 1
}

const audit = (
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  check: Pick<CheckRow, 'id'>,
  action: string,
  event: { before?: unknown; after?: unknown; reason?: string | null },
) =>
  recordAudit(tx, access, {
    action: `pos_check.${action}`,
    entityType: 'pos_check',
    entityId: check.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    ...event,
  })

// The hotel FOR SHARE, then the check FOR UPDATE: every command on one check waits its turn.
export async function holdCheck(tx: Tx, access: Access, propertyId: string, checkId: string) {
  const hotel = await holdBookingHotel(tx, access, propertyId)
  const scope = { organizationId: access.organizationId, propertyId: hotel.id }
  const [check] = await tx
    .select()
    .from(posChecks)
    .where(
      and(
        eq(posChecks.id, checkId),
        eq(posChecks.organizationId, scope.organizationId),
        eq(posChecks.propertyId, scope.propertyId),
      ),
    )
    .for('update')
  if (!check) throw checkNotFound()
  return { hotel, scope, check }
}

// A check being changed (lines added or removed, a comp): refused once paid or merged or with a
// payment on it; a billed one goes back to open, to be billed again.
export async function holdEditableCheck(
  tx: Tx,
  access: Access,
  propertyId: string,
  checkId: string,
) {
  const held = await holdCheck(tx, access, propertyId, checkId)
  const { check } = held
  if (check.status === 'paid' || check.status === 'merged' || check.status === 'posted_to_room')
    throw checkClosed()
  if (check.status === 'billed') {
    const [paid] = await tx
      .select({ n: count() })
      .from(payments)
      .where(eq(payments.posCheckId, check.id))
    if ((paid?.n ?? 0) > 0) throw checkHasPayments()
    await tx
      .update(posChecks)
      .set({ status: 'open', taxes: null, billedAt: null, billCopies: 0 })
      .where(eq(posChecks.id, check.id))
    await audit(tx, access, held.hotel, check, 'reopened_by_change', {
      before: { status: 'billed' },
      after: { status: 'open', number: check.number },
    })
    return { ...held, check: { ...check, status: 'open', taxes: null } }
  }
  return held
}

export async function openCheck(db: Db, access: Access, input: OpenCheckInput): Promise<PosCheck> {
  requireOrder(access)
  const ask = openCheckInputSchema.parse(input)
  return db.transaction(async (tx) => {
    // Two sends of one check wait for each other, so the second finds the first.
    await lockOn(tx, `pos-check:${access.organizationId}:${ask.id}`)
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const scope = { organizationId: access.organizationId, propertyId: hotel.id }
    const [existing] = await tx
      .select({
        organizationId: posChecks.organizationId,
        propertyId: posChecks.propertyId,
        tableId: posChecks.tableId,
        outletId: posChecks.outletId,
        roomId: posChecks.roomId,
        roomStayId: posChecks.roomStayId,
      })
      .from(posChecks)
      .where(eq(posChecks.id, ask.id))
    if (existing) {
      if (existing.organizationId !== scope.organizationId || existing.propertyId !== hotel.id) {
        throw idReused()
      }
      if (existing.outletId !== ask.outletId) throw idReused()
      if ((existing.tableId ?? undefined) !== ask.tableId) throw idReused()
      if ((existing.roomId ?? undefined) !== ask.room?.roomId) throw idReused()
      if ((existing.roomStayId ?? undefined) !== ask.room?.stayId) throw idReused()
      return checkView(tx, scope, ask.id)
    }
    const place = ask.room
      ? await roomPlace(tx, scope, ask.outletId, ask.room)
      : await tablePlace(tx, scope, ask.outletId, ask.tableId ?? '')
    const number = await takeNumber(tx, scope, 'check')
    await tx.insert(posChecks).values({
      id: ask.id,
      ...scope,
      outletId: ask.outletId,
      ...place.columns,
      number,
      covers: ask.covers,
      serverMemberId: access.memberId,
      serverName: access.userName,
      businessDate: hotel.businessDate,
      openedAt: happenedAt(ask.occurredAt),
      openedByDeviceId: access.deviceId,
    })
    await audit(tx, access, hotel, { id: ask.id }, 'opened', {
      after: {
        outletId: ask.outletId,
        outlet: place.outletName,
        ...place.audit,
        covers: ask.covers,
        number,
      },
    })
    return checkView(tx, scope, ask.id)
  })
}

// A live table of a restaurant or bar of this hotel, under the open-checks limit.
async function tablePlace(tx: Tx, scope: Scope, outletId: string, tableId: string) {
  const [table] = await tx
    .select({ id: posTables.id, name: posTables.name, outletName: posOutlets.name })
    .from(posTables)
    .innerJoin(posOutlets, eq(posOutlets.id, posTables.outletId))
    .where(
      and(
        eq(posTables.id, tableId),
        eq(posTables.outletId, outletId),
        eq(posTables.organizationId, scope.organizationId),
        eq(posTables.propertyId, scope.propertyId),
        isNull(posTables.archivedAt),
        isNull(posOutlets.archivedAt),
        ne(posOutlets.kind, 'room_service'),
      ),
    )
  if (!table) throw notFound('table')
  const [open] = await tx
    .select({ n: count() })
    .from(posChecks)
    .where(and(eq(posChecks.tableId, table.id), inArray(posChecks.status, ['open', 'billed'])))
  if ((open?.n ?? 0) >= POS_MAX_OPEN_CHECKS_PER_TABLE) throw tableFull()
  return {
    outletName: table.outletName,
    columns: { tableId: table.id },
    audit: { tableId: table.id, table: table.name },
  }
}

// Room service (brick 6b): a live room-service outlet of this hotel, and a guest still checked in
// in the room the tablet named, in the stay it saw there. Re-checked when an offline order syncs.
async function roomPlace(
  tx: Tx,
  scope: Scope,
  outletId: string,
  ask: { roomId: string; stayId: string },
) {
  const [outlet] = await tx
    .select({ name: posOutlets.name })
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.id, outletId),
        eq(posOutlets.organizationId, scope.organizationId),
        eq(posOutlets.propertyId, scope.propertyId),
        eq(posOutlets.kind, 'room_service'),
        isNull(posOutlets.archivedAt),
      ),
    )
  if (!outlet) throw notFound('outlet')
  const [room] = await tx
    .select({ id: rooms.id, number: rooms.number })
    .from(rooms)
    .where(
      and(
        eq(rooms.id, ask.roomId),
        eq(rooms.organizationId, scope.organizationId),
        eq(rooms.propertyId, scope.propertyId),
      ),
    )
  if (!room) throw notFound('room')
  const [stay] = await tx
    .select({
      id: stays.id,
      nameToCome: stays.nameToCome,
      title: guests.title,
      firstName: guests.firstName,
      lastName: guests.lastName,
    })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.id, ask.stayId),
        eq(stays.organizationId, scope.organizationId),
        eq(stays.propertyId, scope.propertyId),
        eq(stays.roomId, room.id),
        eq(stays.status, 'checked_in'),
      ),
    )
  if (!stay || stay.nameToCome) throw roomNotInHouse(room.number)
  const guestName = `${stay.title ? `${stay.title} ` : ''}${stay.firstName} ${stay.lastName}`
  return {
    outletName: outlet.name,
    columns: {
      roomId: room.id,
      roomStayId: stay.id,
      roomNumber: room.number,
      roomGuestName: guestName,
    },
    audit: { roomId: room.id, room: room.number, stayId: stay.id, guestName },
  }
}

type Ask = ReturnType<typeof addLinesInputSchema.parse>

// Every line priced from the menu now: the item at the check's outlet plus each chosen option.
async function priceLines(tx: Tx, scope: Scope, check: CheckRow, lines: Ask['lines']) {
  const itemIds = [...new Set(lines.map((line) => line.itemId))]
  const [outlet] = await tx
    .select({ name: posOutlets.name })
    .from(posOutlets)
    .where(eq(posOutlets.id, check.outletId))
  const items = await tx
    .select()
    .from(posItems)
    .where(
      and(
        inArray(posItems.id, itemIds),
        eq(posItems.organizationId, scope.organizationId),
        eq(posItems.propertyId, scope.propertyId),
      ),
    )
  const prices = await tx
    .select({ itemId: posItemPrices.itemId, price: posItemPrices.price })
    .from(posItemPrices)
    .where(
      and(
        inArray(posItemPrices.itemId, itemIds),
        eq(posItemPrices.outletId, check.outletId),
        eq(posItemPrices.propertyId, scope.propertyId),
      ),
    )
  const groups = await tx
    .select()
    .from(posModifierGroups)
    .where(
      and(
        inArray(posModifierGroups.itemId, itemIds),
        eq(posModifierGroups.propertyId, scope.propertyId),
        isNull(posModifierGroups.archivedAt),
      ),
    )
    .orderBy(asc(posModifierGroups.position))
  const options =
    groups.length === 0
      ? []
      : await tx
          .select()
          .from(posModifierOptions)
          .where(
            and(
              inArray(
                posModifierOptions.groupId,
                groups.map((group) => group.id),
              ),
              eq(posModifierOptions.propertyId, scope.propertyId),
              isNull(posModifierOptions.archivedAt),
            ),
          )
          .orderBy(asc(posModifierOptions.position))
  return lines.map((line) => {
    const item = items.find((row) => row.id === line.itemId)
    if (!item) throw notFound('item')
    if (item.archivedAt) throw notSoldHere(item.name, outlet?.name ?? 'this outlet')
    const price = prices.find((row) => row.itemId === item.id)
    if (!price) throw notSoldHere(item.name, outlet?.name ?? 'this outlet')
    const own = groups.filter((group) => group.itemId === item.id)
    const chosen = line.optionIds.map((optionId) => {
      const option = options.find((row) => row.id === optionId)
      const group = option && own.find((row) => row.id === option.groupId)
      if (!option || !group) throw choiceProblem(`That choice isn't on ${item.name}. Refresh.`)
      return { option, group }
    })
    for (const group of own) {
      const picked = chosen.filter((choice) => choice.group.id === group.id).length
      if (group.rule === 'one_required' && picked === 0) {
        throw choiceProblem(`Pick a ${group.name.toLowerCase()} for ${item.name}.`)
      }
      if (group.rule !== 'any' && picked > 1) {
        throw choiceProblem(`Pick one ${group.name.toLowerCase()} for ${item.name}.`)
      }
    }
    // In the item's group order, as the kitchen reads them.
    const ordered = [...chosen].sort(
      (a, b) =>
        a.group.position - b.group.position ||
        a.option.position - b.option.position ||
        a.option.id.localeCompare(b.option.id),
    )
    return {
      line,
      item,
      modifiers: ordered,
      ...linePrice(
        price.price,
        ordered.map((choice) => choice.option.price),
        line.quantity,
      ),
    }
  })
}

export async function addLines(db: Db, access: Access, input: AddLinesInput): Promise<PosCheck> {
  requireOrder(access)
  const ask = addLinesInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdEditableCheck(tx, access, ask.propertyId, ask.checkId)
    const ids = ask.lines.map((line) => line.id)
    const seen = await tx
      .select({ id: posCheckLines.id, checkId: posCheckLines.checkId })
      .from(posCheckLines)
      .where(inArray(posCheckLines.id, ids))
    if (seen.length > 0) {
      // A resend of lines already saved returns the check; anything else is a reused id.
      if (seen.length === ids.length && seen.every((line) => line.checkId === check.id)) {
        return checkView(tx, scope, check.id)
      }
      throw idReused()
    }
    const [live] = await tx
      .select({ n: count() })
      .from(posCheckLines)
      .where(and(eq(posCheckLines.checkId, check.id), ne(posCheckLines.status, 'voided')))
    if ((live?.n ?? 0) + ask.lines.length > POS_MAX_LINES) throw checkFull()
    const priced = await priceLines(tx, scope, check, ask.lines)
    const at = happenedAt(ask.occurredAt)
    for (const [index, entry] of priced.entries()) {
      await tx.insert(posCheckLines).values({
        id: entry.line.id,
        ...scope,
        checkId: check.id,
        seat: entry.line.seat,
        itemId: entry.item.id,
        name: entry.item.name,
        stationId: entry.item.stationId,
        quantity: entry.line.quantity,
        unitPrice: entry.unitPrice,
        lineTotal: entry.lineTotal,
        note: entry.line.note,
        addedByMemberId: access.memberId,
        addedByName: access.userName,
        // A millisecond apart, so lines added together keep their order.
        addedAt: new Date(at.getTime() + index),
        deviceId: access.deviceId,
      })
      if (entry.modifiers.length) {
        await tx.insert(posCheckLineModifiers).values(
          entry.modifiers.map((choice, position) => ({
            ...scope,
            lineId: entry.line.id,
            optionId: choice.option.id,
            groupName: choice.group.name,
            name: choice.option.name,
            price: choice.option.price,
            position,
          })),
        )
      }
    }
    await audit(tx, access, hotel, check, 'lines_added', {
      after: {
        number: check.number,
        lines: priced.map((entry) => ({
          id: entry.line.id,
          name: entry.item.name,
          seat: entry.line.seat,
          quantity: entry.line.quantity,
          unitPrice: entry.unitPrice,
          lineTotal: entry.lineTotal,
          note: entry.line.note,
          modifiers: entry.modifiers.map((choice) => ({
            name: choice.option.name,
            price: choice.option.price,
          })),
        })),
      },
    })
    return checkView(tx, scope, check.id)
  })
}

export async function setCovers(db: Db, access: Access, input: SetCoversInput): Promise<PosCheck> {
  requireOrder(access)
  const ask = setCoversInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    if (check.covers !== ask.covers) {
      await tx.update(posChecks).set({ covers: ask.covers }).where(eq(posChecks.id, check.id))
      await audit(tx, access, hotel, check, 'covers_changed', {
        before: { covers: check.covers },
        after: { covers: ask.covers, number: check.number },
      })
    }
    return checkView(tx, scope, check.id)
  })
}

// Send: every new line goes, one ticket per station with the hotel's next ticket number. A line
// takes its item's station now and keeps it. The Send's key is recorded (pos_check_sends) whatever
// it found, so a replay of it is always a no-op; sending with nothing new does nothing.
export async function send(db: Db, access: Access, input: SendInput): Promise<PosCheck> {
  requireOrder(access)
  const ask = sendInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    // Every Send's key is recorded, even one with nothing new, so a replay never sends later lines.
    const [done] = await tx
      .select({ lines: posCheckSends.lines })
      .from(posCheckSends)
      .where(
        and(eq(posCheckSends.checkId, check.id), eq(posCheckSends.sendKey, ask.idempotencyKey)),
      )
    if (done) return checkView(tx, scope, check.id)
    // Room service (brick 6b): nothing goes to the kitchen for a guest who has left the room.
    if (check.roomStayId) {
      const [stay] = await tx
        .select({ id: stays.id })
        .from(stays)
        .where(
          and(
            eq(stays.id, check.roomStayId),
            eq(stays.organizationId, scope.organizationId),
            eq(stays.propertyId, scope.propertyId),
            eq(stays.status, 'checked_in'),
            check.roomId ? eq(stays.roomId, check.roomId) : undefined,
          ),
        )
      if (!stay) throw roomCheckedOut(check.roomNumber ?? '')
    }
    const lines = await tx
      .select({
        id: posCheckLines.id,
        name: posCheckLines.name,
        seat: posCheckLines.seat,
        quantity: posCheckLines.quantity,
        note: posCheckLines.note,
        stationId: posItems.stationId,
        stationName: posStations.name,
      })
      .from(posCheckLines)
      .innerJoin(posItems, eq(posItems.id, posCheckLines.itemId))
      .innerJoin(posStations, eq(posStations.id, posItems.stationId))
      .where(and(eq(posCheckLines.checkId, check.id), eq(posCheckLines.status, 'new')))
      .orderBy(asc(posCheckLines.addedAt), asc(posCheckLines.id))
    await tx.insert(posCheckSends).values({
      ...scope,
      checkId: check.id,
      sendKey: ask.idempotencyKey,
      lines: lines.length,
    })
    if (lines.length === 0) return checkView(tx, scope, check.id)
    const sentAt = happenedAt(ask.occurredAt)
    const stations = [...new Set(lines.map((line) => line.stationId))]
    const tickets = []
    for (const stationId of stations) {
      const own = lines.filter((line) => line.stationId === stationId)
      const number = await takeNumber(tx, scope, 'ticket')
      const [ticket] = await tx
        .insert(posTickets)
        .values({
          ...scope,
          checkId: check.id,
          stationId,
          number,
          sendKey: ask.idempotencyKey,
          sentAt,
          sentByMemberId: access.memberId,
          sentByName: access.userName,
          deviceId: access.deviceId,
        })
        .returning({ id: posTickets.id })
      if (!ticket) throw new Error('ticket not saved')
      await tx
        .update(posCheckLines)
        .set({ status: 'sent', sentAt, ticketId: ticket.id, stationId })
        .where(
          inArray(
            posCheckLines.id,
            own.map((line) => line.id),
          ),
        )
      tickets.push({
        id: ticket.id,
        number,
        station: own[0]?.stationName ?? '',
        lines: own.map(({ id, name, seat, quantity, note }) => ({
          id,
          name,
          seat,
          quantity,
          note,
        })),
      })
    }
    await audit(tx, access, hotel, check, 'sent', {
      after: { number: check.number, sentAt: sentAt.toISOString(), tickets },
    })
    return checkView(tx, scope, check.id)
  })
}

// Remove a line not sent yet, with a reason. Kept in the record; not an exception.
export async function voidUnsent(
  db: Db,
  access: Access,
  input: VoidUnsentInput,
): Promise<PosCheck> {
  requireVoidUnsent(access)
  const ask = voidUnsentInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, scope, check } = await holdEditableCheck(tx, access, ask.propertyId, ask.checkId)
    const [line] = await tx
      .select()
      .from(posCheckLines)
      .where(and(eq(posCheckLines.id, ask.lineId), eq(posCheckLines.checkId, check.id)))
    if (!line) throw lineNotFound()
    if (line.status === 'voided') return checkView(tx, scope, check.id)
    if (line.status === 'sent') throw lineSent()
    const reason = VOID_UNSENT_LABELS[ask.reason]
    await tx
      .update(posCheckLines)
      .set({
        status: 'voided',
        voidReason: ask.reason,
        voidNote: ask.note ?? null,
        voidedAt: happenedAt(ask.occurredAt),
        voidedByMemberId: access.memberId,
      })
      .where(eq(posCheckLines.id, line.id))
    await audit(tx, access, hotel, check, 'line_voided', {
      reason: ask.note ? `${reason}: ${ask.note}` : reason,
      before: {
        lineId: line.id,
        name: line.name,
        seat: line.seat,
        quantity: line.quantity,
        lineTotal: line.lineTotal,
        status: line.status,
      },
      after: { lineId: line.id, status: 'voided', number: check.number },
    })
    return checkView(tx, scope, check.id)
  })
}
