// Folios, postings and payments (spec: docs/specs/stage-1-folios-and-payments.md). The fixed list of
// desk charges with their department and tax category (data, not a setup screen in Stage 1), the
// reasons people pick, reference rules, and the pure money helpers the server and the web app share:
// a folio's balance, what's due at check-out, foreign cash applied and change in naira. All on the
// decimal helpers, never floats.
import { z } from 'zod'
import { FX_SYMBOLS, type FxCurrency } from './fx.ts'
import { Decimal, dec, formatMoney, toAmount } from './money.ts'
import type { TaxCategory } from './taxes.ts'

// Where revenue lands (USALI departments, enough for the ledger later).
export const DEPARTMENTS = ['rooms', 'food', 'beverage', 'laundry', 'other_operated'] as const
export type Department = (typeof DEPARTMENTS)[number]
export const DEPARTMENT_LABELS: Record<Department, string> = {
  rooms: 'Rooms',
  food: 'Food',
  beverage: 'Drinks',
  laundry: 'Laundry',
  other_operated: 'Other',
}

type ChargeDefinition = { label: string; department: Department; category: TaxCategory }

// The charges the desk posts by hand. Prices are typed incl. taxes (decision 0032).
export const DESK_CHARGES = {
  laundry: { label: 'Laundry', department: 'laundry', category: 'laundry' },
  minibar: { label: 'Minibar', department: 'beverage', category: 'beverage' },
  food_drinks: { label: 'Food and drinks', department: 'food', category: 'food' },
  early_check_in: { label: 'Early check-in', department: 'rooms', category: 'accommodation' },
  late_check_out: { label: 'Late check-out', department: 'rooms', category: 'accommodation' },
  extra_bed: { label: 'Extra bed', department: 'rooms', category: 'accommodation' },
  airport_transfer: { label: 'Airport transfer', department: 'other_operated', category: 'other' },
  damage: { label: 'Damage or loss', department: 'other_operated', category: 'other' },
  other: { label: 'Other', department: 'other_operated', category: 'other' },
} as const satisfies Record<string, ChargeDefinition>
export type DeskChargeCode = keyof typeof DESK_CHARGES
export const DESK_CHARGE_CODES = Object.keys(DESK_CHARGES) as DeskChargeCode[]
export const deskChargeCodeSchema = z.enum(
  DESK_CHARGE_CODES as [DeskChargeCode, ...DeskChargeCode[]],
)

// Charges Vento posts itself. Penalties and forfeits back their taxes out of the amount the guest
// was told, as accommodation: a legal check before the pilot (spec, "Legal checks"), data here.
export const SYSTEM_CHARGES = {
  room_night: { label: 'Room night', department: 'rooms', category: 'accommodation' },
  meal_allocation: { label: 'Meals included', department: 'food', category: 'food' },
  cancellation_penalty: { label: 'Penalty', department: 'rooms', category: 'accommodation' },
  deposit_forfeited: { label: 'Deposit forfeited', department: 'rooms', category: 'accommodation' },
  // Stage 3 brick 6: a restaurant or bar bill posted to the room, one line per item category.
  pos_food: { label: 'Restaurant · food', department: 'food', category: 'food' },
  pos_drinks: { label: 'Restaurant · drinks', department: 'beverage', category: 'beverage' },
} as const satisfies Record<string, ChargeDefinition>
export type SystemChargeCode = keyof typeof SYSTEM_CHARGES
export type ChargeCode = DeskChargeCode | SystemChargeCode
export const CHARGE_CODES = [
  ...DESK_CHARGE_CODES,
  ...(Object.keys(SYSTEM_CHARGES) as SystemChargeCode[]),
] as ChargeCode[]

export function chargeOf(code: ChargeCode): ChargeDefinition {
  return code in DESK_CHARGES
    ? DESK_CHARGES[code as DeskChargeCode]
    : SYSTEM_CHARGES[code as SystemChargeCode]
}

