// Minibar (Stage 2 brick 10, spec: docs/specs/stage-2-minibar.md): a price list per hotel, all-in
// (decision 0032), and what an attendant posts from the room page. Each item keeps its own tax
// category (drinks or food); every posting is the Stage 1 desk charge `minibar`, department
// `beverage` (plan ⚑ 14). Money is a decimal string; totals go through `dec` and round once.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { amountSchema, dec, formatMoney, toAmount } from './money.ts'
import { formatNaira } from './rates.ts'

export const MINIBAR_CATEGORIES = ['beverage', 'food'] as const
export type MinibarCategory = (typeof MINIBAR_CATEGORIES)[number]
export const minibarCategorySchema = z.enum(MINIBAR_CATEGORIES)
export const MINIBAR_CATEGORY_LABELS: Record<MinibarCategory, string> = {
  beverage: 'Drink',
  food: 'Food',
}

export const MINIBAR_NAME_MIN = 2
export const MINIBAR_NAME_MAX = 40
// A hotel's list stays short: it is one card on a phone.
export const MINIBAR_MAX_ITEMS = 40
export const MINIBAR_MAX_QTY = 20

export const minibarNameSchema = z
  .string()
  .trim()
  .min(MINIBAR_NAME_MIN, 'Give the item a name.')
  .max(MINIBAR_NAME_MAX, `Keep the name under ${MINIBAR_NAME_MAX} characters.`)

export const minibarPriceSchema = amountSchema.refine(
  (value) => dec(value).greaterThan(0) && dec(value).lessThanOrEqualTo('1000000'),
  'Enter a price above ₦0.',
)

// One item as the phone and Settings see it.
export const minibarItemSchema = z.object({
  id: idSchema,
  name: z.string(),
  price: z.string(),
  taxCategory: minibarCategorySchema,
  active: z.boolean(),
})
export type MinibarItem = z.infer<typeof minibarItemSchema>

export const minibarListSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string() }),
  canEdit: z.boolean(),
  // Active first, then by name; archived items never come back.
  items: z.array(minibarItemSchema),
})
export type MinibarList = z.infer<typeof minibarListSchema>

export const saveMinibarItemInputSchema = z.object({
  propertyId: idSchema,
  // Absent: a new item.
  id: idSchema.optional(),
  name: minibarNameSchema,
  price: minibarPriceSchema,
  taxCategory: minibarCategorySchema,
  active: z.boolean().default(true),
})
export type SaveMinibarItemInput = z.input<typeof saveMinibarItemInputSchema>

export const archiveMinibarItemInputSchema = z.object({ propertyId: idSchema, id: idSchema })

// From the attendant's phone, possibly from its outbox (decision 0009): the room and the stay the
// phone saw in it, what was used, and when by the phone's clock. The server prices each item now.
export const postMinibarInputSchema = z.object({
  idempotencyKey: z.uuidv7(),
  propertyId: idSchema,
  roomId: idSchema,
  stayId: idSchema,
  occurredAt: z.iso.datetime(),
  lines: z
    .array(
      z.object({
        itemId: idSchema,
        qty: z.number().int().min(1).max(MINIBAR_MAX_QTY),
      }),
    )
    .min(1, 'Add what was used.')
    .max(MINIBAR_MAX_ITEMS)
    .refine(
      (lines) => new Set(lines.map((line) => line.itemId)).size === lines.length,
      'Each item only once.',
    ),
})
export type PostMinibarInput = z.input<typeof postMinibarInputSchema>

// posted: on the guest's folio; late_charge: the folio was closed, so the desk decides.
export const minibarPostedSchema = z.object({
  outcome: z.enum(['posted', 'late_charge']),
  roomNumber: z.string(),
  total: z.string(),
  folio: z.enum(['A', 'B', 'M']).nullable(),
})
export type MinibarPosted = z.infer<typeof minibarPostedSchema>

export const MINIBAR_NO_GUEST = (room: string) =>
  `No guest to charge in ${room}. Tell the front desk.`
