// Kitchen display and tickets (Stage 3 brick 3, spec: docs/specs/stage-3-kitchen-display.md, plan
// ⚑ 3). A kitchen display is a registered device with its stations; it shows their tickets without a
// PIN and anyone at the pass can Bump one. A ticket prints at 80mm with no prices, from the display as
// it arrives or from the sending tablet while offline.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import type { PosCheckLine } from './pos-orders.ts'

// The display asks for its tickets this often, so a Send shows within 2 seconds.
export const KDS_POLL_MS = 1500
// A ticket older than these turns amber, then rose, on the display.
export const KDS_AMBER_MINUTES = 10
export const KDS_ROSE_MINUTES = 15
export const KDS_MAX_TICKETS = 60

export const kitchenTicketLineSchema = z.object({
  quantity: z.number().int(),
  name: z.string(),
  seat: z.number().int().nullable(),
  // "Fried plantain", "Extra pepper"
  modifiers: z.array(z.string()),
  note: z.string().nullable(),
})
export type KitchenTicketLine = z.infer<typeof kitchenTicketLineSchema>

export const kitchenTicketSchema = z.object({
  // null: printed on the tablet before Vento numbered it (offline).
  id: idSchema.nullable(),
  number: z.number().int().nullable(),
  // A VOID ticket (Stage 3 brick 4): the lines voided after they were sent.
  kind: z.enum(['order', 'void']).default('order'),
  station: z.string(),
  outlet: z.string(),
  // The table's name, or for a room-service order the room number (with `room` set too).
  table: z.string(),
  room: z.string().nullable().default(null),
  covers: z.number().int(),
  checkNumber: z.number().int().nullable(),
  server: z.string(),
  sentAt: z.iso.datetime(),
  device: z.string().nullable(),
  printedAt: z.iso.datetime().nullable(),
  printedOffline: z.boolean(),
  lines: z.array(kitchenTicketLineSchema),
})
export type KitchenTicket = z.infer<typeof kitchenTicketSchema>

export const kitchenBoardSchema = z.discriminatedUnion('status', [
  // Not a registered device, or not a kitchen display.
  z.object({ status: z.literal('unregistered') }),
  z.object({ status: z.literal('not_display'), name: z.string() }),
  z.object({ status: z.literal('revoked') }),
  z.object({ status: z.literal('off') }),
  z.object({
    status: z.literal('ready'),
    device: z.object({
      name: z.string(),
      hotel: z.string(),
      timeZone: z.string(),
      stations: z.array(z.string()),
      printsTickets: z.boolean(),
    }),
    // The server's clock, so timers don't depend on the display's.
    now: z.iso.datetime(),
    // Not bumped yet, oldest first.
    tickets: z.array(kitchenTicketSchema.extend({ id: idSchema, number: z.number().int() })),
  }),
])
export type KitchenBoard = z.infer<typeof kitchenBoardSchema>
export type BoardTicket = Extract<KitchenBoard, { status: 'ready' }>['tickets'][number]

export const bumpInputSchema = z.object({ ticketId: idSchema })
export const displayPrintedInputSchema = z.object({
  ticketIds: z.array(idSchema).min(1).max(KDS_MAX_TICKETS),
  // Print tapped on the ticket: a ticket printed before is recorded as a reprint.
  explicit: z.boolean().default(false),
})
export const setPrintingInputSchema = z.object({ on: z.boolean() })

// The sending tablet printed a Send's tickets from its own data while offline (`print.ticket`).
export const printTicketInputSchema = z.object({
  propertyId: idSchema,
  idempotencyKey: idSchema,
  occurredAt: z.iso.datetime(),
  checkId: idSchema,
  // The Send command's key: its tickets are found by it once it has synced.
  sendKey: idSchema,
})
export type PrintTicketInput = z.infer<typeof printTicketInputSchema>

// "Table 12", or "Room 502" for a room-service order (brick 6b).
export const ticketPlace = (ticket: Pick<KitchenTicket, 'table' | 'room'>) =>
  ticket.room ? `Room ${ticket.room}` : `Table ${ticket.table}`

// "4:05" or "16:05": minutes and seconds since the ticket was sent.
export function ticketTimer(sentAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(sentAt)) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function ticketAge(sentAt: string, now: number): 'fresh' | 'amber' | 'rose' {
  const minutes = (now - Date.parse(sentAt)) / 60_000
  if (minutes >= KDS_ROSE_MINUTES) return 'rose'
  return minutes >= KDS_AMBER_MINUTES ? 'amber' : 'fresh'
}

// The tablet's tickets for lines it is sending while offline, one per station, from its own copy of
// the check and the menu's stations.
export function offlineTickets(
  lines: readonly PosCheckLine[],
  stations: readonly { id: string; name: string }[],
  at: {
    outlet: string
    table: string
    room?: string | null
    covers: number
    checkNumber: number | null
    server: string
    sentAt: string
    device: string | null
  },
  kind: 'order' | 'void' = 'order',
): KitchenTicket[] {
  const order = [...new Set(lines.map((line) => line.stationId))]
  return order.map((stationId) => ({
    id: null,
    number: null,
    kind,
    station: stations.find((station) => station.id === stationId)?.name ?? 'Kitchen',
    ...at,
    room: at.room ?? null,
    printedAt: at.sentAt,
    printedOffline: true,
    lines: lines
      .filter((line) => line.stationId === stationId)
      .map((line) => ({
        quantity: line.quantity,
        name: line.name,
        seat: line.seat,
        modifiers: line.modifiers.map((modifier) => modifier.name),
        note: line.note,
      })),
  }))
}