// M: a group's master folio (brick 14, decision 0038), on the group's first stay.
export const FOLIO_LETTERS = ['A', 'B', 'M'] as const
export type FolioLetter = (typeof FOLIO_LETTERS)[number]
export const folioLetterSchema = z.enum(FOLIO_LETTERS)

export const FOLIO_STATUSES = ['open', 'settled', 'closed'] as const
export type FolioStatus = (typeof FOLIO_STATUSES)[number]

export const POSTING_KINDS = ['charge', 'payment', 'refund', 'reversal'] as const
export type PostingKind = (typeof POSTING_KINDS)[number]
export const REVERSAL_KINDS = ['undo', 'void', 'correction', 'move'] as const
export type ReversalKind = (typeof REVERSAL_KINDS)[number]
export const POSTING_SOURCES = [
  'desk',
  'room_night',
  'penalty',
  'forfeit',
  'walk_in',
  'move',
  'payment',
  // Stage 3 brick 6: a restaurant or bar bill posted to the room.
  'pos',
] as const
export type PostingSource = (typeof POSTING_SOURCES)[number]

export const PAYMENT_TAKE_METHODS = ['cash', 'bank_transfer', 'pos_terminal'] as const
export type PaymentTakeMethod = (typeof PAYMENT_TAKE_METHODS)[number]
export const paymentTakeMethodSchema = z.enum(PAYMENT_TAKE_METHODS)
// A payment row's method: what the desk takes, plus Paystack (brick 11b: recorded only after
// Paystack verifies) and a settlement to the city ledger (brick 12: written only by Settle to city
// ledger, never taken, no shift, reference = the invoice number), and a deposit brought forward
// from the old system (brick 17: written only by a data import, no shift, no matching).
export const PAYMENT_ROW_METHODS = [
  ...PAYMENT_TAKE_METHODS,
  'paystack',
  'city_ledger',
  'brought_forward',
] as const
export type PaymentRowMethod = (typeof PAYMENT_ROW_METHODS)[number]
export const paymentRowMethodSchema = z.enum(PAYMENT_ROW_METHODS)

// "Folio A · Guest", "Folio B · Lumière SARL", "Master folio · Bello–Okafor wedding"
export function folioLabel(letter: FolioLetter, payerName: string | null): string {
  if (letter === 'M') return `Master folio · ${payerName ?? 'Group'}`
  return `Folio ${letter} · ${letter === 'A' ? 'Guest' : (payerName ?? 'Second payer')}`
}

// Undo is offered this long after a charge, to its poster only; the server allows a little grace.
export const CHARGE_UNDO_SECONDS = 8
export const UNDO_GRACE_SECONDS = 4

// --- Reasons people pick ---------------------------------------------------------------------------

export const VOID_REASONS = [
  'Posted to wrong room',
  'Posted to wrong folio',
  'Duplicate',
  'Guest disputes charge',
] as const
export const MOVE_REASONS = ['Company pays', 'Guest request', 'Posted to wrong folio'] as const
export const REFUND_REASONS = [
  'Double payment',
  'Overcharge',
  'Cancellation',
  'Unused deposit',
  'Early check-out',
] as const
export const PAY_LATER_REASONS = ['Company will pay', 'Guest paying by transfer shortly'] as const
export const REVERSE_CHECK_OUT_REASONS = ['Wrong guest', 'Guest is staying on'] as const

export const folioReasonSchema = z
  .string()
  .trim()
  .min(3, 'Add a reason.')
  .max(200, 'Use 200 characters or fewer.')

export const payerNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter who pays this folio, e.g. Lumière SARL.')
  .max(60, 'Use 60 characters or fewer.')

// --- References ------------------------------------------------------------------------------------

// A POS slip's retrieval reference number: 12 digits.
export const rrnSchema = z
  .string()
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{12}$/, 'Enter the 12-digit RRN from the slip.'))

