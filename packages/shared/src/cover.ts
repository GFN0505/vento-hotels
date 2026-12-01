// Check-in needs the stay covered (spec: docs/specs/stage-1-stay-covered.md, decision 0037). The
// amount not covered = stay total − received − Paystack waiting − company cover, never below ₦0.00,
// applied in that order. One pure function, used by the check-in sheet, the lists and the server;
// the server's figure, computed inside the transaction, decides. All on the decimal helpers.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { dec, toAmount } from './money.ts'

export type CoverParts = {
  // The guest's figure incl. taxes: posted charges plus the nights still to post.
  total: string
  // Payments less refunds the hotel has (typed transfers not confirmed or matched are left out).
  received: string
  // The applied amount of a Paystack request still waiting.
  paystackWaiting: string
  // The routed part still owed by the company, and its credit left for check-in.
  company: { routed: string; creditLeft: string } | null
}

export type CoverFigures = {
  total: string
  received: string
  paystackWaiting: string
  // What the company covers (0.00 without one).
  company: string
  notCovered: string
  covered: boolean
}

const positive = (value: ReturnType<typeof dec>) => (value.greaterThan(0) ? value : dec('0'))

export function coverOf(parts: CoverParts): CoverFigures {
  let left = positive(dec(parts.total).minus(parts.received))
  const paystack = dec(parts.paystackWaiting).lessThan(left) ? dec(parts.paystackWaiting) : left
  left = left.minus(positive(paystack))
  let company = dec('0')
  if (parts.company) {
    company = [dec(parts.company.routed), positive(dec(parts.company.creditLeft)), left].reduce(
      (min, value) => (value.lessThan(min) ? value : min),
    )
    company = positive(company)
    left = left.minus(company)
  }
  const notCovered = toAmount(positive(left))
  return {
    total: toAmount(parts.total),
    received: toAmount(parts.received),
    paystackWaiting: toAmount(positive(paystack)),
    company: toAmount(company),
    notCovered,
    covered: dec(notCovered).isZero(),
  }
}

// Why Pay later (pills); Other takes text. Sent as the reason's words.
export const PAY_LATER_PILLS = [
  'Pays at check-out',
  'Company will pay',
  'Guest paying by transfer shortly',
] as const

export const payLaterReasonSchema = z
  .string()
  .trim()
  .min(3, 'Say why the stay isn’t covered.')
  .max(200, 'Use 200 characters or fewer.')

// On checkIn.checkIn, walkIn.checkIn and reservations.modify: the reason, and the approval asked
// for it unless the person has `stay.pay_later` themselves.
export const payLaterInputSchema = z.object({
  reason: payLaterReasonSchema,
  approvalId: idSchema.optional(),
})
export type PayLaterInput = z.input<typeof payLaterInputSchema>

// What the cover block shows (checkIn.prepare, the change quote).
export const coverViewSchema = z.object({
  total: z.string(),
  received: z.string(),
  paystackWaiting: z.string(),
  notCovered: z.string(),
  covered: z.boolean(),
  // Payments counted, newest last ("Deposit ₦150,000.00 · transfer · matched").
  payments: z.array(
    z.object({
      id: idSchema,
      amount: z.string(),
      method: z.enum([
        'cash',
        'bank_transfer',
        'pos_terminal',
        'paystack',
        'city_ledger',
        'brought_forward',
      ]),
      deposit: z.boolean(),
      // A transfer: matched (brick 11) or confirmed (brick 10); null for other methods.
      how: z.enum(['matched', 'confirmed']).nullable(),
    }),
  ),
  // Typed transfers not confirmed or matched: listed, never counted ("Ask to confirm").
  unconfirmed: z.array(
    z.object({
      paymentId: idSchema,
      amount: z.string(),
      // Masked ("100004…1234"), who took it and when, for Ask to confirm.
      reference: z.string().nullable(),
      byName: z.string(),
      businessDate: z.string(),
    }),
  ),
  paystack: z
    .object({
      kind: z.enum(['transfer', 'card']),
      applied: z.string(),
      expiresAt: z.iso.datetime(),
    })
    .nullable(),
  company: z
    .object({
      accountId: idSchema,
      name: z.string(),
      // What it covers here; its credit left for check-in; what the routing asks of it.
      amount: z.string(),
      creditLeft: z.string(),
      routed: z.string(),
      pays: z.enum(['room_nights', 'everything']),
    })
    .nullable(),
  // A group room's routed nights covered by the group's master folio (brick 14).
  master: z
    .object({
      folioId: idSchema,
      name: z.string(),
      amount: z.string(),
      // What the master folio holds for rooms checking in (negative when short).
      holds: z.string(),
      routed: z.string(),
    })
    .nullable()
    .optional(),
  // When the server worked it out (the offline sheet says "Covered as of 13:02").
  at: z.iso.datetime(),
})
export type CoverView = z.infer<typeof coverViewSchema>

// The snapshot on the stay and in `stay.checked_in` (spec: "Audit events").
export type CoverSnapshot = {
  total: string
  received: string
  unconfirmedTransfers: string
  paystackWaiting: string
  company: { accountId: string; name: string; amount: string } | null
  master?: { folioId: string; name: string; amount: string }
  notCovered: string
  payLater: {
    amount: string
    reason: string
    approvalId: string | null
    approverName: string | null
    own: boolean
  } | null
}

// The In house list's word for a stay checked in without cover.
export const IN_HOUSE_COVER = ['pay_later', 'not_covered'] as const
export type InHouseCover = (typeof IN_HOUSE_COVER)[number]
