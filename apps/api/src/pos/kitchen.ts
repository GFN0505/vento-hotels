// Kitchen display and tickets (Stage 3 brick 3, spec: docs/specs/stage-3-kitchen-display.md, plan
// ⚑ 3). A kitchen display is a registered device (kind kitchen_display) that shows its stations'
// tickets with no PIN: the browser's device cookie is the only key, and every procedure here finds
// the device from it, so a display only ever sees its own hotel's stations. Bump and prints are
// audited with the device as the actor. The sending tablet's offline print (`print.ticket`) is a
// normal PIN-session command through the outbox.
import { ORPCError } from '@orpc/server'
import {
  displayPrintedInputSchema,
  KDS_MAX_TICKETS,
  type KitchenBoard,
  type PrintTicketInput,
  printTicketInputSchema,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { recordAudit, recordSystemAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import {
  kitchenDisplayStations,
  posCheckLineModifiers,
  posCheckLines,
  posChecks,
  posOutlets,
  posStations,
  posTables,
  posTickets,
} from '../db/schema/pos.ts'
import { devices, properties } from '../db/schema/tenancy.ts'
import { deviceBySecret, deviceSecretFrom } from '../devices/service.ts'
import type { Access } from '../tenancy/access.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { happenedAt, holdCheck } from './checks.ts'
import { requireOrder } from './context.ts'

type Db = Pick<Database, 'select' | 'update' | 'transaction'>
type Display = {
  id: string
  organizationId: string
  propertyId: string
  name: string
  hotel: string
  timeZone: string
  businessDate: string
  printsTickets: boolean
}

const sentBy = alias(devices, 'sent_by_device')

const notDisplay = () =>
  new ORPCError('FORBIDDEN', {
    message: "This browser isn't a kitchen display. Register it in Settings › Devices.",
    data: { code: 'NOT_A_KITCHEN_DISPLAY' },
  })

// The kitchen display behind this request's cookie, or why there isn't one.
async function findDisplay(
  db: Pick<Database, 'select'>,
  headers: Headers,
  allFeatures: boolean,
): Promise<Display | Exclude<KitchenBoard, { status: 'ready' }>> {
  const device = await deviceBySecret(db, deviceSecretFrom(headers))
  if (!device) return { status: 'unregistered' }
  if (device.revokedAt || device.propertyArchivedAt) return { status: 'revoked' }
  if (device.kind !== 'kitchen_display') return { status: 'not_display', name: device.name }
  const features = await loadFeatures(db, device.organizationId, allFeatures)
  if (!features.includes('restaurant_pos')) return { status: 'off' }
  const [row] = await db
    .select({
      timeZone: properties.timeZone,
      businessDate: properties.businessDate,
      printsTickets: devices.printsTickets,
    })
    .from(devices)
    .innerJoin(properties, eq(properties.id, devices.propertyId))
    .where(eq(devices.id, device.id))
  if (!row) return { status: 'unregistered' }
  return {
    id: device.id,
    organizationId: device.organizationId,
    propertyId: device.propertyId,
    name: device.name,
    hotel: device.propertyName,
    ...row,
  }
}

async function requireDisplay(db: Db, headers: Headers, allFeatures: boolean) {
  const display = await findDisplay(db, headers, allFeatures)
  if ('status' in display) throw notDisplay()
  return display
}

// Who acted, for the audit: the display itself (nobody signs in on it).
const asDevice = (display: Display) => ({ deviceId: display.id, propertyId: display.propertyId })

// This display's tickets not bumped yet, oldest first, with their lines and choices.
export async function kitchenBoard(
  db: Db,
  headers: Headers,
  allFeatures = false,
): Promise<KitchenBoard> {
  const display = await findDisplay(db, headers, allFeatures)
  if ('status' in display) return display
  const [stations, rows] = await Promise.all([
    db
      .select({ name: posStations.name })
      .from(kitchenDisplayStations)
      .innerJoin(posStations, eq(posStations.id, kitchenDisplayStations.stationId))
      .where(eq(kitchenDisplayStations.deviceId, display.id))
      .orderBy(asc(posStations.name)),
    db
      .select({
        id: posTickets.id,
        number: posTickets.number,
        kind: posTickets.kind,
        station: posStations.name,
        outlet: posOutlets.name,
        // A room-service order (brick 6b) shows its room instead of a table.
        table: sql<string>`coalesce(${posTables.name}, ${posChecks.roomNumber}, '')`,
        room: posChecks.roomNumber,
        covers: posChecks.covers,
        checkNumber: posChecks.number,
        server: posTickets.sentByName,
        sentAt: posTickets.sentAt,
        device: sentBy.name,
        printedAt: posTickets.printedAt,
        printedOffline: posTickets.printedOffline,
      })
      .from(posTickets)
      .innerJoin(
        kitchenDisplayStations,
        and(
          eq(kitchenDisplayStations.stationId, posTickets.stationId),
          eq(kitchenDisplayStations.deviceId, display.id),
        ),
      )
      .innerJoin(posStations, eq(posStations.id, posTickets.stationId))
      .innerJoin(posChecks, eq(posChecks.id, posTickets.checkId))
      .innerJoin(posOutlets, eq(posOutlets.id, posChecks.outletId))
      .leftJoin(posTables, eq(posTables.id, posChecks.tableId))
      .leftJoin(sentBy, eq(sentBy.id, posTickets.deviceId))
      .where(
        and(
          eq(posTickets.organizationId, display.organizationId),
          eq(posTickets.propertyId, display.propertyId),
          isNull(posTickets.bumpedAt),
        ),
      )
      .orderBy(asc(posTickets.sentAt), asc(posTickets.number))
      .limit(KDS_MAX_TICKETS),
  ])
  const lines = rows.length
    ? await db
        .select({
          id: posCheckLines.id,
          ticketId: posCheckLines.ticketId,
          voidTicketId: posCheckLines.voidTicketId,
          quantity: posCheckLines.quantity,
          name: posCheckLines.name,
          seat: posCheckLines.seat,
          note: posCheckLines.note,
        })
        .from(posCheckLines)
        .where(
          and(
            eq(posCheckLines.propertyId, display.propertyId),
            or(
              inArray(
                posCheckLines.ticketId,
                rows.map((row) => row.id),
              ),
              inArray(
                posCheckLines.voidTicketId,
                rows.map((row) => row.id),
              ),
            ),
          ),
        )
        .orderBy(asc(posCheckLines.addedAt), asc(posCheckLines.id))
    : []
  const choices = lines.length
    ? await db
        .select({ lineId: posCheckLineModifiers.lineId, name: posCheckLineModifiers.name })
        .from(posCheckLineModifiers)
        .where(
          and(
            eq(posCheckLineModifiers.propertyId, display.propertyId),
            inArray(
              posCheckLineModifiers.lineId,
              lines.map((line) => line.id),
            ),
          ),
        )
        .orderBy(asc(posCheckLineModifiers.position))
    : []
  return {
    status: 'ready',
    device: {
      name: display.name,
      hotel: display.hotel,
      timeZone: display.timeZone,
      stations: stations.map((station) => station.name),
      printsTickets: display.printsTickets,
    },
    now: new Date().toISOString(),
    tickets: rows.map((row) => ({
      ...row,
      // A VOID ticket lists the lines voided after send (brick 4).
      kind: row.kind === 'void' ? ('void' as const) : ('order' as const),
      sentAt: row.sentAt.toISOString(),
      printedAt: row.printedAt?.toISOString() ?? null,
      lines: lines
        .filter((line) =>
          row.kind === 'void' ? line.voidTicketId === row.id : line.ticketId === row.id,
        )
        .map(({ quantity, name, seat, note, id }) => ({
          quantity,
          name,
          seat,
          note,
          modifiers: choices.filter((choice) => choice.lineId === id).map((choice) => choice.name),
        })),
    })),
  }
}

// One of this display's tickets, locked for the change.
async function holdTicket(tx: Pick<Database, 'select'>, display: Display, ticketId: string) {
  const [ticket] = await tx
    .select({
      id: posTickets.id,
      number: posTickets.number,
      station: posStations.name,
      bumpedAt: posTickets.bumpedAt,
      printedAt: posTickets.printedAt,
    })
    .from(posTickets)
    .innerJoin(posStations, eq(posStations.id, posTickets.stationId))
    .innerJoin(
      kitchenDisplayStations,
      and(
        eq(kitchenDisplayStations.stationId, posTickets.stationId),
        eq(kitchenDisplayStations.deviceId, display.id),
      ),
    )
    .where(
      and(
        eq(posTickets.id, ticketId),
        eq(posTickets.organizationId, display.organizationId),
        eq(posTickets.propertyId, display.propertyId),
      ),
    )
    .for('update', { of: posTickets })
  return ticket
}

// Bump: the ticket leaves the display. A second Bump (two cooks, or a retry) changes nothing.
export async function bump(
  db: Db,
  headers: Headers,
  input: { ticketId: string },
  allFeatures = false,
): Promise<{ ok: true }> {
  const display = await requireDisplay(db, headers, allFeatures)
  await db.transaction(async (tx) => {
    const ticket = await holdTicket(tx, display, input.ticketId)
    if (!ticket) {
      throw new ORPCError('NOT_FOUND', {
        message: 'That ticket is no longer on this display.',
        data: { code: 'POS_TICKET_NOT_FOUND' },
      })
    }
    if (ticket.bumpedAt) return
    await tx
      .update(posTickets)
      .set({ bumpedAt: new Date(), bumpedByDeviceId: display.id })
      .where(eq(posTickets.id, ticket.id))
    await recordSystemAudit(
      tx,
      display.organizationId,
      {
        action: 'pos_ticket.bumped',
        entityType: 'pos_ticket',
        entityId: ticket.id,
        ...asDevice(display),
        after: { number: ticket.number, station: ticket.station },
        businessDate: display.businessDate,
      },
      display.name,
    )
  })
  return { ok: true }
}

// The display printed tickets on its own printer: as they arrived, or Print tapped (`explicit`).
export async function displayPrinted(
  db: Db,
  headers: Headers,
  input: { ticketIds: string[]; explicit?: boolean | undefined },
  allFeatures = false,
): Promise<{ ok: true }> {
  const display = await requireDisplay(db, headers, allFeatures)
  const ask = displayPrintedInputSchema.parse(input)
  await db.transaction(async (tx) => {
    for (const ticketId of new Set(ask.ticketIds)) {
      const ticket = await holdTicket(tx, display, ticketId)
      // A ticket already printed is a reprint only when someone tapped Print; an auto-print or a
      // retry of one writes nothing.
      if (!ticket || (ticket.printedAt && !ask.explicit)) continue
      if (!ticket.printedAt) {
        await tx
          .update(posTickets)
          .set({ printedAt: new Date() })
          .where(eq(posTickets.id, ticketId))
      }
      await recordSystemAudit(
        tx,
        display.organizationId,
        {
          action: 'pos_ticket.printed',
          entityType: 'pos_ticket',
          entityId: ticket.id,
          ...asDevice(display),
          after: {
            number: ticket.number,
            station: ticket.station,
            by: 'kitchen_display',
            copy: ticket.printedAt ? 'reprint' : 'original',
          },
          businessDate: display.businessDate,
        },
        display.name,
      )
    }
  })
  return { ok: true }
}

// "Print tickets as they arrive" on or off, from the display itself.
export async function setPrinting(
  db: Db,
  headers: Headers,
  input: { on: boolean },
  allFeatures = false,
): Promise<{ ok: true }> {
  const display = await requireDisplay(db, headers, allFeatures)
  if (display.printsTickets === input.on) return { ok: true }
  await db.transaction(async (tx) => {
    await tx.update(devices).set({ printsTickets: input.on }).where(eq(devices.id, display.id))
    await recordSystemAudit(
      tx,
      display.organizationId,
      {
        action: 'device.printing_changed',
        entityType: 'device',
        entityId: display.id,
        ...asDevice(display),
        before: { printsTickets: display.printsTickets },
        after: { printsTickets: input.on },
      },
      display.name,
    )
  })
  return { ok: true }
}

// `print.ticket`: the sending tablet printed a Send's tickets from its own data while offline. Once
// the Send has synced, its tickets are marked "Printed offline" for the display. A resend changes
// nothing; a Send that was refused or had nothing new leaves nothing to mark.
export async function printTicket(
  db: Db,
  access: Access,
  input: PrintTicketInput,
): Promise<{ tickets: number }> {
  requireOrder(access)
  const ask = printTicketInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const { hotel, check } = await holdCheck(tx, access, ask.propertyId, ask.checkId)
    const printedAt = happenedAt(ask.occurredAt)
    const changed = await tx
      .update(posTickets)
      .set({
        printedOffline: true,
        printedAt: sql`coalesce(${posTickets.printedAt}, ${printedAt.toISOString()}::timestamptz)`,
      })
      .where(
        and(
          eq(posTickets.checkId, check.id),
          eq(posTickets.propertyId, hotel.id),
          eq(posTickets.sendKey, ask.sendKey),
          eq(posTickets.printedOffline, false),
        ),
      )
      .returning({ id: posTickets.id, number: posTickets.number })
    for (const ticket of changed) {
      await recordAudit(tx, access, {
        action: 'pos_ticket.printed',
        entityType: 'pos_ticket',
        entityId: ticket.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        after: {
          number: ticket.number,
          checkNumber: check.number,
          by: 'tablet_offline',
          printedAt: printedAt.toISOString(),
        },
      })
    }
    return { tickets: changed.length }
  })
}