// A transfer's session reference, as the receipt or alert shows it: 6–40 letters or digits.
export const transferReferenceSchema = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{6,40}$/, "Enter the transfer's session reference."))

export const accountLast4Schema = z
  .string()
  .trim()
  .regex(/^\d{4}$/, 'Enter the last 4 digits of the account.')

// "100004…1234": long references in lists, receipts and messages.
export function maskReference(reference: string): string {
  if (reference.length <= 10) return reference
  return `${reference.slice(0, 6)}…${reference.slice(-4)}`
}

// --- Money ------------------------------------------------------------------------------------------

// Charges positive, payments negative, refunds positive, reversals the negative of their original.
export function folioBalance(postings: readonly { gross: string }[]): string {
  return toAmount(postings.reduce((sum, posting) => sum.plus(posting.gross), dec('0')))
}

// Balance plus the room nights not yet posted (until night audit exists, brick 13).
export function dueAtCheckOut(balance: string, unpostedNights: readonly { gross: string }[]) {
  return toAmount(unpostedNights.reduce((sum, night) => sum.plus(night.gross), dec(balance)))
}

// Foreign cash at a rate: what it's worth in naira (rounded half-up once), how much of that pays the
// balance left, and the change given in naira from the drawer. When something is owed, never more
// than that is applied; with nothing owed, it is all credit.
export function foreignCash(input: { amount: string; rate: string; owed: string }) {
  const worth = dec(toAmount(dec(input.amount).times(input.rate)))
  const owed = dec(input.owed)
  // Nothing owed (a deposit, or credit already): it all stays on the folio as credit.
  const applied = owed.greaterThan(0) && worth.greaterThan(owed) ? owed : worth
  return {
    worthNgn: toAmount(worth),
    appliedNgn: toAmount(applied),
    changeNgn: toAmount(worth.minus(applied)),
  }
}

// The foreign cash that pays `owedNgn` at `rate` (fix brief D1: switching a payment from ₦ to $
// converts what is owed, never relabels ₦140,000 as $140,000). Rounded UP to a whole note (bug
// report P3-1: ₦15,000 at ₦1,620/$ is $10, not $9.26, since no guest hands over cents), not
// half-up: it is a suggestion of what the guest hands over, so it must never leave naira owed; the
// posting itself is still worked out by foreignCash, rounded half-up once, and the extra is change
// in naira from the drawer.
export function foreignToCover(input: { owedNgn: string; rate: string }): string | null {
  const owed = dec(input.owedNgn)
  const rate = dec(input.rate)
  if (owed.lessThanOrEqualTo(0) || rate.lessThanOrEqualTo(0)) return null
  return owed.dividedBy(rate).toDecimalPlaces(0, Decimal.ROUND_UP).toFixed(2)
}

// "$10.00", "£20.00", "₦14,500.00"
export function tenderAmount(amount: string, currency: 'NGN' | FxCurrency): string {
  if (currency === 'NGN') return formatMoney({ amount, currency: 'NGN' })
  const [whole = '0', cents = '00'] = toAmount(dec(amount).abs()).split('.')
  return `${dec(amount).isNegative() ? '−' : ''}${FX_SYMBOLS[currency]}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`
}

// What a balance reads as: owed, settled or credit.
export function balanceWords(balance: string): {
  tone: 'owed' | 'settled' | 'credit'
  text: string
} {
  const value = dec(balance)
  if (value.isZero()) return { tone: 'settled', text: 'Settled' }
  const shown = formatMoney({ amount: toAmount(value.abs()), currency: 'NGN' })
  return value.isNegative()
    ? { tone: 'credit', text: `Credit ${shown}` }
    : { tone: 'owed', text: shown }
}

// Deposits held by age: 0–30 days, 31–90, over 90.
export function depositAgeBand(days: number): 'recent' | 'aging' | 'old' {
  if (days > 90) return 'old'
  if (days > 30) return 'aging'
  return 'recent'
}