export const MINIBAR_SAVED_OFFLINE = "Saved on this device · sends when you're back online"
export const MINIBAR_GUEST_LEFT = 'Guest left today. Charge goes to the front desk to settle.'

// The toast once the server has it.
export const minibarPostedWords = (
  posted: Pick<MinibarPosted, 'outcome' | 'roomNumber' | 'total'>,
) =>
  posted.outcome === 'posted'
    ? `Posted ${formatMoney({ amount: posted.total, currency: 'NGN' })} to room ${posted.roomNumber}`
    : `Room ${posted.roomNumber}: ${formatMoney({ amount: posted.total, currency: 'NGN' })} sent to the front desk as a late charge`

// One posting per item line: its description "Coca-Cola × 2", which the folio shows after the
// charge's label as "Minibar · Coca-Cola × 2".
export const minibarLineDescription = (name: string, qty: number) => `${name} × ${qty}`

// What the card adds up (the phone's cached prices; the server prices again).
export function minibarTotal(
  counts: Readonly<Record<string, number>>,
  items: readonly Pick<MinibarItem, 'id' | 'price'>[],
): string {
  let total = dec('0')
  for (const item of items) total = total.plus(dec(item.price).times(counts[item.id] ?? 0))
  return toAmount(total)
}

// "₦2,500" on the card's rows.
export const minibarPriceWords = (price: string) => formatNaira(price)

// Late charges (plan ⚑ 14): a minibar posting whose folio was already closed. The desk resolves
// each one: collected at the desk (its own charge or payment) or written off, with a note.
export const LATE_CHARGE_OUTCOMES = ['collected', 'written_off'] as const
export type LateChargeOutcome = (typeof LATE_CHARGE_OUTCOMES)[number]
export const LATE_CHARGE_OUTCOME_LABELS: Record<LateChargeOutcome, string> = {
  collected: 'Collected at the desk',
  written_off: 'Written off',
}
export const LATE_CHARGE_NOTE_MIN = 3
export const LATE_CHARGE_NOTE_MAX = 200
// Collected at the desk: where the money is (a receipt or POS RRN, or the folio it was charged to).
export const LATE_CHARGE_REFERENCE_MIN = 3
export const LATE_CHARGE_REFERENCE_MAX = 60

export const lateChargeSchema = z.object({
  id: idSchema,
  roomNumber: z.string(),
  guestName: z.string(),
  reservationNumber: z.string(),
  total: z.string(),
  lines: z.array(z.object({ name: z.string(), qty: z.number().int(), amount: z.string() })),
  byName: z.string(),
  at: z.iso.datetime(),
  // The reader posted it: someone else resolves it.
  own: z.boolean(),
})
export type LateCharge = z.infer<typeof lateChargeSchema>

export const lateChargesSchema = z.object({
  canResolve: z.boolean(),
  // Open ones, oldest first (at most 100).
  items: z.array(lateChargeSchema),
})
export type LateCharges = z.infer<typeof lateChargesSchema>

export const lateChargeReferenceSchema = z
  .string()
  .trim()
  .min(LATE_CHARGE_REFERENCE_MIN, 'Enter the receipt, RRN or folio number.')
  .max(
    LATE_CHARGE_REFERENCE_MAX,
    `Keep the reference under ${LATE_CHARGE_REFERENCE_MAX} characters.`,
  )

export const resolveLateChargeInputSchema = z
  .object({
    id: idSchema,
    outcome: z.enum(LATE_CHARGE_OUTCOMES),
    note: z
      .string()
      .trim()
      .min(LATE_CHARGE_NOTE_MIN, 'Add a short note.')
      .max(LATE_CHARGE_NOTE_MAX, `Keep the note under ${LATE_CHARGE_NOTE_MAX} characters.`),
    // Required when collected; ignored when written off.
    reference: lateChargeReferenceSchema.optional(),
  })
  .refine((ask) => ask.outcome !== 'collected' || Boolean(ask.reference), {
    message: 'Enter the receipt, RRN or folio number.',
    path: ['reference'],
  })
export type ResolveLateChargeInput = z.input<typeof resolveLateChargeInputSchema>
