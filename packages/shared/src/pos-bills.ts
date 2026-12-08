// Bills, splits and payments (Stage 3 brick 5, spec: docs/specs/stage-3-bills-and-payments.md). A
// waiter bills a check (it prints the bill), splits it by seat or by moving items, or merges two;
// a cashier takes cash, POS terminal or transfer on her open shift. Every command carries ids the
// tablet made, so it works offline through the outbox and a resend is applied once.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { type PosCheck, posCheckSchema, posCommand } from './pos-orders.ts'

export const POS_MAX_SPLIT_PARTS = 9
export const POS_MAX_PAYMENT_LINES = 3

export const billInputSchema = z.object({ ...posCommand, checkId: idSchema })
export type BillInput = z.infer<typeof billInputSchema>

// Each part is a new check on the same table, made on the tablet, with the lines moved to it. What
// is left stays on the original. A split by seat is the same command with one part per seat.
export const splitInputSchema = z.object({
  ...posCommand,
  checkId: idSchema,
  parts: z
    .array(z.object({ id: idSchema, lineIds: z.array(idSchema).min(1).max(200) }))
    .min(1)
    .max(POS_MAX_SPLIT_PARTS),
})
export type SplitInput = z.infer<typeof splitInputSchema>

// Moves every line of `fromCheckId` onto `checkId` and closes the first as merged.
export const mergeInputSchema = z.object({
  ...posCommand,
  checkId: idSchema,
  fromCheckId: idSchema,
})
export type MergeInput = z.infer<typeof mergeInputSchema>

export const POS_PAY_METHODS = ['cash', 'pos_terminal', 'bank_transfer'] as const
export type PosPayMethod = (typeof POS_PAY_METHODS)[number]

export const posPayLineSchema = z.object({
  // Made on the tablet: it is the payment's id.
  id: idSchema,
  method: z.enum(POS_PAY_METHODS),
  // Naira applied to the check. Change on cash is worked out on the screen, not recorded.
  amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount in naira.'),
  // The terminal slip's 12-digit RRN, or the transfer's session reference.
  reference: z.string().trim().max(64).nullable().default(null),
  posTerminalId: idSchema.nullable().default(null),
  senderName: z.string().trim().max(80).nullable().default(null),
})
export type PosPayLine = z.input<typeof posPayLineSchema>

export const payInputSchema = z.object({
  ...posCommand,
  checkId: idSchema,
  lines: z
    .array(posPayLineSchema)
    .min(1)
    .max(POS_MAX_PAYMENT_LINES)
    .refine(
      (lines) => new Set(lines.map((line) => line.id)).size === lines.length,
      'Each payment once.',
    ),
})
export type PayInput = z.input<typeof payInputSchema>

// Post to room (Stage 3 brick 6, spec: docs/specs/stage-3-post-to-room.md): what is left on a billed
// check goes to an in-house guest's folio. The waiter types the room; the tablet names the stay it
// saw in it, and the server re-checks both at sync. No guest PIN: the guest signs the printed bill.
export const postToRoomInputSchema = z.object({
  ...posCommand,
  checkId: idSchema,
  roomId: idSchema,
  stayId: idSchema,
})
export type PostToRoomInput = z.infer<typeof postToRoomInputSchema>

// The tablet's cached list of rooms that can be charged: room, display name, stay and the desk's
// switch. No contact or ID data (NDPA).
export const posInHouseRoomSchema = z.object({
  roomId: idSchema,
  roomNumber: z.string(),
  stayId: idSchema,
  guestName: z.string(),
  roomChargesAllowed: z.boolean(),
})
export const posInHouseSchema = z.object({ rooms: z.array(posInHouseRoomSchema) })
export type PosInHouse = z.infer<typeof posInHouseSchema>
export type PosInHouseRoom = z.infer<typeof posInHouseRoomSchema>

// "Room 502 · Mr Daniel Mensah · in house"
export const roomLineWords = (room: Pick<PosInHouseRoom, 'roomNumber' | 'guestName'>) =>
  `Room ${room.roomNumber} · ${room.guestName} · in house`

export const roomChargesBlockedWords = (roomNumber: string) =>
  `Room ${roomNumber} can't take room charges. Send the guest to the front desk.`

export const ROOM_CHARGES_REASONS = ['Pays cash only', 'Guest request', 'Card on hold'] as const

// Split and merge answer with every check they touched, so the map shows them at once.
export const posChecksSchema = z.object({ checks: z.array(posCheckSchema) })
export type PosChecks = z.infer<typeof posChecksSchema>

// Money -------------------------------------------------------------------------------------------

export const paidOf = (check: Pick<PosCheck, 'payments'>) =>
  toAmount(check.payments.reduce((sum, payment) => sum.plus(payment.amount), dec('0')))

// What is still owed on a check.
export const owedOf = (check: Pick<PosCheck, 'total' | 'payments'>) =>
  toAmount(dec(check.total).minus(paidOf(check)))

// Words ------------------------------------------------------------------------------------------

export const METHOD_WORDS: Record<PosPayMethod, string> = {
  cash: 'Cash',
  pos_terminal: 'POS terminal',
  bank_transfer: 'Transfer',
}

// "Bill 42" / "Bill 42 · REPRINT · copy 2"
export const billTitle = (check: Pick<PosCheck, 'number' | 'billCopies'>) =>
  check.billCopies > 1
    ? `Bill ${check.number} · REPRINT · copy ${check.billCopies}`
    : `Bill ${check.number}`

// "₦18,000.00 left to pay"
export const owedWords = (check: Pick<PosCheck, 'total' | 'payments'>) =>
  `${formatMoney({ amount: owedOf(check), currency: 'NGN' })} left to pay`

// What the bill and the receipt say the total includes.
export const INCLUDES_WORDS = 'Total includes taxes and service charge'

// Change on cash handed over, shown on the Pay sheet: never recorded.
export const changeDue = (tendered: string, owed: string) =>
  dec(tendered).greaterThan(owed) ? toAmount(dec(tendered).minus(owed)) : '0.00'

// A check's lines split by seat: the seats on it, each with its lines. Shared lines (no seat) stay.
export function seatsOf(check: Pick<PosCheck, 'lines'>): number[] {
  return [...new Set(check.lines.flatMap((line) => (line.seat === null ? [] : [line.seat])))].sort(
    (a, b) => a - b,
  )
}
