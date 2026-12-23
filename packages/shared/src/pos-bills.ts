// Bills, splits and payments (Stage 3 brick 5, spec: docs/specs/stage-3-bills-and-payments.md). A
// waiter bills a check (it prints the bill), splits it by seat or by moving items, or merges two;
// a cashier takes cash, POS terminal or transfer on her open shift. Every command carries ids the
// tablet made, so it works offline through the outbox and a resend is applied once.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import type { MenuTaxCategory } from './pos.ts'
import {
  POS_MAX_COVERS,
  type PosCheck,
  type PosCheckLine,
  type PosCheckTaxes,
  posCheckSchema,
  posCommand,
} from './pos-orders.ts'
import { type TaxRuleInForce, taxLines } from './taxes.ts'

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

// What the bill and the receipt say the total includes, when the hotel's taxes aren't known.
export const INCLUDES_WORDS = 'Total includes taxes and service charge'

// "VAT 7.5%": an includes line's label, with its rate when the bill has it (older bills don't).
export const includesLineWords = (line: { name: string; ratePercent?: string | undefined }) =>
  line.ratePercent ? `${line.name} ${dec(line.ratePercent).toString()}%` : line.name

// What an all-in check's total includes: the lines grouped by tax category, each group backed out
// through the one tax calculation (`taxLines`, as folios and Post charge), then summed by tax in
// bill order (service charge, VAT, state taxes). Each group's lines are rounded once, half-up;
// whatever kobo is left goes on rounding, so net + lines + rounding = the total. The server freezes
// this at Print bill; the tablet works out the same thing from its saved menu and rules, offline too.
export function checkTaxes(
  lines: readonly { total: string; category: MenuTaxCategory }[],
  rules: readonly TaxRuleInForce[],
): PosCheckTaxes {
  const groups = new Map<MenuTaxCategory, ReturnType<typeof dec>>()
  for (const line of lines) {
    groups.set(line.category, (groups.get(line.category) ?? dec('0')).plus(line.total))
  }
  let net = dec('0')
  let rounding = dec('0')
  // By tax, keeping its name and rate: the ledger posts each to the tax's account (Stage 5 brick 2).
  const named = new Map<
    string,
    { name: string; ratePercent: string; amount: ReturnType<typeof dec> }
  >()
  for (const [category, total] of groups) {
    if (total.isZero()) continue
    const breakdown = taxLines({
      amount: toAmount(total),
      currency: 'NGN',
      pricing: 'inclusive',
      category,
      rules,
    })
    net = net.plus(breakdown.net)
    rounding = rounding.plus(breakdown.rounding)
    for (const line of breakdown.lines) {
      const seen = named.get(line.taxId)
      named.set(line.taxId, {
        name: line.name,
        ratePercent: line.ratePercent,
        amount: (seen?.amount ?? dec('0')).plus(line.amount),
      })
    }
  }
  // In the rules' order, which is bill order.
  const order = rules.map((rule) => rule.taxId)
  return {
    net: toAmount(net),
    lines: [...named]
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([taxId, line]) => ({
        taxId,
        name: line.name,
        ratePercent: line.ratePercent,
        amount: toAmount(line.amount),
      })),
    rounding: toAmount(rounding),
  }
}

// Covers after a split (D56): covers are people, and people move with their seats. A part takes
// one cover for each seat whose items all move to it; the original keeps the rest, at least one
// (and one for each seat still on it). A part of shared items only has no covers of its own (0), so the checks'
// covers always add up to the check's, and a merge (`mergedCovers`) puts them back as they were.
export function splitCovers(
  check: Pick<PosCheck, 'covers'> & { lines: readonly Pick<PosCheckLine, 'id' | 'seat'>[] },
  parts: readonly { lineIds: readonly string[] }[],
): { stays: number; parts: number[] } {
  const moved = new Set(parts.flatMap((part) => part.lineIds))
  const staying = new Set(
    check.lines.flatMap((line) => (moved.has(line.id) || line.seat === null ? [] : [line.seat])),
  )
  // A seat split between checks stays with the original, where its guest is counted.
  const wholly = (part: { lineIds: readonly string[] }) => {
    const own = new Set(part.lineIds)
    const seats = new Set(
      check.lines.flatMap((line) => (own.has(line.id) && line.seat !== null ? [line.seat] : [])),
    )
    return [...seats].filter((seat) => !staying.has(seat)).length
  }
  // The original keeps at least one cover (and one per seat still on it), as far as it has them.
  let left = Math.max(0, check.covers - Math.max(1, staying.size))
  const given = parts.map((part) => {
    const covers = Math.min(wholly(part), left)
    left -= covers
    return covers
  })
  return { stays: check.covers - given.reduce((sum, n) => sum + n, 0), parts: given }
}

// Whether two breakdowns of a bill say the same thing: what a tablet printed offline against what the
// server froze when the bill synced (the rules can change at night audit in between).
export function sameTaxes(a: PosCheckTaxes | null, b: PosCheckTaxes | null): boolean {
  if (!a || !b) return a === b
  const lines = (t: PosCheckTaxes) => t.lines.map((line) => `${line.name}=${line.amount}`).join('|')
  return a.net === b.net && a.rounding === b.rounding && lines(a) === lines(b)
}

// Covers after a merge: both checks' covers together (never more than a check can hold).
export const mergedCovers = (a: number, b: number) => Math.min(POS_MAX_COVERS, a + b)

// Change on cash handed over, shown on the Pay sheet: never recorded.
export const changeDue = (tendered: string, owed: string) =>
  dec(tendered).greaterThan(owed) ? toAmount(dec(tendered).minus(owed)) : '0.00'

// A check's lines split by seat: the seats on it, each with its lines. Shared lines (no seat) stay.
export function seatsOf(check: Pick<PosCheck, 'lines'>): number[] {
  return [...new Set(check.lines.flatMap((line) => (line.seat === null ? [] : [line.seat])))].sort(
    (a, b) => a - b,
  )
}
